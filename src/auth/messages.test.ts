import { describe, expect, it } from 'vitest'
import { claimErrorMessage, LOCKED_MESSAGE } from './messages.ts'

describe('claimErrorMessage', () => {
  it('returns nothing on success', () => {
    expect(claimErrorMessage({ ok: true, error: null, tries_left: null })).toBeNull()
  })

  it('AUTH-04 wrong PIN shows tries remaining', () => {
    expect(claimErrorMessage({ ok: false, error: 'BAD_PIN', tries_left: 4 })).toBe(
      'That PIN doesn’t match. 4 tries left.',
    )
    expect(claimErrorMessage({ ok: false, error: 'BAD_PIN', tries_left: 1 })).toBe(
      'That PIN doesn’t match. 1 try left.',
    )
  })

  it('AUTH-26 Sign in gives no tries count, so a wrong name and a wrong PIN read the same', () => {
    expect(claimErrorMessage({ ok: false, error: 'BAD_PIN', tries_left: null })).toBe(
      'That name and PIN don’t match. Try again.',
    )
  })

  it('AUTH-05 lockout, and the last wrong PIN, show the locked message', () => {
    expect(claimErrorMessage({ ok: false, error: 'PIN_LOCKED', tries_left: 0 })).toBe(
      LOCKED_MESSAGE,
    )
    expect(claimErrorMessage({ ok: false, error: 'BAD_PIN', tries_left: 0 })).toBe(LOCKED_MESSAGE)
  })
})
