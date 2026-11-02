import type { MatchStatus, Participant } from './api.ts'

// Shared by the Match request screen and Home's match cards.

export const playersIn = (participants: Participant[]) => participants.filter((p) => !p.left_at)
export const playersOut = (participants: Participant[]) => participants.filter((p) => p.left_at)

/** The line under the quorum counter (docs/TEST_CASES.md MR-08, MR-10). */
export function quorumText(status: MatchStatus, inCount: number, minPlayers: number): string {
  const need = Math.max(0, minPlayers - inCount)
  switch (status) {
    case 'proposed':
      return `${need} more to lock it in`
    case 'matchup_vote':
      return need ? `${need} more needed` : 'Match scheduled · captain vote open'
    case 'teams_set':
      return need ? `${need} more needed` : 'Teams are set'
    case 'live':
      return 'Match in progress'
    case 'over':
    case 'closed':
      return 'Match over'
    case 'cancelled':
      return 'Cancelled'
  }
}

/** Joining and leaving stay open until both captains press start. */
export const isOpen = (status: MatchStatus) =>
  status === 'proposed' || status === 'matchup_vote' || status === 'teams_set'
