import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, TEST_MODE_PIN, type ClaimResult, type PublicConfig } from '../lib/api.ts'

export type Me = { id: string; name: string; isAdmin: boolean; config: PublicConfig }

/**
 * What this browser is: a player, a newcomer waiting for approval, someone told "not approved",
 * or nobody yet, plus any PIN reset it asked for (docs/PLAN.md → get_my_access). Refetched when
 * the app regains focus so a waiting screen notices the admin's answer.
 */
export const accessQuery = queryOptions({
  queryKey: ['access'],
  queryFn: async () => {
    await api.ensureSession()
    return api.getMyAccess()
  },
  refetchOnWindowFocus: true,
})

/** Who this browser is signed in as, or null when the session isn't a player. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    await api.ensureSession()
    const access = await api.getMyAccess()
    if (access.state !== 'player') return null
    const [id, config] = await Promise.all([api.myPlayerId(), api.getPublicConfig()])
    if (!id) return null
    return { id, name: access.display_name ?? '', isAdmin: access.is_admin, config }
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
  queryFn: async () => {
    await api.ensureSession()
    return api.listPlayers()
  },
})

export function useMe() {
  return useQuery(meQuery)
}

/**
 * Identity changes. Each one drops every cached query, because cached data belongs to the
 * previous player; the guard in AppLayout then routes to Home or Sign in.
 */
export function useIdentity() {
  const queryClient = useQueryClient()
  const reset = () => queryClient.resetQueries()

  return {
    async claim(playerId: string, pin: string): Promise<ClaimResult> {
      const result = await api.claimPlayer(playerId, pin)
      if (result.ok) await reset()
      return result
    },
    async signOut() {
      await api.signOut()
      await reset()
    },
    /** Test mode only: a fresh session claimed with the fixture PIN. */
    async switchTo(playerId: string): Promise<ClaimResult> {
      await api.signOut()
      await api.ensureSession()
      const result = await api.claimPlayer(playerId, TEST_MODE_PIN)
      await reset()
      return result
    },
    /** After a join request, a reset, or an acknowledgement: re-read what this browser is. */
    refresh: reset,
  }
}
