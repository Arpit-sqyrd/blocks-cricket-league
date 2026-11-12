// STRESS-08/09: 25 phones through the real API layer (GoTrue + PostgREST), as the app calls it.
// Each phone has an anonymous session and signs in by name and PIN, exactly like a colleague.
// STRESS_SECONDS (default 120) sets the length of the match-day run.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ALL_PLAYERS,
  FIXTURE_PLAYERS,
  P95_LIMIT_MS,
  Phone,
  alternate,
  apiPhone,
  makeMatch,
  playerIds,
  record,
  rng,
  statsFor,
  writeTimings,
} from './lib.mjs'

const SECONDS = Number(process.env.STRESS_SECONDS ?? 120)
const NAMES = ALL_PLAYERS.slice(0, 25)
const MATCH_COLUMNS =
  'id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at'
const PARTICIPANT_COLUMNS = 'match_id, player_id, team, joined_at, left_at'

let ids
let api // 25 signed-in API phones
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const unexpected = []

/** One call through the API, timed and recorded; a refusal or network error is collected. */
async function hit(caseId, label, run) {
  const t0 = performance.now()
  const { error, data } = await run()
  const ms = performance.now() - t0
  if (error) unexpected.push(`${caseId} ${label}: ${error.message ?? error}`)
  else record(caseId, label, ms)
  return data
}

beforeAll(async () => {
  ids = await playerIds()
  // Sign in in small batches (each is one anonymous sign-in; the local limit is 200 an hour).
  api = []
  for (let i = 0; i < NAMES.length; i += 5) {
    api.push(...(await Promise.all(NAMES.slice(i, i + 5).map((n) => apiPhone(n)))))
  }
}, 120_000)

afterAll(() => {
  writeTimings('load', { unexpected })
})

describe('many people at once', () => {
  it(
    'STRESS-08 25 phones use the app for a match day: every request under 300 ms at p95',
    async () => {
      // A request people are answering, and a live match with a score being watched.
      const proposed = await makeMatch(ids, ALL_PLAYERS.slice(0, 6), { label: '08 proposed' })
      const live = await makeMatch(ids, FIXTURE_PLAYERS.slice(0, 10), {
        status: 'live',
        teams: alternate(10),
        label: '08 live',
      })
      const scorer = await new Phone(FIXTURE_PLAYERS[0]).open()
      await scorer.call('start_innings', [live, 'A', 6, ids.Aman, ids.Isha, ids.Priya])
      for (const runs of [1, 4, 0, 2]) await scorer.call('record_ball', [live, runs])
      await scorer.close()

      const until = Date.now() + SECONDS * 1000
      const actions = [
        [
          'listUpcomingMatches',
          async (c) => {
            const since = new Date(Date.now() - 3 * 36e5).toISOString()
            const m = await c
              .from('matches')
              .select(MATCH_COLUMNS)
              .in('status', ['proposed', 'teams_set', 'live', 'over'])
              .gte('starts_at', since)
              .order('starts_at')
            if (m.error) return m
            return c
              .from('match_participants')
              .select(PARTICIPANT_COLUMNS)
              .in(
                'match_id',
                m.data.map((x) => x.id),
              )
          },
        ],
        [
          'getMatch',
          async (c) => {
            const m = await c.from('matches').select(MATCH_COLUMNS).eq('id', live).maybeSingle()
            if (m.error) return m
            return c.from('match_participants').select(PARTICIPANT_COLUMNS).eq('match_id', live)
          },
        ],
        ['get_score', (c) => c.rpc('get_score', { p_match_id: live })],
        ['get_team_balance', (c) => c.rpc('get_team_balance', { p_match_id: live })],
        ['get_leaderboard', (c) => c.rpc('get_leaderboard', { p_skill: 'overall' })],
        [
          'get_profile',
          (c, r) =>
            c.rpc('get_profile', { p_player_id: ids[NAMES[Math.floor(r() * NAMES.length)]] }),
        ],
        ['get_my_access', (c) => c.rpc('get_my_access')],
        ['get_public_config', (c) => c.rpc('get_public_config')],
        ['get_pending_rating', (c) => c.rpc('get_pending_rating', {})],
      ]
      const user = async (phone, i) => {
        const r = rng(800 + i)
        let joined = false
        while (Date.now() < until) {
          if (r() < 0.12) {
            // Change their answer on the request now and then.
            const fn = joined ? 'leave_match' : 'join_match'
            await hit('STRESS-08', fn, () => phone.client.rpc(fn, { p_match_id: proposed }))
            joined = !joined
          } else {
            const [label, run] = actions[Math.floor(r() * actions.length)]
            await hit('STRESS-08', label, () => run(phone.client, r))
          }
          await sleep(500 + r() * 1000)
        }
      }
      await Promise.all(api.map(user))

      const timings = statsFor('STRESS-08')
      console.table(
        timings.map((t) => ({
          ...t,
          p50: t.p50.toFixed(0),
          p95: t.p95.toFixed(0),
          max: t.max.toFixed(0),
        })),
      )
      expect(unexpected).toEqual([])
      expect(timings.reduce((n, t) => n + t.n, 0)).toBeGreaterThan(25 * SECONDS * 0.4)
      for (const t of timings) expect(t.p95, `${t.label} p95`).toBeLessThan(P95_LIMIT_MS)
    },
    (SECONDS + 120) * 1000,
  )

  it(
    'STRESS-09 a scorer records a ball every second while 24 phones watch the score',
    async () => {
      const players = FIXTURE_PLAYERS.slice(0, 12)
      const teams = alternate(12)
      const match = await makeMatch(ids, players, { status: 'live', teams, label: '09' })
      const scorer = api.find((p) => p.name === players[0])
      const watchers = api.filter((p) => p !== scorer)
      const bowlers = players.filter((_, i) => teams[i] === 'B')

      const start = await scorer.client.rpc('start_innings', {
        p_match_id: match, p_batting_team: 'A', p_overs: 20,
        p_striker: ids[players[0]], p_non_striker: ids[players[2]], p_bowler: ids[bowlers[0]],
      }) // prettier-ignore
      expect(start.error).toBeNull()

      const BALLS = 60
      let done = false
      let finalScore = null
      const scoring = (async () => {
        let over = 0
        for (let ball = 0; ball < BALLS; ball++) {
          const data = await hit('STRESS-09', 'record_ball', () =>
            scorer.client.rpc('record_ball', {
              p_match_id: match,
              p_runs: [1, 0, 4, 2, 6, 0][ball % 6],
            }),
          )
          if (data && data.innings[0].bowler_id === null) {
            over += 1
            await hit('STRESS-09', 'set_bowler', () =>
              scorer.client.rpc('set_bowler', {
                p_match_id: match,
                p_bowler: ids[bowlers[over % bowlers.length]],
              }),
            )
          }
          finalScore = data ?? finalScore
          await sleep(1000)
        }
        done = true
      })()

      // Each watcher polls every 3 s and must never see the score go backwards.
      const backwards = []
      const watch = async (phone) => {
        let last = { runs: -1, legal: -1 }
        let seen = null
        while (!done) {
          const data = await hit('STRESS-09', 'get_score', () =>
            phone.client.rpc('get_score', { p_match_id: match }),
          )
          const inn = data?.innings?.[0]
          if (inn) {
            if (inn.runs < last.runs || inn.legal_balls < last.legal) backwards.push(phone.name)
            last = { runs: inn.runs, legal: inn.legal_balls }
            seen = inn
          }
          await sleep(3000)
        }
        return seen
      }
      await Promise.all([scoring, ...watchers.map(watch)])

      // After the last ball, everyone reads the same final score.
      const finals = await Promise.all(
        watchers.map((p) =>
          p.client.rpc('get_score', { p_match_id: match }).then((r) => r.data.innings[0]),
        ),
      )
      const final = finalScore.innings[0]
      expect(unexpected).toEqual([])
      expect(backwards).toEqual([])
      expect(final.legal_balls).toBe(BALLS)
      expect(final.runs).toBe(10 * (1 + 0 + 4 + 2 + 6 + 0))
      for (const f of finals)
        expect([f.runs, f.legal_balls]).toEqual([final.runs, final.legal_balls])
      const timing = statsFor('STRESS-09')
      console.table(
        timing.map((t) => ({
          ...t,
          p50: t.p50.toFixed(0),
          p95: t.p95.toFixed(0),
          max: t.max.toFixed(0),
        })),
      )
      for (const t of timing) expect(t.p95, `${t.label} p95`).toBeLessThan(P95_LIMIT_MS)
    },
    5 * 60_000,
  )
})
