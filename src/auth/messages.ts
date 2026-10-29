import type { ClaimResult } from '../lib/api.ts'

// Copy from docs/PLAN.md → Screens → Sign in.
export const LOCKED_MESSAGE = 'Too many tries. Try again in an hour.'

/** The message for a failed claim, or null when it succeeded. */
export function claimErrorMessage(result: ClaimResult): string | null {
  if (result.ok) return null
  if (result.error === 'PIN_LOCKED' || result.tries_left === 0) return LOCKED_MESSAGE
  if (result.tries_left == null) return 'Enter 4 digits.'
  const tries = result.tries_left === 1 ? '1 try' : `${result.tries_left} tries`
  return `That PIN doesn't match. ${tries} left.`
}
