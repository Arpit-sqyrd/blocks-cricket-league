import type { Match, Participant, PendingRating } from './api.ts'
import { formatDateTime } from './format.ts'
import { playersIn } from './match.ts'

/** "Fri, 20 Nov · 3:55 PM" with the time kept on one line (smoke test 2026-11-20, 320 px). */
export function whenText(startsAt: string, timeZone?: string): string {
  return formatDateTime(startsAt, timeZone).replace(/\s(AM|PM)$/, '\u00a0$1')
}

/** How long after its start time a match that never started reads as late, not upcoming. */
export const LATE_MS = 30 * 60 * 1000

/** A proposed or teams_set match whose start time passed a while ago (smoke test 2026-11-20). */
export function notStarted(match: Match, now = Date.now()): boolean {
  return (
    (match.status === 'proposed' || match.status === 'teams_set') &&
    new Date(match.starts_at).getTime() < now - LATE_MS
  )
}

// Home's one "What's next" card (docs/PLAN.md → Screens → Home), in priority order: rate your
// last match day, your match whose teams are out or that's on, the next match, Season 0, propose.

export type UpcomingMatch = { match: Match; participants: Participant[] }
export type Next =
  | { kind: 'rate'; pending: PendingRating }
  | { kind: 'mine'; item: UpcomingMatch }
  | { kind: 'next'; item: UpcomingMatch }
  | { kind: 'season0' }
  | { kind: 'propose' }

const isIn = (item: UpcomingMatch, meId: string) =>
  playersIn(item.participants).some((p) => p.player_id === meId)

export function whatsNext(input: {
  meId: string
  pending: PendingRating | null | undefined
  matches: UpcomingMatch[]
  season0Open: boolean
}): Next {
  const { meId, pending, matches, season0Open } = input
  const mine = matches.find(
    (m) => (m.match.status === 'teams_set' || m.match.status === 'live') && isIn(m, meId),
  )
  // While you're still in a game that hasn't finished, rating can wait until after it.
  if (pending && !mine) return { kind: 'rate', pending }
  if (mine) return { kind: 'mine', item: mine }
  const next = matches.find((m) => m.match.status === 'proposed' || m.match.status === 'teams_set')
  if (next) return { kind: 'next', item: next }
  if (season0Open) return { kind: 'season0' }
  return { kind: 'propose' }
}
