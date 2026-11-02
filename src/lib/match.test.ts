import { describe, expect, it } from 'vitest'
import { quorumText } from './match.ts'

describe('quorumText', () => {
  it('MR-10 counts down to the quorum, then says the vote is open', () => {
    expect(quorumText('proposed', 8, 10)).toBe('2 more to lock it in')
    expect(quorumText('proposed', 9, 10)).toBe('1 more to lock it in')
    expect(quorumText('matchup_vote', 10, 10)).toBe('Match scheduled · captain vote open')
  })

  it('MR-08 dropping below 10 after scheduling says how many are needed', () => {
    expect(quorumText('matchup_vote', 9, 10)).toBe('1 more needed')
    expect(quorumText('teams_set', 8, 10)).toBe('2 more needed')
    expect(quorumText('teams_set', 12, 10)).toBe('Teams are set')
  })
})
