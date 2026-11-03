import { describe, expect, it } from 'vitest'
import { tierOf } from './tier.ts'

describe('tierOf', () => {
  it('LB-02 bronze below 6, silver below 7.5, gold from 7.5, none when unrated', () => {
    expect(tierOf(5.9)).toBe('bronze')
    expect(tierOf(6)).toBe('silver')
    expect(tierOf(7.49)).toBe('silver')
    expect(tierOf(7.5)).toBe('gold')
    expect(tierOf(null)).toBeNull()
  })
})
