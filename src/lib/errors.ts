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
}

export const GENERIC_ERROR = 'Something went wrong. Try again.'

export function errorMessage(error: unknown): string {
  if (error instanceof RpcError && error.code in MESSAGES) return MESSAGES[error.code]
  return GENERIC_ERROR
}
