// STRESS-01..07: simultaneous taps. Each phone has its own database connection; atOnce() fires
// every call together so Postgres sees them overlap. The database must stay consistent and every
// refusal must be one of the expected codes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  ALL_PLAYERS,
  FIXTURE_PLAYERS,
  alternate,
  atOnce,
  closeAll,
  makeMatch,
  phones,
  playerIds,
  record,
  rng,
  sql,
  writeTimings,
} from './lib.mjs'

let ids
let all // a pg phone for each of the 30 players
const phone = (name) => all.find((p) => p.name === name)
const codes = (results) => results.filter((r) => !r.ok).map((r) => r.error)
const only = (results, allowed) => codes(results).filter((c) => !allowed.includes(c))
const roster = async (matchId) =>
  (
    await sql(
      `select p.display_name as name, mp.team, mp.left_at
         from public.match_participants mp join public.players p on p.id = mp.player_id
        where mp.match_id = $1`,
      [matchId],
    )
  ).rows

beforeAll(async () => {
  ids = await playerIds()
  all = await phones(ALL_PLAYERS)
})

afterAll(async () => {
  await closeAll(all)
  writeTimings('concurrency')
})

describe('simultaneous taps', () => {
  it('STRESS-01 20 players tap I’m in at the same instant, 3 of them twice', async () => {
    const proposer = phone('Aman')
    const proposed = await proposer.call('propose_match', [new Date().toISOString(), 'Stress 01'])
    expect(proposed.error).toBeNull()
    const matchId = proposed.value
    const joiners = ALL_PLAYERS.filter((n) => n !== 'Aman').slice(0, 19)
    const twice = joiners.slice(0, 3)
    const results = await atOnce([
      ...joiners.map((n) => () => phone(n).call('join_match', [matchId])),
      ...twice.map((n) => () => phone(n).call('join_match', [matchId])),
    ])
    results.forEach((r) => r.ok && record('STRESS-01', 'join_match', r.ms))
    expect(codes(results)).toEqual([])
    const rows = await roster(matchId)
    expect(rows.length).toBe(20)
    expect(new Set(rows.map((r) => r.name)).size).toBe(20)
    expect(rows.every((r) => r.left_at === null)).toBe(true)
  })

  it('STRESS-02 5 participants tap Make teams together: one consistent split', async () => {
    const names = ALL_PLAYERS.slice(0, 11)
    const matchId = await makeMatch(ids, names, { label: '02' })
    const results = await atOnce(
      names.slice(0, 5).map((n) => () => phone(n).call('make_teams', [matchId])),
    )
    results.forEach((r) => r.ok && record('STRESS-02', 'make_teams', r.ms))
    expect(codes(results)).toEqual([])
    const { rows: m } = await sql(
      'select status, captain_a, captain_b from public.matches where id = $1',
      [matchId],
    )
    expect(m[0].status).toBe('teams_set')
    const rows = await roster(matchId)
    const a = rows.filter((r) => r.team === 'A').length
    const b = rows.filter((r) => r.team === 'B').length
    expect(a + b).toBe(11)
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1)
    const team = (id) => rows.find((r) => ids[r.name] === id)?.team
    expect(team(m[0].captain_a)).toBe('A')
    expect(team(m[0].captain_b)).toBe('B')
  })

  it('STRESS-03 4 tap Start at once, then 4 tap End match while one taps Undo start', async () => {
    const names = FIXTURE_PLAYERS.slice(0, 8)
    const matchId = await makeMatch(ids, names, {
      status: 'teams_set',
      teams: alternate(8),
      label: '03',
    })
    const capts = async () =>
      (
        await sql(
          'select display_name, captain_count from public.players where display_name in ($1, $2) order by 1',
          [names[0], names[1]],
        )
      ).rows.map((r) => r.captain_count)
    const before = await capts()

    const starts = await atOnce(
      names.slice(0, 4).map((n) => () => phone(n).call('start_match', [matchId])),
    )
    starts.forEach((r) => r.ok && record('STRESS-03', 'start_match', r.ms))
    expect(starts.filter((r) => r.ok).length).toBe(1)
    expect(only(starts, ['INVALID_TRANSITION'])).toEqual([])
    expect((await capts()).map((c, i) => c - before[i])).toEqual([1, 1])

    const ends = await atOnce([
      ...names.slice(0, 4).map((n) => () => phone(n).call('mark_over', [matchId])),
      () => phone(names[5]).call('undo_start', [matchId]),
    ])
    expect(only(ends, ['INVALID_TRANSITION'])).toEqual([])
    const overs = ends.slice(0, 4).filter((r) => r.ok).length
    const undone = ends[4].ok
    const { rows: m } = await sql(
      'select status, started_at, over_at from public.matches where id = $1',
      [matchId],
    )
    if (undone) {
      // Undo won: back to teams, no match over, captaincies taken back.
      expect(overs).toBe(0)
      expect(m[0].status).toBe('teams_set')
      expect(m[0].started_at).toBeNull()
      expect(await capts()).toEqual(before)
    } else {
      expect(overs).toBe(1)
      expect(m[0].status).toBe('over')
      expect(m[0].over_at).not.toBeNull()
      expect((await capts()).map((c, i) => c - before[i])).toEqual([1, 1])
    }
  })

  it('STRESS-04 3 people move players at once, 30 moves in all', async () => {
    const names = ALL_PLAYERS.slice(0, 12)
    const matchId = await makeMatch(ids, names, {
      status: 'teams_set',
      teams: alternate(12),
      label: '04',
    })
    const movable = names.slice(2) // names[0] and names[1] are the captains
    const random = rng(4)
    const mover = (n) => async () => {
      const out = []
      for (let i = 0; i < 10; i++) {
        out.push(
          await phone(n).call('move_player', [
            matchId,
            ids[movable[Math.floor(random() * movable.length)]],
          ]),
        )
      }
      return out
    }
    const results = (await atOnce([mover(names[0]), mover(names[1]), mover(names[2])])).flat()
    results.forEach((r) => r.ok && record('STRESS-04', 'move_player', r.ms))
    expect(codes(results)).toEqual([])
    const rows = await roster(matchId)
    expect(rows.length).toBe(12)
    expect(rows.every((r) => r.team === 'A' || r.team === 'B')).toBe(true)
    expect(rows.find((r) => r.name === names[0]).team).toBe('A')
    expect(rows.find((r) => r.name === names[1]).team).toBe('B')
    const balance = await phone(names[3]).call('get_team_balance', [matchId])
    expect(balance.error).toBeNull()
    expect(balance.value.players.length).toBe(12)
  })

  it('STRESS-05 the scorer double-taps every ball, and a take-over races a ball', async () => {
    const names = FIXTURE_PLAYERS.slice(0, 12)
    const teams = alternate(12)
    const matchId = await makeMatch(ids, names, { status: 'live', teams, label: '05' })
    const side = (t) => names.filter((_, i) => teams[i] === t)
    const [scorer, taker] = [phone(names[0]), phone(names[2])]
    const bowlers = side('B')
    const started = await scorer.call('start_innings', [
      matchId,
      'A',
      20,
      ids[names[0]],
      ids[names[2]],
      ids[bowlers[0]],
    ])
    expect(started.error).toBeNull()

    const results = []
    let over = 0
    for (let round = 0; round < 20; round++) {
      const pair = await atOnce(
        [0, 1].map((k) => () => scorer.call('record_ball', [matchId, (round + k) % 4])),
      )
      results.push(...pair)
      pair.forEach((r) => r.ok && record('STRESS-05', 'record_ball', r.ms))
      // After the 6th legal ball the next over needs a bowler (not last over's).
      const { rows } = await sql(
        `select bowler_id from public.innings where match_id = $1 and number = 1`,
        [matchId],
      )
      if (rows[0].bowler_id === null) {
        over += 1
        const next = await scorer.call('set_bowler', [matchId, ids[bowlers[over % bowlers.length]]])
        expect(next.error).toBeNull()
      }
    }
    expect(only(results, ['BOWLER_NEEDED'])).toEqual([])

    // Ball numbers unique and gap-free; the totals are the sum of the balls; the state matches a replay.
    const { rows: balls } = await sql(
      `select b.seq, b.runs, b.extra_runs, b.legal, b.batter_id, b.non_striker_id
         from public.balls b join public.innings i on i.id = b.innings_id
        where i.match_id = $1 order by b.seq`,
      [matchId],
    )
    expect(balls.map((b) => b.seq)).toEqual(balls.map((_, i) => i + 1))
    expect(balls.length).toBe(results.filter((r) => r.ok).length)
    const score = (await scorer.call('get_score', [matchId])).value
    const inn = score.innings[0]
    expect(inn.runs).toBe(balls.reduce((t, b) => t + b.runs + b.extra_runs, 0))
    expect(inn.legal_balls).toBe(balls.filter((b) => b.legal).length)
    let [striker, non] = [ids[names[0]], ids[names[2]]]
    let legal = 0
    for (const b of balls) {
      expect(b.batter_id).toBe(striker) // each ball was faced by whoever the replay says
      if (b.runs % 2 === 1) [striker, non] = [non, striker]
      if (b.legal && ++legal % 6 === 0) [striker, non] = [non, striker]
    }
    expect([inn.striker_id, inn.non_striker_id]).toEqual([striker, non])

    // Take over at the same instant as a ball: one scorer at a time, never a half-recorded ball.
    if (inn.bowler_id === null)
      await scorer.call('set_bowler', [matchId, ids[bowlers[(over + 1) % bowlers.length]]])
    const race = await atOnce([
      () => scorer.call('record_ball', [matchId, 1]),
      () => taker.call('take_over_scoring', [matchId]),
    ])
    expect(race[1].error).toBeNull()
    expect(only(race, ['NOT_SCORER'])).toEqual([])
    const after = (await taker.call('get_score', [matchId])).value
    expect(after.scorer_id).toBe(ids[names[2]])
    expect(after.innings[0].legal_balls).toBe(inn.legal_balls + (race[0].ok ? 1 : 0))
    expect((await scorer.call('record_ball', [matchId, 1])).error).toBe('NOT_SCORER')
  })

  it('STRESS-06 16 players submit all their ratings for the same match at once', async () => {
    const names = ALL_PLAYERS.slice(0, 16)
    const matchId = await makeMatch(ids, names, {
      status: 'over',
      teams: alternate(16),
      label: '06',
    })
    const rater = (n) => async () => {
      const out = []
      for (const other of names.filter((x) => x !== n)) {
        out.push(
          await phone(n).call('submit_match_ratings', [
            matchId,
            ids[other],
            JSON.stringify({ bat: 7, bowl: 6, field: 8 }),
          ]),
        )
      }
      return out
    }
    const results = (await atOnce(names.map(rater))).flat()
    results.forEach((r) => r.ok && record('STRESS-06', 'submit_match_ratings', r.ms))
    expect(codes(results)).toEqual([])
    const { rows } = await sql(
      `select (select count(*) from public.match_ratings where match_id = $1)::int as ratings,
              (select count(*) from public.rating_progress where match_id = $1)::int as answered`,
      [matchId],
    )
    expect(rows[0]).toEqual({ ratings: 16 * 15 * 3, answered: 16 * 15 })
    for (const n of names) {
      const queue = await phone(n).call('get_rating_queue', [matchId], { rows: true })
      expect(queue.error).toBeNull()
      const list = queue.value.map((r) => r.get_rating_queue ?? r)
      expect(list.length).toBe(15)
      expect(list.every((r) => r.done)).toBe(true)
    }
  })

  it('STRESS-07 joins, leaves and Make teams at the same instant', async () => {
    const base = ALL_PLAYERS.slice(0, 7)
    const joiners = ALL_PLAYERS.slice(7, 13)
    const matchId = await makeMatch(ids, base, { label: '07' })
    const results = await atOnce([
      ...joiners.map((n) => () => phone(n).call('join_match', [matchId])),
      ...base.slice(5, 7).map((n) => () => phone(n).call('leave_match', [matchId])),
      ...base.slice(0, 3).map((n) => () => phone(n).call('make_teams', [matchId])),
    ])
    expect(only(results, ['NOT_ENOUGH_PLAYERS'])).toEqual([])
    const { rows: m } = await sql(
      'select status, captain_a, captain_b from public.matches where id = $1',
      [matchId],
    )
    const rows = await roster(matchId)
    const inNow = rows.filter((r) => r.left_at === null)
    expect(rows.length).toBe(13) // nobody lost or added twice
    expect(inNow.length).toBe(11)
    if (m[0].status === 'teams_set') {
      expect(inNow.every((r) => r.team === 'A' || r.team === 'B')).toBe(true)
      const captains = [m[0].captain_a, m[0].captain_b]
      expect(captains.every((c) => inNow.some((r) => ids[r.name] === c))).toBe(true)
    } else {
      expect(m[0].status).toBe('proposed')
    }
  })
})
