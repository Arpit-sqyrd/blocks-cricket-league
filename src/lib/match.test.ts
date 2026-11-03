import { describe, expect, it } from 'vitest'
import { clock, statusLine, undoLeft } from './match.ts'

describe('statusLine', () => {
  it('MR-10 counts down to making teams', () => {
    expect(statusLine('proposed', 4, 6)).toBe('2 more to make teams')
    expect(statusLine('proposed', 5, 6)).toBe('1 more to make teams')
    expect(statusLine('proposed', 6, 6)).toBe('Ready to make teams')
  })

  it('MR-08 dropping below 6 after teams are made says how many more to start', () => {
    expect(statusLine('teams_set', 5, 6)).toBe('1 more to start')
    expect(statusLine('teams_set', 8, 6)).toBe('Teams are out')
    expect(statusLine('live', 8, 6)).toBe('Match on')
  })
})

describe('undo window', () => {
  it('LIFE-19 counts down five minutes from the start, then stays at 0', () => {
    const start = '2026-11-14T01:30:00Z'
    const t = new Date(start).getTime()
    expect(clock(undoLeft(start, t + 55_000))).toBe('4:05')
    expect(undoLeft(start, t + 5 * 60_000 + 1)).toBe(0)
    expect(undoLeft(null, t)).toBe(0)
  })
})
