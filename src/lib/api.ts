import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Every call to the database goes through this file, so tests can swap it for a fake.
// The client is created on first use: unit tests import screens without any Supabase env vars.

let client: SupabaseClient | undefined
function supabase() {
  client ??= createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
  return client
}

/** A database error carrying one of the stable codes from docs/PLAN.md (e.g. NOT_SIGNED_IN). */
export class RpcError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

/** The request never got an answer (offline, dropped connection). Safe to retry as-is. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

// supabase-js doesn't throw when fetch fails: it returns an error with an empty code. A real
// answer from the database always carries one (P0001 for our stable codes).
function toError(error: { message: string; code?: string }) {
  return error.code ? new RpcError(error.message) : new NetworkError(error.message)
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args)
  if (error) throw toError(error)
  return data as T
}

/** Reads of tables whose row-level policy lets any signed-in player see them (matches, rosters). */
async function rows<T>(
  query: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>,
) {
  const { data, error } = await query
  if (error) throw toError(error)
  return data as T
}

/** Task 48: how someone takes part. Spectators watch only: no I'm in, never picked or captain. */
export type Kind = 'player' | 'spectator'
/** avatar_version: null = no photo; it changes on each upload so phones fetch the new one. */
export type Player = {
  id: string
  display_name: string
  kind?: Kind
  avatar_version?: number | null
}

/** What this browser is (docs/PLAN.md → get_my_access): drives the sign-in screens. */
export type Access = {
  state: 'none' | 'pending' | 'rejected' | 'player'
  display_name: string | null
  is_admin: boolean
  /** Task 48: player or spectator, and matches finished (first-visit tips show while < 2). */
  kind?: Kind
  played?: number
  reset: {
    player_id: string
    display_name: string
    state: 'pending' | 'approved' | 'rejected' | 'expired'
  } | null
}
export type NewPinResult = { ok: boolean; error: 'BAD_CODE' | null; tries_left: number | null }
export type JoinRequest = { id: string; display_name: string; created_at: string; kind?: Kind }
export type ResetRequest = JoinRequest & { player_id: string }
export type AdminRequests = { joins: JoinRequest[]; resets: ResetRequest[] }
export type AdminPlayer = {
  id: string
  display_name: string
  is_admin: boolean
  active: boolean
  kind?: Kind
  avatar_version?: number | null
}
export type ClaimResult = {
  ok: boolean
  error: 'BAD_PIN' | 'PIN_LOCKED' | null
  tries_left: number | null
}
export type PublicConfig = {
  season0_reveal_at: string | null
  min_players: number
  /** Phase 6g: Season 0, post-match ratings, Rankings and the rating Profile. Off for now. */
  ratings_enabled?: boolean
}

export type Skill = 'bat' | 'bowl' | 'field'
/** Season 0 tier: 1 = 1–3, 2 = 4–6, 3 = 7–8, 4 = 9–10; null = "not sure". */
export type Tier = 1 | 2 | 3 | 4 | null
export type Season0Row = {
  player_id: string
  display_name: string
  tier: Tier
  /** False until the caller answers; separates "not sure" (null tier) from unanswered. */
  answered: boolean
}

export type LeaderboardTab = 'overall' | Skill
export type LeaderboardRow = {
  rank: number
  player_id: string
  display_name: string
  score: number
  rated_matches: number
  provisional: boolean
  /** Places gained since the previous snapshot (Overall tab only); null when unknown. */
  movement: number | null
}
export type Leaderboard = { stale: boolean; rows: LeaderboardRow[] }

/** A finished match's score for one team: theirs, then the other side's (null if it didn't bat). */
/** A player's record from finished matches (get_player_stats): public match facts only. */
export type PlayerStats = {
  player_id: string
  display_name: string
  played: number
  won: number
  lost: number
  tied: number
  batting: {
    innings: number
    runs: number
    balls: number
    fours: number
    sixes: number
    outs: number
    highest: number | null
    average: number | null
    strike_rate: number | null
  }
  bowling: {
    balls: number
    runs: number
    wickets: number
    economy: number | null
    best: { wickets: number; runs: number } | null
  }
  fielding: { catches: number; run_outs: number; stumpings: number }
  history: {
    match_id: string
    played_at: string
    team: Team | null
    captain: string | null
    score: MatchScoreLine | null
  }[]
}
/** A finished match for Home's Recent results; score from Team A's side. */
export type RecentResult = {
  match_id: string
  starts_at: string
  venue: string
  captain_a: string | null
  captain_b: string | null
  score: MatchScoreLine | null
}
export type MatchScoreLine = {
  runs: number | null
  wickets: number | null
  balls: number | null
  opp_runs: number | null
  opp_wickets: number | null
  opp_balls: number | null
  result: 'won' | 'lost' | 'tie' | null
}
export type ProfileMatch = {
  match_id: string
  played_at: string
  team: 'A' | 'B' | null
  /** The captain of the player's team in that match ("Team Aman"). */
  captain: string | null
  /** The live score from this player's team's side; null when nobody scored the match. */
  score: MatchScoreLine | null
  /** Most raters any one skill had; null when the match produced no score. */
  raters: number | null
  /** Null when hidden (fewer than 4 raters) or not rated. */
  bat: number | null
  bowl: number | null
  field: number | null
}
export type Profile = {
  stale: boolean
  player_id: string
  display_name: string
  revealed: boolean
  ratings: {
    bat: number | null
    bowl: number | null
    field: number | null
    overall: number | null
    rank: number | null
    movement: number | null
    rated_matches: number
    provisional: boolean
    delta: { bat: number | null; bowl: number | null; field: number | null }
  } | null
  /** Last 8 rated matches, oldest first. */
  trend: ProfileMatch[]
  /** Every closed match played, newest first. */
  history: ProfileMatch[]
}

export type MatchStatus =
  'proposed' | 'matchup_vote' | 'teams_set' | 'live' | 'over' | 'closed' | 'cancelled'
export type Match = {
  id: string
  proposed_by: string
  starts_at: string
  venue: string
  status: MatchStatus
  captain_a: string | null
  captain_b: string | null
  started_at: string | null
  over_at: string | null
  /** Ratings off (Phase 6g): the side that won the toss and picks first. */
  first_pick?: 'A' | 'B' | null
}
/** One player's answer to a request: in (left_at null) or "can't make it" (left_at set). */
export type Participant = {
  match_id: string
  player_id: string
  team: 'A' | 'B' | null
  joined_at: string
  left_at: string | null
  /** Ratings off: when a captain picked this player (null for captains and the pool). */
  picked_at?: string | null
}
/** A suggested captain pair (ids only; overalls come from get_team_balance). */
export type CaptainPair = { captain_a: string; captain_b: string }
/** Team averages and % even (move_player returns this; get_team_balance adds the rest). */
export type Balance = {
  a: SkillTriple
  b: SkillTriple
  gap: number | null
  evenness: number | null
}
export type SkillTriple = { bat: number | null; bowl: number | null; field: number | null }
export type TeamBalance = Balance & {
  /** 1 for the first game of its match day, 2 for the next, ... */
  game_of_day: number
  /** Overall from the latest snapshot; null when unrated. */
  players: { player_id: string; overall: number | null }[]
}
export type PendingRating = {
  match_id: string
  /** Teammates still to rate across that match day. */
  remaining: number
  /** That day's games still unfinished. */
  games: number
  gate: 'soft' | 'hard'
  /** Games the caller played that day, and which of them match_id is ("Game 2 of 3"). */
  day_games: number
  game_number: number
}
export type QueuePlayer = {
  player_id: string
  display_name: string
  team: 'A' | 'B' | null
  done: boolean
}
/** null = didn't bat / didn't bowl. */
export type MatchScores =
  { bat: number | null; bowl: number | null; field: number } | { unseen: true }
/** Live score (Phase 6d, docs/superpowers/specs/2026-11-10-live-score-design.md). */
export type Team = 'A' | 'B'
export type Extra = 'wide' | 'no_ball'
export type WicketKind = 'bowled' | 'caught' | 'run_out' | 'stumped'
export type Ball = {
  seq: number
  /** Completed overs before this ball (0-based) and its legal ball number within the over. */
  over: number
  ball: number
  batter_id: string
  bowler_id: string
  /** Off the bat. */
  runs: number
  extra: Extra | null
  /** Penalty plus runs run on a wide (no ball: the penalty only). */
  extra_runs: number
  legal: boolean
  wicket: WicketKind | null
  out_id: string | null
  fielder_id: string | null
}
export type BatterLine = {
  player_id: string
  runs: number
  balls: number
  fours: number
  sixes: number
  how_out: WicketKind | null
  fielder_id: string | null
  bowler_id: string | null
  out: boolean
}
export type BowlerLine = { player_id: string; legal_balls: number; runs: number; wickets: number }
export type Innings = {
  number: 1 | 2
  batting_team: Team
  overs: number
  runs: number
  wickets: number
  legal_balls: number
  extras: number
  ended: boolean
  striker_id: string | null
  non_striker_id: string | null
  /** Null between overs, until the scorer picks who bowls next. */
  bowler_id: string | null
  last_over_bowler_id: string | null
  free_hit: boolean
  /** Batting order, openers first; batters yet to bat are absent. */
  batters: BatterLine[]
  bowlers: BowlerLine[]
  this_over: Ball[]
  /** Last 6 balls, newest first. */
  recent: Ball[]
}
export type ScoreResult = {
  winner: Team | null
  tie: boolean
  by_runs: number | null
  by_wickets: number | null
}
export type Score = {
  scorer_id: string
  target: number | null
  result: ScoreResult | null
  innings: Innings[]
}
export type BallInput = {
  /** Off the bat (0–4, 6), including runs completed before a run out. Always 0 on a wide. */
  runs: number
  extra?: Extra | null
  /** Runs run on a wide only (0–4). The penalty is added by the database. */
  extraRuns?: number
  wicket?: WicketKind | null
  outId?: string | null
  fielderId?: string | null
  nextBatter?: string | null
}

const MATCH_COLUMNS =
  'id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at, first_pick'
const PARTICIPANT_COLUMNS = 'match_id, player_id, team, joined_at, left_at, picked_at'
/** Statuses shown as upcoming on Home: being organised, being played, or just over. */
const UPCOMING: MatchStatus[] = ['proposed', 'teams_set', 'live', 'over']

// One anonymous sign-up at a time: screens asking together share it (STRESS-12 found every first
// visit creating two anonymous users, which spends the free tier's hourly limit twice as fast).
let starting: Promise<void> | null = null

export const api = {
  /** Whether this browser already has a session (read from storage, no network). */
  async hasSession() {
    const { data } = await supabase().auth.getSession()
    return !!data.session
  },
  /**
   * Start an anonymous session if this browser has none. Called only when someone signs in,
   * signs up or asks for a PIN reset, so opening the app costs no sign-up.
   */
  ensureSession() {
    starting ??= (async () => {
      const { data } = await supabase().auth.getSession()
      if (data.session) return
      const { error } = await supabase().auth.signInAnonymously()
      if (error) throw toError(error)
    })().finally(() => {
      starting = null
    })
    return starting
  },
  myPlayerId: () => rpc<string | null>('my_player_id'),
  listPlayers: () => rpc<Player[]>('list_players'),
  /** Log in by name: an unknown name and a wrong PIN both come back as BAD_PIN. */
  signIn: async (name: string, pin: string) => {
    await api.ensureSession()
    return rpc<ClaimResult>('sign_in', { p_display_name: name, p_pin: pin })
  },
  claimPlayer: (playerId: string, pin: string) =>
    rpc<ClaimResult>('claim_player', { p_player_id: playerId, p_pin: pin }),
  getPublicConfig: () => rpc<PublicConfig>('get_public_config'),
  getMyAccess: () => rpc<Access>('get_my_access'),
  acknowledgeAccess: () => rpc<void>('acknowledge_access'),
  requestJoin: async (name: string, pin: string, kind: Kind = 'player') => {
    await api.ensureSession()
    return rpc<void>('request_join', { p_display_name: name, p_pin: pin, p_kind: kind })
  },
  /** Task 48: rename yourself (trimmed, 1–40 characters, unique ignoring case: NAME_TAKEN). */
  setDisplayName: (name: string) => rpc<void>('set_display_name', { p_name: name }),
  /** Task 48: player or spectator. Becoming a spectator leaves your proposed / teams_set
   * matches; returns how many were left. */
  setMyKind: (kind: Kind) => rpc<{ left: number }>('set_my_kind', { p_kind: kind }),
  /** Task 48: upload your photo (a square WebP made on the phone) to the public avatars bucket at
   * <player_id>.webp, then bump avatar_version so every phone fetches the new one. */
  uploadAvatar: async (playerId: string, image: Blob) => {
    const { error } = await supabase()
      .storage.from('avatars')
      // JPEG where the phone can't make WebP: the file keeps its name, served as what it is.
      .upload(`${playerId}.webp`, image, { upsert: true, contentType: image.type || 'image/webp' })
    if (error) throw toError(error)
    return rpc<number>('bump_avatar')
  },
  /** Deletes the file too (the "delete own" storage policy), then clears avatar_version. */
  removeAvatar: async (playerId: string) => {
    await supabase()
      .storage.from('avatars')
      .remove([`${playerId}.webp`])
    return rpc<void>('remove_avatar')
  },
  adminRemoveAvatar: (playerId: string) =>
    rpc<void>('admin_remove_avatar', { p_player_id: playerId }),
  cancelJoinRequest: () => rpc<void>('cancel_join_request'),
  /** code is null when a reset for that name is already approved. */
  requestPinResetByName: async (name: string) => {
    await api.ensureSession()
    return rpc<{ code: string | null; player_id: string; display_name: string }>(
      'request_pin_reset_by_name',
      { p_display_name: name },
    )
  },
  requestPinReset: async (playerId: string) => {
    await api.ensureSession()
    return rpc<{ code: string }>('request_pin_reset', { p_player_id: playerId })
  },
  setNewPin: async (playerId: string, pin: string, code: string | null = null) => {
    await api.ensureSession()
    return rpc<NewPinResult>('set_new_pin', { p_player_id: playerId, p_pin: pin, p_code: code })
  },
  adminListRequests: () => rpc<AdminRequests>('admin_list_requests'),
  adminDecideJoin: (requestId: string, approve: boolean) =>
    rpc<void>('admin_decide_join', { p_request_id: requestId, p_approve: approve }),
  adminDecideReset: (requestId: string, approve: boolean) =>
    rpc<void>('admin_decide_reset', { p_request_id: requestId, p_approve: approve }),
  adminListPlayers: () => rpc<AdminPlayer[]>('admin_list_players'),
  adminSetAdmin: (playerId: string, on: boolean) =>
    rpc<void>('admin_set_admin', { p_player_id: playerId, p_on: on }),
  adminSetActive: (playerId: string, on: boolean) =>
    rpc<void>('admin_set_active', { p_player_id: playerId, p_on: on }),
  getSeason0Queue: (skill: Skill) => rpc<Season0Row[]>('get_season0_queue', { p_skill: skill }),
  getLeaderboard: (tab: LeaderboardTab) => rpc<Leaderboard>('get_leaderboard', { p_skill: tab }),
  getProfile: (playerId: string) => rpc<Profile | null>('get_profile', { p_player_id: playerId }),
  proposeMatch: (startsAt: string, venue: string) =>
    rpc<string>('propose_match', { p_starts_at: startsAt, p_venue: venue }),
  joinMatch: (matchId: string) => rpc<void>('join_match', { p_match_id: matchId }),
  leaveMatch: (matchId: string) => rpc<void>('leave_match', { p_match_id: matchId }),
  cancelMatch: (matchId: string) => rpc<void>('cancel_match', { p_match_id: matchId }),
  async getMatch(matchId: string) {
    const [match, participants] = await Promise.all([
      rows<Match | null>(
        supabase().from('matches').select(MATCH_COLUMNS).eq('id', matchId).maybeSingle(),
      ),
      rows<Participant[]>(
        supabase().from('match_participants').select(PARTICIPANT_COLUMNS).eq('match_id', matchId),
      ),
    ])
    return match ? { match, participants } : null
  },
  /** Matches still to play (or being played), soonest first, with everyone's answers. */
  async listUpcomingMatches() {
    const since = new Date(Date.now() - 3 * 36e5).toISOString()
    const matches = await rows<Match[]>(
      supabase()
        .from('matches')
        .select(MATCH_COLUMNS)
        .in('status', UPCOMING)
        .gte('starts_at', since)
        .order('starts_at'),
    )
    const participants = matches.length
      ? await rows<Participant[]>(
          supabase()
            .from('match_participants')
            .select(PARTICIPANT_COLUMNS)
            .in(
              'match_id',
              matches.map((m) => m.id),
            ),
        )
      : []
    return matches.map((match) => ({
      match,
      participants: participants.filter((p) => p.match_id === match.id),
    }))
  },
  getTeamBalance: (matchId: string) =>
    rpc<TeamBalance>('get_team_balance', { p_match_id: matchId }),
  suggestCaptains: (matchId: string) =>
    rpc<CaptainPair[]>('suggest_captains', { p_match_id: matchId }),
  /** No captains: the top suggestion. Always a fresh split. */
  makeTeams: (matchId: string, captains?: CaptainPair) =>
    rpc<void>('make_teams', {
      p_match_id: matchId,
      p_captain_a: captains?.captain_a ?? null,
      p_captain_b: captains?.captain_b ?? null,
    }),
  /** Ratings off: pick a player for the side whose turn it is (Phase 6g). */
  pickPlayer: (matchId: string, playerId: string) =>
    rpc<void>('pick_player', { p_match_id: matchId, p_player_id: playerId }),
  undoPick: (matchId: string) => rpc<void>('undo_pick', { p_match_id: matchId }),
  movePlayer: (matchId: string, playerId: string) =>
    rpc<Balance>('move_player', { p_match_id: matchId, p_player_id: playerId }),
  /** Task 47: two non-captains on opposite sides change places in one step. */
  swapPlayers: (matchId: string, playerA: string, playerB: string) =>
    rpc<Balance>('swap_players', { p_match_id: matchId, p_player_a: playerA, p_player_b: playerB }),
  startMatch: (matchId: string) => rpc<void>('start_match', { p_match_id: matchId }),
  undoStart: (matchId: string) => rpc<void>('undo_start', { p_match_id: matchId }),
  /** The result comes only from the live score; nobody declares a winner. */
  markOver: (matchId: string) => rpc<void>('mark_over', { p_match_id: matchId }),
  getPlayerStats: (playerId: string) =>
    rpc<PlayerStats | null>('get_player_stats', { p_player_id: playerId }),
  getRecentResults: (limit = 5) => rpc<RecentResult[]>('get_recent_results', { p_limit: limit }),
  playAgain: (matchId: string, newSides: boolean) =>
    rpc<string>('play_again', { p_match_id: matchId, p_new_sides: newSides }),
  getPendingRating: (forMatch?: string) =>
    rpc<PendingRating | null>('get_pending_rating', forMatch ? { p_for_match: forMatch } : {}),
  getRatingQueue: (matchId: string) =>
    rpc<QueuePlayer[]>('get_rating_queue', { p_match_id: matchId }),
  getRatingCompletion: (matchId: string) =>
    rpc<{ rated: number; total: number }>('get_rating_completion', { p_match_id: matchId }),
  submitMatchRatings: (matchId: string, rateeId: string, ratings: MatchScores) =>
    rpc<void>('submit_match_ratings', {
      p_match_id: matchId,
      p_ratee_id: rateeId,
      p_ratings: ratings,
    }),
  /** Null when nobody has scored this game. */
  getScore: (matchId: string) => rpc<Score | null>('get_score', { p_match_id: matchId }),
  startInnings: (
    matchId: string,
    setup: {
      battingTeam: Team
      overs: number
      striker: string
      nonStriker: string
      bowler: string
    },
  ) =>
    rpc<Score>('start_innings', {
      p_match_id: matchId,
      p_batting_team: setup.battingTeam,
      p_overs: setup.overs,
      p_striker: setup.striker,
      p_non_striker: setup.nonStriker,
      p_bowler: setup.bowler,
    }),
  recordBall: (matchId: string, ball: BallInput) =>
    rpc<Score>('record_ball', {
      p_match_id: matchId,
      p_runs: ball.runs,
      p_extra: ball.extra ?? null,
      p_extra_runs: ball.extraRuns ?? 0,
      p_wicket: ball.wicket ?? null,
      p_out_id: ball.outId ?? null,
      p_fielder_id: ball.fielderId ?? null,
      p_next_batter: ball.nextBatter ?? null,
    }),
  setBowler: (matchId: string, bowler: string) =>
    rpc<Score>('set_bowler', { p_match_id: matchId, p_bowler: bowler }),
  undoBall: (matchId: string) => rpc<Score | null>('undo_ball', { p_match_id: matchId }),
  takeOverScoring: (matchId: string) => rpc<Score>('take_over_scoring', { p_match_id: matchId }),
  savePushSubscription: (endpoint: string, p256dh: string, auth: string) =>
    rpc<void>('save_push_subscription', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth }),
  deletePushSubscription: (endpoint: string) =>
    rpc<void>('delete_push_subscription', { p_endpoint: endpoint }),
  submitSeason0: (rateeId: string, skill: Skill, tier: Tier) =>
    rpc<void>('submit_season0', { p_ratee_id: rateeId, p_skill: skill, p_tier: tier }),
  /** Unmap the session on the server first, so a leftover token can't act as the player. */
  async signOut() {
    try {
      // This device stops getting this player's alerts (best effort; see src/lib/push.ts).
      const reg =
        'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
      const sub = await reg?.pushManager?.getSubscription()
      if (sub) {
        await rpc<void>('delete_push_subscription', { p_endpoint: sub.endpoint }).catch(() => {})
        await sub.unsubscribe().catch(() => false)
      }
      await rpc<void>('sign_out')
    } finally {
      await supabase().auth.signOut()
    }
  },
}

/** Task 48: a player's photo, or null. The version in the query string busts phone caches. */
export function avatarUrl(playerId: string, version: number | null | undefined): string | null {
  if (version === null || version === undefined) return null
  if (import.meta.env.MODE === 'mock') return mockAvatar(playerId, version)
  return `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/avatars/${playerId}.webp?v=${version}`
}
/** The mock keeps uploads in memory as data URLs; sample players get a drawn face. */
const mockAvatars = new Map<string, string>()
export function setMockAvatar(playerId: string, url: string | null) {
  if (url) mockAvatars.set(playerId, url)
  else mockAvatars.delete(playerId)
}
function mockAvatar(playerId: string, version: number) {
  const saved = mockAvatars.get(playerId)
  if (saved) return saved
  const hue = (version * 67 + playerId.length * 41) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="hsl(${hue} 45% 55%)"/><circle cx="20" cy="16.5" r="7" fill="#e8c19c"/><path d="M6 40c1.8-8.5 7.2-12 14-12s12.2 3.5 14 12z" fill="hsl(${(hue + 180) % 360} 60% 40%)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
