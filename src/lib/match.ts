import type { MatchStatus, Participant } from './api.ts'

// Shared by the Match screen and Home's match cards (docs/PLAN.md → "High-level flow").

export const playersIn = (participants: Participant[]) => participants.filter((p) => !p.left_at)
export const playersOut = (participants: Participant[]) => participants.filter((p) => p.left_at)

/** The status line under a match (docs/TEST_CASES.md MR-08, MR-10). */
export function statusLine(status: MatchStatus, inCount: number, minPlayers: number): string {
  const need = Math.max(0, minPlayers - inCount)
  switch (status) {
    case 'proposed':
    case 'matchup_vote': // no longer entered; old rows read as proposed
      return need ? `${need} more to make teams` : 'Ready to make teams'
    case 'teams_set':
      return need ? `${need} more to start` : 'Teams are out'
    case 'live':
      return 'Match on'
    case 'over':
    case 'closed':
      return 'Match over'
    case 'cancelled':
      return 'Cancelled'
  }
}

/** Joining and leaving stay open until the match starts. */
export const isOpen = (status: MatchStatus) =>
  status === 'proposed' || status === 'matchup_vote' || status === 'teams_set'

/** How long Undo start stays available after the start (start_match → undo_start). */
export const UNDO_WINDOW_MS = 5 * 60 * 1000

/** Milliseconds left to undo a start, 0 once the window has closed. */
export function undoLeft(startedAt: string | null, now: number): number {
  if (!startedAt) return 0
  return Math.max(0, new Date(startedAt).getTime() + UNDO_WINDOW_MS - now)
}

/** "4:05" */
export function clock(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Ratings off (Phase 6g): whose pick it is while captains pick teams. Mirrors the database rule
 * (private.pick_turn): the smaller side picks; when the sides are level, the toss winner.
 */
export function pickTurn(participants: Participant[], firstPick: 'A' | 'B' | null | undefined) {
  const inList = playersIn(participants)
  const a = inList.filter((p) => p.team === 'A').length
  const b = inList.filter((p) => p.team === 'B').length
  return a < b ? 'A' : b < a ? 'B' : (firstPick ?? 'A')
}
