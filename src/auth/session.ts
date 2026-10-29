import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, TEST_MODE_PIN, type ClaimResult, type PublicConfig } from '../lib/api.ts'

export type Me = { id: string; name: string; config: PublicConfig }

/** Who this browser is signed in as, or null when the session hasn't claimed a player. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    await api.ensureSession()
    const id = await api.myPlayerId()
    if (!id) return null
    const [players, config] = await Promise.all([api.listPlayers(), api.getPublicConfig()])
    return { id, name: players.find((p) => p.id === id)?.display_name ?? '', config }
  },
  staleTime: Infinity,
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
  }
}
