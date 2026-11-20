import { RpcError } from './api.ts'

// User copy for the stable error codes in docs/PLAN.md → "Logging / errors". Anything else
// (network failures, unexpected database errors) gets the generic line.

const MESSAGES: Record<string, string> = {
  MATCH_NOT_JOINABLE: 'Joining has closed for this match.',
  NOT_PROPOSER: 'Only the proposer can cancel this match.',
  INVALID_TRANSITION: 'This match just changed. Check and try again.',
  RATING_WINDOW_CLOSED: 'Rating has closed for this match.',
  SELF_RATING: 'You can’t rate yourself.',
  NOT_SIGNED_IN: 'You’re signed out. Sign in again.',
  NOT_ON_ROSTER: 'You’re not on the player list. Ask an admin to add you.',
  RATING_PENDING: 'Rate your last match first.',
  NOT_ENOUGH_PLAYERS: 'Not enough players yet. Wait for more.',
  START_IN_PAST: 'That time has passed. Pick a later one.',
  NOT_A_PARTICIPANT: 'Join the match to do that.',
  NOT_MATCH_DAY: 'You can only do that on match day.',
  UNDO_EXPIRED: 'Too late to undo: 5 minutes have passed.',
  FIELDING_REQUIRED: 'Rate their fielding, or tap “Didn’t see enough”.',
  NOT_ADMIN: 'Only an admin can do that.',
  NAME_INVALID: 'Use 2–20 letters, spaces, dots, apostrophes or hyphens.',
  NAME_TAKEN: 'That name is taken. Add an initial to tell you apart.',
  REQUEST_PENDING: 'You already have a request waiting.',
  REQUEST_NOT_FOUND: 'Another admin already answered this.',
  LAST_ADMIN: 'The league needs at least one admin.',
  PLAYER_IN_MATCH: 'They’re in an unfinished match. Try after it ends.',
  RESET_NOT_APPROVED: 'Reset not approved or expired. Ask again from Forgot PIN.',
  BAD_CODE: 'Wrong code. Use the one you were shown.',
  RATINGS_OFF: 'Ratings aren’t switched on yet.',
  PICKS_LEFT: 'Pick everyone first, then start.',
  NOT_SCORER: 'Someone else is scoring. Tap “Take over scoring”.',
  BOWLER_NEEDED: 'New over. Pick who bowls next.',
  SAME_BOWLER: 'They bowled the last over. Pick someone else.',
  INNINGS_OVER: 'This innings has finished.',
  BAD_BALL: 'That ball isn’t allowed. Check and try again.',
  SPECTATOR: 'You’re a spectator. Switch to player under Me to play.',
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
