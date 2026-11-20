import { avatarUrl, type Player } from './api.ts'

/** Task 48: a player's photo URL from the players list, or null (the circle shows the initial). */
export function photoOf(players: Player[] | undefined, playerId: string | null | undefined) {
  if (!playerId) return null
  const p = players?.find((x) => x.id === playerId)
  return p ? avatarUrl(p.id, p.avatar_version) : null
}
