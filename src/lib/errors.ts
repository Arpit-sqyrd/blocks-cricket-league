import { RpcError } from './api.ts'

// User copy for the stable error codes in docs/PLAN.md → "Logging / errors". Anything else
// (network failures, unexpected database errors) gets the generic line.

const MESSAGES: Record<string, string> = {
  MATCH_NOT_JOINABLE: 'This match is no longer open for joining.',
  NOT_CAPTAIN: 'Only a captain can do that.',
  NOT_PROPOSER: 'Only the player who proposed this match can cancel it.',
  INVALID_TRANSITION: "That can't be done at this stage of the match.",
  RATING_WINDOW_CLOSED: 'Rating is closed for this match.',
  SELF_RATING: "You can't rate yourself.",
  NOT_SIGNED_IN: 'Sign in again to carry on.',
  NOT_ON_ROSTER: "You're not on the player list.",
  RATING_PENDING: 'Rate your last match first.',
  NOT_ENOUGH_PLAYERS: 'Not enough players yet.',
  START_IN_PAST: 'Pick a time in the future.',
  NOT_A_PARTICIPANT: 'Only players in this match can do that.',
  OWN_PAIR: 'You can’t vote for a pair you’re in.',
  MATCHUP_FULL: 'There are already 6 matchups to choose from.',
  MATCHUP_EXISTS: 'That matchup is already on the list.',
  BAD_TRADE: 'Pick one of your players and one of theirs. Captains stay put.',
  TRADE_PENDING: 'There’s already a trade waiting for an answer.',
  FIELDING_REQUIRED: 'Score their fielding, or tap “Didn’t see enough”.',
}

export const GENERIC_ERROR = 'Something went wrong. Try again.'

export const OFFLINE_ERROR = 'No connection. Check your signal and try again.'

/** Network failures are NetworkError (src/lib/api.ts); matched by name so test doubles work. */
export const isNetworkError = (error: unknown) =>
  error instanceof Error && error.name === 'NetworkError'

export function errorMessage(error: unknown): string {
  if (error instanceof RpcError && error.code in MESSAGES) return MESSAGES[error.code]
  if (isNetworkError(error)) return OFFLINE_ERROR
  return GENERIC_ERROR
}
