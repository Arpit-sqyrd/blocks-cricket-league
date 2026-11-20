// Preview mode only (`pnpm dev:mock`): an in-memory stand-in for src/lib/api.ts so every
// signed-in screen can be opened and clicked locally with sample data — no database, no PIN.
// vite.config.ts swaps it in for lib/api.ts in `--mode mock` only; it never ships in a build.
import type {
  Access,
  PlayerStats,
  RecentResult,
  AdminPlayer,
  AdminRequests,
  Balance,
  BallInput,
  CaptainPair,
  Leaderboard,
  LeaderboardTab,
  Match,
  MatchScores,
  Participant,
  PendingRating,
  Player,
  Profile,
  QueuePlayer,
  Score,
  Season0Row,
  Skill,
  Team,
  TeamBalance,
  Tier,
} from '../lib/api.ts'
import { RpcError, setMockAvatar, type Kind } from '../lib/api.ts'

export * from '../lib/api.ts'

const wait = <T>(value: T, ms = 220) => new Promise<T>((r) => setTimeout(() => r(value), ms))
const RATINGS_ON = (() => {
  try {
    return localStorage.getItem('mock-ratings') === 'on'
  } catch {
    return false
  }
})()
const clone = <T>(v: T): T => structuredClone(v)

const NAMES = [
  'Aman',
  'Priya',
  'Isha',
  'Sachin',
  'Neha',
  'Karan',
  'Rohan',
  'Meera',
  'Vikram',
  'Arjun',
  'Dev',
  'Kabir',
]
// Task 48: a few sample photos; Kabir watches.
const players: Player[] = NAMES.map((n, i) => ({
  id: `p${i + 1}`,
  display_name: n,
  kind: n === 'Kabir' ? 'spectator' : 'player',
  avatar_version: ['Priya', 'Isha', 'Neha', 'Meera'].includes(n) ? 1 : null,
}))
const id = (name: string) => players.find((p) => p.display_name === name)!.id
const ME = id('Aman')
const OVERALL: Record<string, number> = Object.fromEntries(
  players.map((p, i) => [p.id, Math.round((8.9 - i * 0.28) * 10) / 10]),
)

const now = Date.now()
const iso = (offsetMin: number) => new Date(now + offsetMin * 60_000).toISOString()

type Row = { match: Match; participants: Participant[] }
const part = (matchId: string, names: string[], team?: Team[] | null, outNames: string[] = []) => [
  ...names.map((n, i) => ({
    match_id: matchId,
    player_id: id(n),
    team: team ? team[i] : null,
    joined_at: iso(-90 + i),
    left_at: null,
  })),
  ...outNames.map((n) => ({
    match_id: matchId,
    player_id: id(n),
    team: null,
    joined_at: iso(-80),
    left_at: iso(-70),
  })),
]
const match = (m: Partial<Match> & { id: string }): Match => ({
  proposed_by: ME,
  starts_at: iso(60),
  venue: 'Box cricket, M3M Urbana',
  status: 'proposed',
  captain_a: null,
  captain_b: null,
  started_at: null,
  over_at: null,
  ...m,
})
const AB: Team[] = ['A', 'B', 'A', 'B', 'A', 'B', 'A', 'B']
const EIGHT = ['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera']

const matches: Record<string, Row> = {
  proposed: {
    match: match({ id: 'proposed', starts_at: iso(26 * 60), proposed_by: id('Priya') }),
    participants: part('proposed', ['Priya', 'Isha', 'Sachin', 'Neha', 'Karan'], null, ['Dev']),
  },
  teams: {
    match: match({
      id: 'teams',
      starts_at: iso(30),
      status: 'teams_set',
      captain_a: ME,
      captain_b: id('Priya'),
    }),
    participants: part('teams', EIGHT, AB),
  },
  live: {
    match: match({
      id: 'live',
      starts_at: iso(-40),
      status: 'live',
      captain_a: ME,
      captain_b: id('Priya'),
      started_at: iso(-35),
    }),
    participants: part('live', EIGHT, AB),
  },
  over: {
    match: match({
      id: 'over',
      starts_at: iso(-160),
      status: 'over',
      captain_a: ME,
      captain_b: id('Priya'),
      started_at: iso(-155),
      over_at: iso(-60),
    }),
    participants: part('over', EIGHT, AB),
  },
}
matches.demo = { ...clone(matches.teams), match: { ...matches.teams.match, id: 'demo' } }

// ---------------------------------------------------------------- live score (simplified)
type Snap = { score: Score }
const scores: Record<string, Score | null> = {}
const history: Record<string, Snap[]> = {}
const side = (matchId: string, team: Team) =>
  matches[matchId].participants.filter((p) => p.team === team && !p.left_at).map((p) => p.player_id)

function newInnings(
  n: 1 | 2,
  team: Team,
  overs: number,
  striker: string,
  non: string,
  bowler: string,
) {
  return {
    number: n,
    batting_team: team,
    overs,
    runs: 0,
    wickets: 0,
    legal_balls: 0,
    extras: 0,
    ended: false,
    striker_id: striker,
    non_striker_id: non,
    bowler_id: bowler,
    last_over_bowler_id: null,
    free_hit: false,
    batters: [striker, non].map((p) => ({
      player_id: p,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      how_out: null,
      fielder_id: null,
      bowler_id: null,
      out: false,
    })),
    bowlers: [{ player_id: bowler, legal_balls: 0, runs: 0, wickets: 0 }],
    this_over: [],
    recent: [],
  } as Score['innings'][number]
}

function record(matchId: string, b: BallInput): Score {
  const s = scores[matchId]!
  history[matchId] = [...(history[matchId] ?? []), { score: clone(s) }]
  const inn = s.innings[s.innings.length - 1]
  if (inn.ended) throw new RpcError('INNINGS_OVER')
  if (!inn.bowler_id) throw new RpcError('BOWLER_NEEDED')
  const legal = !b.extra
  const extraRuns = b.extra ? 1 + (b.extraRuns ?? 0) : 0
  const striker = inn.striker_id!
  const ball = {
    seq: inn.recent.length ? inn.recent[0].seq + 1 : 1,
    over: Math.floor(inn.legal_balls / 6),
    ball: legal ? (inn.legal_balls % 6) + 1 : inn.legal_balls % 6,
    batter_id: striker,
    bowler_id: inn.bowler_id,
    runs: b.runs,
    extra: b.extra ?? null,
    extra_runs: extraRuns,
    legal,
    wicket: b.wicket ?? null,
    out_id: b.wicket ? (b.outId ?? striker) : null,
    fielder_id: b.fielderId ?? null,
  }
  inn.runs += b.runs + extraRuns
  inn.extras += extraRuns
  if (legal) inn.legal_balls += 1
  const bat = inn.batters.find((x) => x.player_id === striker)!
  bat.runs += b.runs
  if (b.extra !== 'wide') bat.balls += 1
  if (b.runs === 4) bat.fours += 1
  if (b.runs === 6) bat.sixes += 1
  const bowl = inn.bowlers.find((x) => x.player_id === inn.bowler_id)!
  bowl.runs += b.runs + extraRuns
  if (legal) bowl.legal_balls += 1
  // No free hit after a no ball (Jerry, 2026-11-19), as in production.
  inn.free_hit = false
  if (b.wicket) {
    inn.wickets += 1
    if (b.wicket !== 'run_out') bowl.wickets += 1
    const out = inn.batters.find((x) => x.player_id === ball.out_id)!
    Object.assign(out, {
      out: true,
      how_out: b.wicket,
      fielder_id: b.fielderId ?? null,
      bowler_id: inn.bowler_id,
    })
    if (b.nextBatter) {
      inn.batters.push({
        player_id: b.nextBatter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        how_out: null,
        fielder_id: null,
        bowler_id: null,
        out: false,
      })
    }
    if (ball.out_id === inn.striker_id) inn.striker_id = b.nextBatter ?? null
    else inn.non_striker_id = b.nextBatter ?? null
  }
  const ran = b.extra === 'wide' ? (b.extraRuns ?? 0) : b.runs
  if (ran % 2 === 1) [inn.striker_id, inn.non_striker_id] = [inn.non_striker_id, inn.striker_id]
  inn.recent = [ball, ...inn.recent].slice(0, 6)
  inn.this_over = [...inn.this_over, ball]
  if (legal && inn.legal_balls % 6 === 0) {
    ;[inn.striker_id, inn.non_striker_id] = [inn.non_striker_id, inn.striker_id]
    inn.last_over_bowler_id = inn.bowler_id
    inn.bowler_id = null
  }
  const sideSize = side(matchId, inn.batting_team).length
  const target = s.innings.length === 2 ? s.innings[0].runs + 1 : null
  inn.ended =
    inn.legal_balls >= inn.overs * 6 ||
    inn.wickets >= sideSize - 1 ||
    (target !== null && inn.runs >= target)
  if (inn.number === 1 && inn.ended) s.target = inn.runs + 1
  if (inn.number === 2 && inn.ended) {
    const first = s.innings[0]
    s.result =
      inn.runs > first.runs
        ? {
            winner: inn.batting_team,
            tie: false,
            by_runs: null,
            by_wickets: sideSize - 1 - inn.wickets,
          }
        : inn.runs < first.runs
          ? {
              winner: first.batting_team,
              tie: false,
              by_runs: first.runs - inn.runs,
              by_wickets: null,
            }
          : { winner: null, tie: true, by_runs: null, by_wickets: null }
  }
  return clone(s)
}

// A live game part-way through the first innings.
scores.live = {
  // localStorage 'mock-scorer' = 'other' previews the live view that everyone else sees.
  scorer_id: localStorage.getItem('mock-scorer') === 'other' ? id('Priya') : ME,
  target: null,
  result: null,
  innings: [newInnings(1, 'A', 6, ME, id('Isha'), id('Priya'))],
}
for (const runs of [1, 4, 0, 6, 2]) record('live', { runs })
record('live', { runs: 0, extra: 'wide', extraRuns: 0 })
history.live = []

// localStorage 'mock-over' = 'scored' gives the finished match a score (Match over with the
// painted totals and top performers, and the full scorecard); otherwise it shows "No score kept".
if (localStorage.getItem('mock-over') === 'scored') {
  scores.over = {
    scorer_id: ME,
    target: null,
    result: null,
    innings: [newInnings(1, 'A', 1, ME, id('Isha'), id('Priya'))],
  }
  for (const b of [
    { runs: 4 },
    { runs: 1 },
    { runs: 6 },
    { runs: 0, wicket: 'caught', fielderId: id('Sachin'), nextBatter: id('Neha') },
    { runs: 2 },
    { runs: 1 },
  ] as BallInput[])
    record('over', b)
  scores.over!.innings.push(newInnings(2, 'B', 1, id('Priya'), id('Sachin'), ME))
  for (const b of [
    { runs: 1 },
    { runs: 0 },
    { runs: 4 },
    { runs: 0, wicket: 'bowled', nextBatter: id('Karan') },
    { runs: 2 },
    { runs: 1 },
  ] as BallInput[])
    record('over', b)
  history.over = []
}

// ---------------------------------------------------------------- ratings and profiles
const queues: Record<string, QueuePlayer[]> = {
  over: EIGHT.filter((n) => n !== 'Aman').map((n, i) => ({
    player_id: id(n),
    display_name: n,
    team: AB[EIGHT.indexOf(n)],
    done: i < 2,
  })),
}
const season0: Record<Skill, Season0Row[]> = {
  bat: [],
  bowl: [],
  field: [],
}
for (const skill of ['bat', 'bowl', 'field'] as Skill[]) {
  season0[skill] = players
    .filter((p) => p.id !== ME)
    .map((p, i) => ({ player_id: p.id, display_name: p.display_name, tier: null, answered: i < 3 }))
}
const leaderboard = (tab: LeaderboardTab): Leaderboard => ({
  stale: false,
  rows: players
    .map((p, i) => ({
      rank: i + 1,
      player_id: p.id,
      display_name: p.display_name,
      score:
        tab === 'overall'
          ? OVERALL[p.id]
          : Math.round((OVERALL[p.id] + (i % 3) * 0.2 - 0.2) * 10) / 10,
      rated_matches: 12 - i,
      provisional: i > 9,
      movement: tab === 'overall' ? [2, 0, -1, 1, 0, null, -2, 3, 0, 0, -1, null][i] : null,
    }))
    .sort((a, b) => b.score - a.score)
    .map((r, i) => ({ ...r, rank: i + 1 })),
})
const profile = (playerId: string): Profile => {
  const o = OVERALL[playerId]
  const trend = Array.from({ length: 6 }, (_, i) => ({
    match_id: `h${i}`,
    played_at: iso(-(6 - i) * 7 * 1440),
    team: (i % 2 ? 'A' : 'B') as Team,
    captain: i % 2 ? 'Aman' : 'Priya',
    score:
      i === 2
        ? null
        : {
            runs: 58 + i * 4,
            wickets: 2 + (i % 4),
            balls: 36,
            opp_runs: 66 - i,
            opp_wickets: 4,
            opp_balls: 36,
            result: (58 + i * 4 > 66 - i ? 'won' : 58 + i * 4 < 66 - i ? 'lost' : 'tie') as
              'won' | 'lost' | 'tie',
          },
    raters: 5 + (i % 3),
    bat: Math.round((o - 0.6 + i * 0.15) * 10) / 10,
    bowl: Math.round((o - 0.3 + (i % 2) * 0.4) * 10) / 10,
    field: Math.round((o + 0.1 - (i % 3) * 0.2) * 10) / 10,
  }))
  return {
    stale: false,
    player_id: playerId,
    display_name: players.find((p) => p.id === playerId)?.display_name ?? 'Someone',
    revealed: true,
    ratings: {
      bat: o + 0.2,
      bowl: o - 0.3,
      field: o + 0.1,
      overall: o,
      rank: players.findIndex((p) => p.id === playerId) + 1,
      movement: 1,
      rated_matches: 9,
      provisional: false,
      delta: { bat: 0.2, bowl: -0.1, field: 0 },
    },
    trend,
    history: [...trend].reverse(),
  }
}

const balance = (matchId: string): TeamBalance => {
  const ps = matches[matchId]?.participants.filter((p) => !p.left_at) ?? []
  const avg = (team: Team) => {
    const xs = ps.filter((p) => p.team === team).map((p) => OVERALL[p.player_id])
    const v = xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null
    return { bat: v, bowl: v === null ? null : v - 0.1, field: v === null ? null : v + 0.05 }
  }
  const a = avg('A')
  const b = avg('B')
  const gap = a.bat !== null && b.bat !== null ? Math.abs(a.bat - b.bat) : null
  return {
    a,
    b,
    gap,
    evenness: gap === null ? null : Math.max(0, Math.round(100 - gap * 40)),
    game_of_day: matchId === 'live' ? 2 : 1,
    players: ps.map((p) => ({ player_id: p.player_id, overall: OVERALL[p.player_id] })),
  }
}

const kindOf = (): Kind =>
  localStorage.getItem('mock-kind') === 'spectator' ? 'spectator' : 'player'
const playedOf = () => Number(localStorage.getItem('mock-played') ?? 6)
let access: Access = {
  state: 'player',
  display_name: 'Aman',
  is_admin: true,
  reset: null,
  kind: kindOf(),
  played: playedOf(),
}
let requests: AdminRequests = {
  joins: [{ id: 'j1', display_name: 'Rahul', created_at: iso(-30), kind: 'player' }],
  resets: [{ id: 'r1', player_id: id('Dev'), display_name: 'Dev', created_at: iso(-12) }],
}
const adminPlayers: AdminPlayer[] = players.map((p, i) => ({
  id: p.id,
  display_name: p.display_name,
  is_admin: i === 0,
  active: i !== 11,
  kind: p.kind,
  avatar_version: p.avatar_version,
}))

const row = (matchId: string) => {
  const m = matches[matchId]
  if (!m) throw new RpcError('INVALID_TRANSITION')
  return m
}

export const api = {
  hasSession: () => wait(access.state !== 'none', 0),
  ensureSession: () => wait(undefined, 0),
  myPlayerId: () => wait(access.state === 'player' ? ME : null),
  listPlayers: () => wait(clone(players)),
  signIn: (name: string, pin: string) => {
    const ok = name.trim().toLowerCase() === 'aman' && pin === '0000'
    if (ok)
      access = {
        state: 'player',
        display_name: 'Aman',
        is_admin: true,
        reset: null,
        kind: kindOf(),
        played: playedOf(),
      }
    return wait({ ok, error: ok ? null : ('BAD_PIN' as const), tries_left: null }, 400)
  },
  claimPlayer: () => wait({ ok: true, error: null, tries_left: null }),
  // localStorage 'mock-season0' = 'open' previews Season 0 before the reveal.
  // localStorage 'mock-ratings' = 'on' previews the app with ratings switched on (Phase 6g: off).
  getPublicConfig: () =>
    wait({
      season0_reveal_at:
        localStorage.getItem('mock-season0') === 'open' ? iso(3 * 1440) : iso(-3 * 1440),
      min_players: 6,
      ratings_enabled: RATINGS_ON,
    }),
  getMyAccess: () => wait(clone(access)),
  // Task 48: your name, how you take part, your photo.
  setDisplayName: (name: string) => {
    const n = name.trim().replace(/\s+/g, ' ')
    if (!n || n.length > 40) throw new RpcError('NAME_INVALID')
    if (players.some((p) => p.id !== ME && p.display_name.toLowerCase() === n.toLowerCase()))
      throw new RpcError('NAME_TAKEN')
    players.find((p) => p.id === ME)!.display_name = n
    access = { ...access, display_name: n }
    return wait(undefined)
  },
  setMyKind: (kind: Kind) => {
    const me = players.find((p) => p.id === ME)!
    me.kind = kind
    access = { ...access, kind }
    localStorage.setItem('mock-kind', kind)
    let left = 0
    if (kind === 'spectator') {
      for (const m of Object.values(matches)) {
        if (m.match.status !== 'proposed' && m.match.status !== 'teams_set') continue
        const mine = m.participants.find((p) => p.player_id === ME && !p.left_at)
        if (mine) {
          mine.left_at = iso(0)
          mine.team = null
          left++
        }
      }
    }
    return wait({ left })
  },
  uploadAvatar: async (playerId: string, image: Blob) => {
    const url = await new Promise<string>((res) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result))
      r.readAsDataURL(image)
    })
    setMockAvatar(playerId, url)
    const p = players.find((x) => x.id === playerId)!
    p.avatar_version = (p.avatar_version ?? 0) + 1
    return wait(p.avatar_version)
  },
  removeAvatar: (playerId: string = ME) => {
    setMockAvatar(playerId, null)
    players.find((p) => p.id === playerId)!.avatar_version = null
    return wait(undefined)
  },
  adminRemoveAvatar: (playerId: string) => {
    setMockAvatar(playerId, null)
    players.find((p) => p.id === playerId)!.avatar_version = null
    adminPlayers.find((p) => p.id === playerId)!.avatar_version = null
    return wait(undefined)
  },
  acknowledgeAccess: () => wait(undefined),
  requestJoin: (name: string, _pin?: string, kind: Kind = 'player') => {
    access = { state: 'pending', display_name: name, is_admin: false, reset: null, kind, played: 0 }
    return wait(undefined, 400)
  },
  cancelJoinRequest: () => {
    access = {
      state: 'none',
      display_name: null,
      is_admin: false,
      reset: null,
      kind: 'player',
      played: 0,
    }
    return wait(undefined)
  },
  requestPinResetByName: (name: string) =>
    wait({ code: '482913', player_id: ME, display_name: name }),
  requestPinReset: () => wait({ code: '482913' }),
  setNewPin: () => wait({ ok: true, error: null, tries_left: null }),
  adminListRequests: () => wait(clone(requests)),
  adminDecideJoin: (requestId: string) => {
    requests = { ...requests, joins: requests.joins.filter((j) => j.id !== requestId) }
    return wait(undefined, 350)
  },
  adminDecideReset: (requestId: string) => {
    requests = { ...requests, resets: requests.resets.filter((j) => j.id !== requestId) }
    return wait(undefined, 350)
  },
  adminListPlayers: () => wait(clone(adminPlayers)),
  adminSetAdmin: (playerId: string, on: boolean) => {
    adminPlayers.find((p) => p.id === playerId)!.is_admin = on
    return wait(undefined, 350)
  },
  adminSetActive: (playerId: string, on: boolean) => {
    adminPlayers.find((p) => p.id === playerId)!.active = on
    return wait(undefined, 350)
  },
  getSeason0Queue: (skill: Skill) => wait(clone(season0[skill])),
  submitSeason0: (rateeId: string, skill: Skill, tier: Tier) => {
    const r = season0[skill].find((x) => x.player_id === rateeId)!
    Object.assign(r, { tier, answered: true })
    return wait(undefined, 150)
  },
  getLeaderboard: (tab: LeaderboardTab) => wait(leaderboard(tab)),
  getProfile: (playerId: string) => wait(profile(playerId === 'demo' ? ME : playerId)),
  // Phase 6g: sample stats from the live-score shape; the numbers vary a little by player.
  getPlayerStats: (playerId: string): Promise<PlayerStats | null> => {
    const pid = playerId === 'demo' ? ME : playerId
    const i = players.findIndex((p) => p.id === pid)
    if (i < 0) return wait(null)
    const runs = 120 - i * 7
    const history = profile(pid).history.map((h) => ({
      match_id: h.match_id,
      played_at: h.played_at,
      team: h.team,
      captain: h.captain,
      score: h.score,
    }))
    return wait({
      player_id: pid,
      display_name: players[i].display_name,
      played: history.length,
      won: history.filter((h) => h.score?.result === 'won').length,
      lost: history.filter((h) => h.score?.result === 'lost').length,
      tied: history.filter((h) => h.score?.result === 'tie').length,
      batting: {
        innings: 5,
        runs,
        balls: 80 - i,
        fours: 9 - (i % 4),
        sixes: 4 - (i % 3),
        outs: 3,
        highest: 38 - i,
        average: Math.round((runs / 3) * 100) / 100,
        strike_rate: Math.round(((runs * 100) / (80 - i)) * 100) / 100,
      },
      bowling: {
        balls: 54,
        runs: 70 + i,
        wickets: 6 - (i % 4),
        economy: Math.round((((70 + i) * 6) / 54) * 100) / 100,
        best: { wickets: 2, runs: 9 + i },
      },
      fielding: { catches: 3 - (i % 3), run_outs: i % 2, stumpings: 0 },
      history,
    })
  },
  getRecentResults: (): Promise<RecentResult[]> =>
    wait(
      Object.values(matches)
        .filter((m) => m.match.status === 'over' || m.match.status === 'closed')
        .map((m) => {
          const s = scores[m.match.id]
          const name = (id: string | null) => players.find((p) => p.id === id)?.display_name ?? null
          return {
            match_id: m.match.id,
            starts_at: m.match.starts_at,
            venue: m.match.venue,
            captain_a: name(m.match.captain_a),
            captain_b: name(m.match.captain_b),
            score: s
              ? {
                  runs: s.innings[0]?.runs ?? null,
                  wickets: s.innings[0]?.wickets ?? null,
                  balls: s.innings[0]?.legal_balls ?? null,
                  opp_runs: s.innings[1]?.runs ?? null,
                  opp_wickets: s.innings[1]?.wickets ?? null,
                  opp_balls: s.innings[1]?.legal_balls ?? null,
                  result: null,
                }
              : null,
          }
        }),
    ),
  proposeMatch: (startsAt: string, venue: string) => {
    const mid = `m${Object.keys(matches).length}`
    matches[mid] = {
      match: match({ id: mid, starts_at: startsAt, venue }),
      participants: part(mid, ['Aman']),
    }
    return wait(mid, 400)
  },
  joinMatch: (matchId: string) => {
    const r = row(matchId)
    const me = r.participants.find((p) => p.player_id === ME)
    if (me) me.left_at = null
    else
      r.participants.push({
        match_id: matchId,
        player_id: ME,
        team: null,
        joined_at: iso(0),
        left_at: null,
      })
    return wait(undefined, 300)
  },
  leaveMatch: (matchId: string) => {
    const me = row(matchId).participants.find((p) => p.player_id === ME)
    if (me) me.left_at = iso(0)
    else
      row(matchId).participants.push({
        match_id: matchId,
        player_id: ME,
        team: null,
        joined_at: iso(0),
        left_at: iso(0),
      })
    return wait(undefined, 300)
  },
  cancelMatch: (matchId: string) => {
    row(matchId).match.status = 'cancelled'
    return wait(undefined, 300)
  },
  getMatch: (matchId: string) => wait(matches[matchId] ? clone(matches[matchId]) : null),
  listUpcomingMatches: () =>
    wait(
      Object.values(matches)
        .filter(
          (m) =>
            m.match.id !== 'demo' &&
            ['proposed', 'teams_set', 'live', 'over'].includes(m.match.status),
        )
        .sort((a, b) => a.match.starts_at.localeCompare(b.match.starts_at))
        .map(clone),
    ),
  getTeamBalance: (matchId: string) => wait(balance(matchId)),
  suggestCaptains: (matchId: string): Promise<CaptainPair[]> =>
    wait(
      matchId
        ? [
            { captain_a: ME, captain_b: id('Priya') },
            { captain_a: id('Isha'), captain_b: id('Sachin') },
            { captain_a: id('Neha'), captain_b: id('Karan') },
          ]
        : [],
    ),
  makeTeams: (matchId: string, captains?: CaptainPair) => {
    const r = row(matchId)
    const ins = r.participants.filter((p) => !p.left_at)
    // Ratings off (Phase 6g): captains on their sides, a toss, everyone else to pick.
    ins.forEach((p, i) => {
      p.team = RATINGS_ON ? AB[i % 2] : null
      p.picked_at = null
    })
    r.match.first_pick = RATINGS_ON ? null : Math.random() < 0.5 ? 'A' : 'B'
    r.match.status = 'teams_set'
    r.match.captain_a = captains?.captain_a ?? ins[0].player_id
    r.match.captain_b = captains?.captain_b ?? ins[1].player_id
    for (const [cap, team] of [
      [r.match.captain_a, 'A'],
      [r.match.captain_b, 'B'],
    ] as const) {
      const p = ins.find((x) => x.player_id === cap)
      if (p) p.team = team
    }
    return wait(undefined, 400)
  },
  pickPlayer: (matchId: string, playerId: string) => {
    const r = row(matchId)
    const ins = r.participants.filter((p) => !p.left_at)
    const a = ins.filter((p) => p.team === 'A').length
    const b = ins.filter((p) => p.team === 'B').length
    const turn = a < b ? 'A' : b < a ? 'B' : (r.match.first_pick ?? 'A')
    const p = ins.find((x) => x.player_id === playerId && !x.team)
    if (!p) throw new RpcError('INVALID_TRANSITION')
    p.team = turn
    p.picked_at = new Date().toISOString()
    return wait(undefined, 200)
  },
  undoPick: (matchId: string) => {
    const picked = row(matchId)
      .participants.filter((p) => !p.left_at && p.team && p.picked_at)
      .sort((x, y) => y.picked_at!.localeCompare(x.picked_at!))
    if (!picked[0]) throw new RpcError('INVALID_TRANSITION')
    picked[0].team = null
    picked[0].picked_at = null
    return wait(undefined, 200)
  },
  movePlayer: (matchId: string, playerId: string): Promise<Balance> => {
    const p = row(matchId).participants.find((x) => x.player_id === playerId)!
    p.team = p.team === 'A' ? 'B' : 'A'
    return wait(balance(matchId), 250)
  },
  swapPlayers: (matchId: string, playerA: string, playerB: string): Promise<Balance> => {
    const ps = row(matchId).participants
    const a = ps.find((x) => x.player_id === playerA)!
    const b = ps.find((x) => x.player_id === playerB)!
    if (!a.team || !b.team || a.team === b.team) throw new RpcError('INVALID_TRANSITION')
    ;[a.team, b.team] = [b.team, a.team]
    return wait(balance(matchId), 250)
  },
  startMatch: (matchId: string) => {
    if (row(matchId).participants.some((p) => !p.left_at && !p.team)) {
      throw new RpcError('PICKS_LEFT')
    }
    Object.assign(row(matchId).match, { status: 'live', started_at: iso(0) })
    return wait(undefined, 400)
  },
  undoStart: (matchId: string) => {
    Object.assign(row(matchId).match, { status: 'teams_set', started_at: null })
    scores[matchId] = null
    return wait(undefined, 300)
  },
  markOver: (matchId: string) => {
    Object.assign(row(matchId).match, { status: 'over', over_at: iso(0) })
    return wait(undefined, 400)
  },
  playAgain: (matchId: string) => {
    const mid = `${matchId}2`
    matches[mid] = clone(row(matchId))
    Object.assign(matches[mid].match, {
      id: mid,
      status: 'teams_set',
      started_at: null,
      over_at: null,
    })
    matches[mid].participants.forEach((p) => (p.match_id = mid))
    return wait(mid, 400)
  },
  getPendingRating: (): Promise<PendingRating | null> =>
    wait(
      RATINGS_ON && queues.over.some((q) => !q.done)
        ? {
            match_id: 'over',
            remaining: queues.over.filter((q) => !q.done).length,
            games: 1,
            gate: 'soft',
            day_games: 2,
            game_number: 1,
          }
        : null,
    ),
  getRatingQueue: (matchId: string) => wait(clone(queues[matchId] ?? queues.over)),
  getRatingCompletion: () => wait({ rated: 3, total: 8 }),
  submitMatchRatings: (matchId: string, rateeId: string, ratings: MatchScores) => {
    void ratings
    const q = (queues[matchId] ?? queues.over).find((x) => x.player_id === rateeId)
    if (q) q.done = true
    return wait(undefined, 250)
  },
  getScore: (matchId: string) => wait(scores[matchId] ? clone(scores[matchId]) : null, 120),
  startInnings: (
    matchId: string,
    setup: {
      battingTeam: Team
      overs: number
      striker: string
      nonStriker: string
      bowler: string
    },
  ) => {
    const s = scores[matchId]
    const inn = newInnings(
      s ? 2 : 1,
      setup.battingTeam,
      s ? s.innings[0].overs : setup.overs,
      setup.striker,
      setup.nonStriker,
      setup.bowler,
    )
    scores[matchId] = s
      ? { ...s, scorer_id: ME, innings: [...s.innings, inn] }
      : { scorer_id: ME, target: null, result: null, innings: [inn] }
    return wait(clone(scores[matchId]!), 300)
  },
  recordBall: (matchId: string, ball: BallInput) => wait(record(matchId, ball), 200),
  setBowler: (matchId: string, bowler: string) => {
    const inn = scores[matchId]!.innings.at(-1)!
    if (bowler === inn.last_over_bowler_id) throw new RpcError('SAME_BOWLER')
    inn.bowler_id = bowler
    if (!inn.bowlers.some((b) => b.player_id === bowler)) {
      inn.bowlers.push({ player_id: bowler, legal_balls: 0, runs: 0, wickets: 0 })
    }
    inn.this_over = []
    return wait(clone(scores[matchId]!), 200)
  },
  undoBall: (matchId: string) => {
    const h = history[matchId] ?? []
    const prev = h.pop()
    if (prev) scores[matchId] = prev.score
    else if (scores[matchId]) {
      const s = scores[matchId]!
      scores[matchId] = s.innings.length > 1 ? { ...s, innings: s.innings.slice(0, 1) } : null
    }
    return wait(scores[matchId] ? clone(scores[matchId]!) : null, 200)
  },
  takeOverScoring: (matchId: string) => {
    scores[matchId]!.scorer_id = ME
    return wait(clone(scores[matchId]!), 250)
  },
  signOut: () => {
    access = {
      state: 'none',
      display_name: null,
      is_admin: false,
      reset: null,
      kind: 'player',
      played: 0,
    }
    return wait(undefined, 300)
  },
}
