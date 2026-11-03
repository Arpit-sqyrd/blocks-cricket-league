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

export type Player = { id: string; display_name: string }

/** What this browser is (docs/PLAN.md → get_my_access): drives the sign-in screens. */
export type Access = {
  state: 'none' | 'pending' | 'rejected' | 'player'
  display_name: string | null
  is_admin: boolean
  reset: {
    player_id: string
    display_name: string
    state: 'pending' | 'approved' | 'rejected' | 'expired'
  } | null
}
export type NewPinResult = { ok: boolean; error: 'BAD_CODE' | null; tries_left: number | null }
export type JoinRequest = { id: string; display_name: string; created_at: string }
export type ResetRequest = JoinRequest & { player_id: string }
export type AdminRequests = { joins: JoinRequest[]; resets: ResetRequest[] }
export type AdminPlayer = { id: string; display_name: string; is_admin: boolean; active: boolean }
export type ClaimResult = {
  ok: boolean
  error: 'BAD_PIN' | 'PIN_LOCKED' | null
  tries_left: number | null
}
export type PublicConfig = {
  season0_reveal_at: string | null
  min_players: number
  test_mode: boolean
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

export type ProfileMatch = {
  match_id: string
  played_at: string
  team: 'A' | 'B' | null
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
  a_start_at: string | null
  b_start_at: string | null
  over_at: string | null
}
/** One player's answer to a request: in (left_at null) or "can't make it" (left_at set). */
export type Participant = {
  match_id: string
  player_id: string
  team: 'A' | 'B' | null
  joined_at: string
  left_at: string | null
}
export type MatchupOption = {
  id: string
  player_1: string
  player_2: string
  source: 'suggested' | 'nominated'
  overall_1: number | null
  overall_2: number | null
  /** When this pair last captained against each other; null if never. */
  last_faced_at: string | null
  /** Captaincies between the two in their own last 3 matches. */
  recent_captaincies: number
  /** Null until the caller has voted (or the vote is over). */
  votes: number | null
}
export type MatchupState = {
  status: MatchStatus
  vote_closes_at: string | null
  captain_a: string | null
  captain_b: string | null
  my_vote: string | null
  /** The caller has an unfinished rating that blocks voting in this match. */
  pending: boolean
  participants: number
  voted: number
  options: MatchupOption[]
}
export type SkillTriple = { bat: number | null; bowl: number | null; field: number | null }
export type TeamBalance = {
  a: SkillTriple
  b: SkillTriple
  gap: number | null
  evenness: number | null
  /** 1 for the first game of its match day, 2 for the next, ... */
  game_of_day: number
  /** Overall from the latest snapshot; null when unrated. */
  players: { player_id: string; overall: number | null }[]
}
export type Trade = {
  id: string
  match_id: string
  proposed_by: string
  give_player: string
  get_player: string
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'void'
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
const MATCH_COLUMNS =
  'id, proposed_by, starts_at, venue, status, captain_a, captain_b, a_start_at, b_start_at, over_at'
const PARTICIPANT_COLUMNS = 'match_id, player_id, team, joined_at, left_at'
/** Statuses shown as upcoming on Home: being organised, being played, or just over. */
const UPCOMING: MatchStatus[] = ['proposed', 'matchup_vote', 'teams_set', 'live', 'over']

/** PIN every fixture player has in test mode (docs/PLAN.md, Task 8). */
export const TEST_MODE_PIN = '0000'

export const api = {
  /** Start an anonymous session if this browser has none. */
  async ensureSession() {
    const { data } = await supabase().auth.getSession()
    if (data.session) return
    const { error } = await supabase().auth.signInAnonymously()
    if (error) throw error
  },
  myPlayerId: () => rpc<string | null>('my_player_id'),
  listPlayers: () => rpc<Player[]>('list_players'),
  claimPlayer: (playerId: string, pin: string) =>
    rpc<ClaimResult>('claim_player', { p_player_id: playerId, p_pin: pin }),
  getPublicConfig: () => rpc<PublicConfig>('get_public_config'),
  getMyAccess: () => rpc<Access>('get_my_access'),
  acknowledgeAccess: () => rpc<void>('acknowledge_access'),
  requestJoin: (name: string, pin: string) =>
    rpc<void>('request_join', { p_display_name: name, p_pin: pin }),
  cancelJoinRequest: () => rpc<void>('cancel_join_request'),
  requestPinReset: (playerId: string) =>
    rpc<{ code: string }>('request_pin_reset', { p_player_id: playerId }),
  setNewPin: (playerId: string, pin: string, code: string | null = null) =>
    rpc<NewPinResult>('set_new_pin', { p_player_id: playerId, p_pin: pin, p_code: code }),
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
  getMatchupState: (matchId: string) =>
    rpc<MatchupState | null>('get_matchup_state', { p_match_id: matchId }),
  voteMatchup: (matchId: string, optionId: string) =>
    rpc<void>('vote_matchup', { p_match_id: matchId, p_option_id: optionId }),
  nominateMatchup: (matchId: string, player1: string, player2: string) =>
    rpc<string>('nominate_matchup', {
      p_match_id: matchId,
      p_player_1: player1,
      p_player_2: player2,
    }),
  getTeamBalance: (matchId: string) =>
    rpc<TeamBalance>('get_team_balance', { p_match_id: matchId }),
  previewTrade: (matchId: string, give: string, get: string) =>
    rpc<{ before: number; after: number }>('preview_trade', {
      p_match_id: matchId,
      p_give: give,
      p_get: get,
    }),
  proposeTrade: (matchId: string, give: string, get: string) =>
    rpc<string>('propose_trade', { p_match_id: matchId, p_give: give, p_get: get }),
  respondTrade: (tradeId: string, accept: boolean) =>
    rpc<void>('respond_trade', { p_trade_id: tradeId, p_accept: accept }),
  withdrawTrade: (tradeId: string) => rpc<void>('withdraw_trade', { p_trade_id: tradeId }),
  pressStart: (matchId: string) => rpc<void>('press_start', { p_match_id: matchId }),
  markOver: (matchId: string) => rpc<void>('mark_over', { p_match_id: matchId }),
  playAgain: (matchId: string, newSides: boolean) =>
    rpc<string>('play_again', { p_match_id: matchId, p_new_sides: newSides }),
  /** The match's pending trade, if any (at most one). */
  pendingTrade: (matchId: string) =>
    rows<Trade | null>(
      supabase()
        .from('trades')
        .select('id, match_id, proposed_by, give_player, get_player, status')
        .eq('match_id', matchId)
        .eq('status', 'pending')
        .maybeSingle(),
    ),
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
