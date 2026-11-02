import { describe, expect, it } from 'vitest'
import { formatDateTime } from './format.ts'

describe('formatDateTime', () => {
  it('uses the "Sat, 7 Nov · 7:00 AM" format in the given time zone', () => {
    expect(formatDateTime('2026-11-07T01:30:00Z', 'Asia/Kolkata')).toBe('Sat, 7 Nov · 7:00 AM')
    expect(formatDateTime('2026-11-13T19:00:00+05:30', 'Asia/Kolkata')).toBe(
      'Fri, 13 Nov · 7:00 PM',
    )
  })
})
