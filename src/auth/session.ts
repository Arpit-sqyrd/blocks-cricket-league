import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Access, type ClaimResult, type PublicConfig, type Kind } from '../lib/api.ts'

export type Me = {
  id: string
  name: string
  isAdmin: boolean
  config: PublicConfig
  /** Task 48: player or spectator, and matches finished (first-visit tips show while < 2). */
  kind?: Kind
  played?: number
}

/** Task 48: the 7 first-visit tips show until you've finished 2 matches (Jerry, 2026-11-20). */
export const showTips = (me: Me | null | undefined) => (me?.played ?? 0) < 2

/**
 * What this browser is: a player, a newcomer waiting for approval, someone told "not approved",
 * or nobody yet, plus any PIN reset it asked for (docs/PLAN.md → get_my_access). Refetched when
 * the app regains focus so a waiting screen notices the admin's answer.
 */
/** A browser that has never signed in, signed up or asked for a reset: nobody yet. */
const NOBODY: Access = { state: 'none', display_name: null, is_admin: false, reset: null }

export const accessQuery = queryOptions({
  queryKey: ['access'],
  // No session yet means nobody: the Sign in screen shows at once, and the anonymous session is
  // only made when someone actually signs in or up (api.ensureSession).
  queryFn: async (): Promise<Access> => ((await api.hasSession()) ? api.getMyAccess() : NOBODY),
  refetchOnWindowFocus: true,
})

/** Who this browser is signed in as, or null when the session isn't a player. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    if (!(await api.hasSession())) return null
    const access = await api.getMyAccess()
    if (access.state !== 'player') return null
    const [id, config] = await Promise.all([api.myPlayerId(), api.getPublicConfig()])
    if (!id) return null
    return {
      id,
      name: access.display_name ?? '',
      isAdmin: access.is_admin,
      config,
      kind: access.kind ?? 'player',
      played: access.played ?? 0,
    }
  },
  staleTime: Infinity,
})

/** Join and PIN reset requests waiting for an admin (Admin screen and the Home card). */
export const adminRequestsQuery = queryOptions({
  queryKey: ['admin', 'requests'],
  queryFn: api.adminListRequests,
  refetchOnWindowFocus: true,
})

export const playersQuery = queryOptions({
  queryKey: ['players'],
  // Signed-in players only (list_players refuses anyone else), so a session already exists.
  queryFn: () => api.listPlayers(),
})

export function useMe() {
  return useQuery(meQuery)
}

/**
 * Phase 6g: whether ratings, Rankings and the rating Profile are switched on. Off in production for
 * now; a config without the flag (older tests, the preview) counts as on, as before the switch.
 */
export const ratingsOn = (me: Me | null | undefined) => me?.config.ratings_enabled !== false

export function useRatingsOn() {
  return ratingsOn(useMe().data)
}

/**
 * Identity changes. Each one drops every cached query, because cached data belongs to the
 * previous player; the guard in AppLayout then routes to Home or Sign in.
 */
export function useIdentity() {
  const queryClient = useQueryClient()
  const reset = () => queryClient.resetQueries()

  return {
    async signIn(name: string, pin: string): Promise<ClaimResult> {
      const result = await api.signIn(name, pin)
      if (result.ok) await reset()
      return result
    },
    async signOut() {
      await api.signOut()
      await reset()
    },
    /** After a join request, a reset, or an acknowledgement: re-read what this browser is. */
    refresh: reset,
  }
}
