import { describe, expect, it } from 'vitest'
import { evenness } from './evenness.ts'

describe('evenness', () => {
  it('BAL-08 turns the gap into % even, never below 0', () => {
    expect(evenness(0.38)).toBe(94)
    expect(evenness(0)).toBe(100)
    expect(evenness(7)).toBe(0)
  })
})
