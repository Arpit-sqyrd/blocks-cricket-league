import { RpcError } from './api.ts'

// User copy for the stable error codes in docs/PLAN.md → "Logging / errors". Anything else
// (network failures, unexpected database errors) gets the generic line.

const MESSAGES: Record<string, string> = {
  MATCH_NOT_JOINABLE: 'Joining has closed for this match.',
  NOT_PROPOSER: 'Only the player who proposed this match can cancel it.',
  INVALID_TRANSITION: 'Someone just changed this match. Check it and try again.',
  RATING_WINDOW_CLOSED: 'Rating has closed for this match.',
  SELF_RATING: 'You can’t rate yourself.',
  NOT_SIGNED_IN: 'You’ve been signed out. Sign in again to carry on.',
  NOT_ON_ROSTER: 'You’re not on the player list. Ask an admin to add you.',
  RATING_PENDING: 'Rate your last match first.',
  NOT_ENOUGH_PLAYERS: 'Not enough players in yet. Wait for more to join.',
  START_IN_PAST: 'That time has passed. Pick a later one.',
  NOT_A_PARTICIPANT: 'Only players in this match can do that.',
  NOT_MATCH_DAY: 'That can only be done on the day of the match.',
  UNDO_EXPIRED: 'It’s been more than 5 minutes, so the start can’t be undone.',
  FIELDING_REQUIRED: 'Rate their fielding, or tap “Didn’t see enough”.',
  NOT_ADMIN: 'Only an admin can do that.',
  NAME_INVALID: 'Use 2–20 letters. Spaces, dots, apostrophes and hyphens are fine.',
  NAME_TAKEN: 'That name is taken. Add an initial to tell you apart.',
  REQUEST_PENDING: 'There’s already a request waiting for an admin.',
  REQUEST_NOT_FOUND: 'Another admin has already answered that request.',
  LAST_ADMIN: 'The league needs at least one admin.',
  PLAYER_IN_MATCH: 'They’re in a match that isn’t over. Try again after it ends.',
  RESET_NOT_APPROVED: 'This PIN reset isn’t approved or has expired. Ask again from Forgot PIN.',
  BAD_CODE: 'That code doesn’t match. Check the code from when you asked.',
  RATINGS_OFF: 'Ratings aren’t switched on yet.',
  PICKS_LEFT: 'Pick everyone first, then start.',
  NOT_SCORER: 'Someone else is scoring now. Tap “Take over scoring” to score.',
  BOWLER_NEEDED: 'New over. Pick who bowls next.',
  SAME_BOWLER: 'They bowled the last over. Pick someone else.',
  INNINGS_OVER: 'This innings has finished.',
  BAD_BALL: 'That ball isn’t allowed. Check what happened and try again.',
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
