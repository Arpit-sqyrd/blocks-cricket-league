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

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args)
  if (error) throw new RpcError(error.message)
  return data as T
}

export type Player = { id: string; display_name: string; claimed: boolean }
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
  getSeason0Queue: (skill: Skill) => rpc<Season0Row[]>('get_season0_queue', { p_skill: skill }),
  getLeaderboard: (tab: LeaderboardTab) => rpc<Leaderboard>('get_leaderboard', { p_skill: tab }),
  getProfile: (playerId: string) => rpc<Profile | null>('get_profile', { p_player_id: playerId }),
  submitSeason0: (rateeId: string, skill: Skill, tier: Tier) =>
    rpc<void>('submit_season0', { p_ratee_id: rateeId, p_skill: skill, p_tier: tier }),
  /** Unmap the session on the server first, so a leftover token can't act as the player. */
  async signOut() {
    try {
      await rpc<void>('sign_out')
    } finally {
      await supabase().auth.signOut()
    }
  },
}
