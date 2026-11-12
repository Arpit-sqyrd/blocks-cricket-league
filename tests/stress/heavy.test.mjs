// STRESS-11 and STRESS-10: long and heavy use. A full 20-over match scored ball by ball and
// checked against an independent tally, then a season of history (60 closed matches with every
// rating) and the nightly job over all of it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ALL_PLAYERS,
  P95_LIMIT_MS,
  Tally,
  alternate,
  closeAll,
  makeMatch,
  phones,
  playerIds,
  record,
  rng,
  sql,
  statsFor,
  tallyResult,
  timed,
  writeTimings,
} from './lib.mjs'

let ids
let open = []

beforeAll(async () => {
  ids = await playerIds()
})

afterAll(async () => {
  await closeAll(open)
  writeTimings('heavy')
})

describe('long and heavy use', () => {
  it('STRESS-11 a full 20-over match, both innings, matches an independent tally', async () => {
    const names = ALL_PLAYERS.slice(0, 22) // 11 a side
    const teams = alternate(22)
    const matchId = await makeMatch(ids, names, { status: 'live', teams, label: '11' })
    const [scorer, watcher] = await phones([names[0], names[5]])
    open.push(scorer, watcher)
    const side = (t) => names.filter((_, i) => teams[i] === t).map((n) => ids[n])
    const SIDE = 11
    const random = rng(11)
    const pick = (list) => list[Math.floor(random() * list.length)]
    const KINDS = ['bowled', 'caught', 'stumped', 'run_out']
    let kind = 0
    const mismatches = []
    let balls = 0

    async function play(number, batting, tally, runChoices) {
      const bat = side(batting)
      const bowl = side(batting === 'A' ? 'B' : 'A')
      const started = await scorer.call('start_innings', [
        matchId,
        batting,
        20,
        bat[0],
        bat[1],
        bowl[0],
      ])
      expect(started.error).toBeNull()
      let score = started.value
      const batted = new Set([bat[0], bat[1]])
      let bowler = 0
      let offBat = 0
      let bowlerWickets = 0

      while (!tally.ended) {
        const inn = score.innings[number - 1]
        if (inn.ended) {
          mismatches.push(
            `innings ${number} ended early at ${inn.runs}/${inn.wickets} (${inn.legal_balls})`,
          )
          break
        }
        if (inn.bowler_id === null) {
          do bowler = (bowler + 1) % bowl.length
          while (bowl[bowler] === inn.last_over_bowler_id)
          const set = await scorer.call('set_bowler', [matchId, bowl[bowler]])
          expect(set.error).toBeNull()
          score = set.value
          continue
        }

        // Choose the ball: mostly runs, some wides and no balls, a few wickets of every kind.
        const ball = {
          runs: 0,
          extra: null,
          extraRuns: 0,
          wicket: null,
          outId: null,
          fielderId: null,
          next: null,
        }
        const r = random()
        const wicketNext = () => {
          if (tally.wickets + 1 < SIDE - 1) {
            ball.next = bat.find((id) => !batted.has(id))
            batted.add(ball.next)
          }
        }
        if (r < 0.06) {
          ball.extra = 'wide'
          // Stumped off a wide is allowed, but not on a free hit (run out only).
          if (!tally.freeHit && random() < 0.12) {
            ball.wicket = 'stumped'
            ball.outId = inn.striker_id
            wicketNext()
          } else ball.extraRuns = random() < 0.75 ? 0 : 1
        } else if (r < 0.11) {
          ball.extra = 'no_ball'
          ball.runs = pick([0, 1, 4])
        } else if (r < 0.145) {
          ball.wicket = tally.freeHit ? 'run_out' : KINDS[kind++ % KINDS.length]
          if (ball.wicket === 'run_out') {
            ball.outId = random() < 0.5 ? inn.striker_id : inn.non_striker_id
            ball.runs = random() < 0.5 ? 0 : 1
            if (random() < 0.5) ball.fielderId = pick(bowl)
          } else {
            ball.outId = inn.striker_id
            if (ball.wicket === 'caught') ball.fielderId = pick(bowl)
          }
          wicketNext()
        } else ball.runs = pick(runChoices)

        const res = await scorer.call('record_ball', [
          matchId, ball.runs, ball.extra, ball.extraRuns, ball.wicket, ball.outId, ball.fielderId, ball.next,
        ]) // prettier-ignore
        if (!res.ok) {
          mismatches.push(`ball ${balls + 1} refused: ${res.error} ${JSON.stringify(ball)}`)
          break
        }
        record('STRESS-11', 'record_ball', res.ms)
        balls += 1
        tally.add(ball)
        if (ball.extra !== 'wide') offBat += ball.runs
        if (ball.wicket && ball.wicket !== 'run_out') bowlerWickets += 1
        score = res.value
        const got = score.innings[number - 1]
        const want = {
          runs: tally.runs,
          wickets: tally.wickets,
          legal: tally.legal,
          extras: tally.extras,
          ended: tally.ended,
        }
        const have = {
          runs: got.runs,
          wickets: got.wickets,
          legal: got.legal_balls,
          extras: got.extras,
          ended: got.ended,
        }
        if (JSON.stringify(want) !== JSON.stringify(have)) {
          mismatches.push(
            `innings ${number} ball ${balls}: tally ${JSON.stringify(want)} vs db ${JSON.stringify(have)}`,
          )
          break
        }
      }
      const inn = score.innings[number - 1]
      expect(inn.batters.reduce((t, b) => t + b.runs, 0)).toBe(offBat)
      expect(inn.bowlers.reduce((t, b) => t + b.wickets, 0)).toBe(bowlerWickets)
      return score
    }

    const first = new Tally({ overs: 20, sideSize: SIDE })
    let score = await play(1, 'A', first, [0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 6])
    expect(mismatches).toEqual([])
    expect(score.target).toBe(first.runs + 1)
    const second = new Tally({ overs: 20, sideSize: SIDE, target: first.runs + 1 })
    score = await play(2, 'B', second, [0, 0, 0, 1, 1, 2, 4]) // a weaker chase: both innings run long
    expect(mismatches).toEqual([])

    expect(score.result).toEqual(tallyResult(first, second, 'A', SIDE))
    expect(balls).toBeGreaterThanOrEqual(200)

    for (let i = 0; i < 20; i++) {
      const r = await watcher.call('get_score', [matchId])
      expect(r.error).toBeNull()
      record('STRESS-11', `get_score (${balls} balls)`, r.ms)
    }
    console.table(statsFor('STRESS-11'))
    for (const t of statsFor('STRESS-11'))
      expect(t.p95, `${t.label} p95`).toBeLessThan(P95_LIMIT_MS)
  }, 300_000)

  it('STRESS-10 a season of 60 closed matches: the nightly job and rankings stay fast', async () => {
    const all = ALL_PLAYERS.map((n) => ids[n]) // 30 players
    for (let g = 0; g < 60; g++) {
      // 10 different players a match, 5 a side, one match a day going back 60 days.
      const roster = Array.from({ length: 10 }, (_, k) => all[(g * 7 + k * 3) % all.length])
      const { rows } = await sql(
        `insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b,
                                     started_at, over_at, closed_at)
         values ($1, now() - make_interval(days => $2), 'Stress 10 season', 'closed', $1, $3,
                 now() - make_interval(days => $2), now() - make_interval(days => $2) + interval '1 hour',
                 now() - make_interval(days => $2) + interval '49 hours')
         returning id`,
        [roster[0], 62 - g, roster[1]],
      )
      const id = rows[0].id
      await sql(
        `insert into public.match_participants (match_id, player_id, team)
         select $1, pid, case when n % 2 = 1 then 'A' else 'B' end
           from unnest($2::uuid[]) with ordinality x(pid, n)`,
        [id, roster],
      )
      await sql(
        `insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)
         select $1, r, e, sk, (1 + abs(hashtext(r::text || e::text || sk::text)) % 10)::smallint
           from unnest($2::uuid[]) r, unnest($2::uuid[]) e, unnest(enum_range(null::public.skill)) sk
          where r <> e`,
        [id, roster],
      )
      await sql(
        `insert into public.rating_progress (match_id, rater_id, ratee_id, answered_at)
         select $1, r, e, now() - make_interval(days => $3)
           from unnest($2::uuid[]) r, unnest($2::uuid[]) e where r <> e`,
        [id, roster, 61 - g],
      )
    }
    const { rows: count } = await sql(
      `select count(*)::int as n from public.match_ratings mr join public.matches m on m.id = mr.match_id
        where m.venue = 'Stress 10 season'`,
    )
    expect(count[0].n).toBe(60 * 10 * 9 * 3)

    // The reveal has passed, so the nightly job publishes rankings from all of it.
    await sql(
      `update public.app_config set value = (now() - interval '1 day')::text where key = 'season0_reveal_at'`,
    )
    await sql(`delete from public.app_config where key = 'season0_computed_at'`)
    await timed('STRESS-10', 'tick() incl. reveal', () => sql('select public.tick()'))
    for (let i = 0; i < 3; i++) {
      await timed('STRESS-10', 'recompute_ratings()', () =>
        sql('select public.recompute_ratings()'),
      )
      await timed('STRESS-10', 'tick()', () => sql('select public.tick()'))
    }

    const readers = await phones(ALL_PLAYERS.slice(0, 5))
    open.push(...readers)
    const random = rng(10)
    for (let i = 0; i < 20; i++) {
      const reader = readers[i % readers.length]
      for (const skill of ['overall', 'bat', 'bowl', 'field']) {
        const r = await reader.call('get_leaderboard', [skill])
        expect(r.error).toBeNull()
        record('STRESS-10', 'get_leaderboard', r.ms)
      }
      const p = await reader.call('get_profile', [all[Math.floor(random() * all.length)]])
      expect(p.error).toBeNull()
      record('STRESS-10', 'get_profile', p.ms)
    }
    const board = (await readers[0].call('get_leaderboard', ['overall'])).value
    expect(board.rows.length).toBeGreaterThanOrEqual(25)

    const timings = statsFor('STRESS-10')
    console.table(timings)
    for (const t of timings) {
      // The nightly job: under 5 s on a season of data. Requests: p95 under 300 ms.
      const limit = t.label.includes('()') ? 5000 : P95_LIMIT_MS
      expect(t.p95, `${t.label} p95`).toBeLessThan(limit)
    }
  }, 300_000)
})
