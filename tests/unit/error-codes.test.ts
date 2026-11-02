import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NetworkError, RpcError } from '../../src/lib/api.ts'
import { errorMessage, GENERIC_ERROR, OFFLINE_ERROR } from '../../src/lib/errors.ts'

// Task 21: every stable code listed in docs/PLAN.md → "Logging / errors" has its own wording.
// BAD_PIN and PIN_LOCKED are returned by claim_player rather than raised; src/auth/messages.ts
// words those.
describe('error codes', () => {
  it('maps every code the plan lists', () => {
    const plan = fs.readFileSync('docs/PLAN.md', 'utf8')
    const list = plan.match(/raise exceptions with stable codes \(([^)]*)\)/)
    expect(list).not.toBeNull()
    const codes = [...list![1].matchAll(/`([A-Z_]+)`/g)].map((m) => m[1])
    expect(codes.length).toBeGreaterThan(10)
    const unmapped = codes
      .filter((c) => c !== 'BAD_PIN' && c !== 'PIN_LOCKED')
      .filter((c) => errorMessage(new RpcError(c)) === GENERIC_ERROR)
    expect(unmapped).toEqual([])
  })

  it('a lost connection says so', () => {
    expect(errorMessage(new NetworkError('TypeError: Failed to fetch'))).toBe(OFFLINE_ERROR)
  })

  it('anything unexpected gets the generic line', () => {
    expect(errorMessage(new Error('boom'))).toBe('Something went wrong. Try again.')
    expect(errorMessage(new RpcError('SOMETHING_NEW'))).toBe(GENERIC_ERROR)
  })
})
