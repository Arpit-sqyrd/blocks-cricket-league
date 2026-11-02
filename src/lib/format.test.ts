import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime, formatScore, untilText } from './format.ts'

describe('formatDateTime', () => {
  it('uses the "Sat, 7 Nov · 7:00 AM" format in the given time zone', () => {
    expect(formatDateTime('2026-11-07T01:30:00Z', 'Asia/Kolkata')).toBe('Sat, 7 Nov · 7:00 AM')
    expect(formatDateTime('2026-11-13T19:00:00+05:30', 'Asia/Kolkata')).toBe(
      'Fri, 13 Nov · 7:00 PM',
    )
  })
})

describe('other formats', () => {
  it('formatDate drops the time', () => {
    expect(formatDate('2026-10-31T02:00:00Z', 'Asia/Kolkata')).toBe('Sat, 31 Oct')
  })
  it('formatScore shows one decimal, or — when unrated', () => {
    expect(formatScore(7.25)).toBe('7.3')
    expect(formatScore(8)).toBe('8.0')
    expect(formatScore(null)).toBe('—')
  })
  it('untilText counts down in days, then hours', () => {
    const now = new Date('2026-11-10T12:00:00Z')
    expect(untilText(new Date('2026-11-13T13:30:00Z'), now)).toBe('in 3 days')
    expect(untilText(new Date('2026-11-10T17:30:00Z'), now)).toBe('in 5 hours')
    expect(untilText(new Date('2026-11-10T12:30:00Z'), now)).toBe('in a few minutes')
  })
})
