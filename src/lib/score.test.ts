import { describe, expect, it } from 'vitest'
import type { BatterLine, Innings, Participant, Score } from './api.ts'
import {
  allowedWickets,
  ballLabel,
  ballWords,
  howOutText,
  lastWicket,
  needText,
  nextBatters,
  overLabel,
  resultText,
  teamLabel,
} from './score.ts'

const names: Record<string, string> = { a: 'Aman', r: 'Rohan', m: 'Meera', s: 'Sachin' }
const nameOf = (id: string) => names[id] ?? id

export const innings = (over: Partial<Innings> = {}): Innings => ({
  number: 1,
  batting_team: 'A',
  overs: 6,
  runs: 0,
  wickets: 0,
  legal_balls: 0,
  extras: 0,
  ended: false,
  striker_id: null,
  non_striker_id: null,
  bowler_id: null,
  last_over_bowler_id: null,
  free_hit: false,
  batters: [],
  bowlers: [],
  this_over: [],
  recent: [],
  ...over,
})

const ball = { runs: 0, extra: null, extra_runs: 0, wicket: null } as const
const part = (id: string, team: 'A' | 'B'): Participant => ({
  match_id: 'm',
  player_id: id,
  team,
  joined_at: '',
  left_at: null,
})
const batter = (over: Partial<BatterLine>): BatterLine => ({
  player_id: 'r',
  runs: 0,
  balls: 0,
  fours: 0,
  sixes: 0,
  how_out: null,
  fielder_id: null,
  bowler_id: null,
  out: false,
  ...over,
})

describe('SCORE-15 score helpers', () => {
  it('SCORE-15 over labels', () => {
    expect(overLabel(22)).toBe('3.4')
    expect(overLabel(24)).toBe('4')
    expect(overLabel(0)).toBe('0')
  })

  it('SCORE-15 ball labels', () => {
    expect(ballLabel({ ...ball, runs: 4 })).toBe('4')
    expect(ballLabel({ ...ball, extra: 'wide', extra_runs: 1 })).toBe('Wd')
    expect(ballLabel({ ...ball, extra: 'wide', extra_runs: 2 })).toBe('Wd+1')
    expect(ballLabel({ ...ball, extra: 'no_ball', extra_runs: 1, runs: 4 })).toBe('Nb4')
    expect(ballLabel({ ...ball, extra: 'no_ball', extra_runs: 1 })).toBe('Nb')
    expect(ballLabel({ ...ball, wicket: 'caught' })).toBe('W')
    expect(ballWords({ ...ball, runs: 6, seq: 1, over: 0, ball: 1 } as never)).toBe('SIX')
  })

  it('SCORE-15 need text', () => {
    const score: Score = {
      scorer_id: 's',
      target: 73,
      result: null,
      innings: [
        innings({ ended: true, runs: 72 }),
        innings({ number: 2, runs: 51, legal_balls: 22 }),
      ],
    }
    expect(needText(score)).toBe('Need 22 from 14 balls')
    score.innings[1] = innings({ number: 2, runs: 72, legal_balls: 35 })
    expect(needText(score)).toBe('Need 1 from 1 ball')
    expect(needText({ ...score, innings: [score.innings[0]] })).toBeNull()
  })

  it('SCORE-15 result text and team labels', () => {
    const team = (t: 'A' | 'B') => teamLabel(t, { captain_a: 'a', captain_b: 'r' }, nameOf)
    expect(team('A')).toBe('Team Aman')
    expect(teamLabel('B', { captain_a: null, captain_b: null }, nameOf)).toBe('Team B')
    expect(resultText({ winner: 'A', tie: false, by_runs: 12, by_wickets: null }, team)).toBe(
      'Team Aman won by 12 runs',
    )
    expect(resultText({ winner: 'B', tie: false, by_runs: null, by_wickets: 1 }, team)).toBe(
      'Team Rohan won by 1 wicket',
    )
    expect(resultText({ winner: null, tie: true, by_runs: null, by_wickets: null }, team)).toBe(
      'Match tied',
    )
  })

  it('SCORE-15 allowed wickets: no LBW; free hit and no ball run out only; wide stumped or run out', () => {
    expect(allowedWickets(null, false)).toEqual(['bowled', 'caught', 'run_out', 'stumped'])
    expect(allowedWickets(null, true)).toEqual(['run_out'])
    expect(allowedWickets('no_ball', false)).toEqual(['run_out'])
    expect(allowedWickets('wide', false)).toEqual(['stumped', 'run_out'])
  })

  it('SCORE-15 next batters and the last wicket', () => {
    const ps = ['a', 'r', 'm', 's'].map((id) => part(id, 'A'))
    const inn = innings({ batters: [batter({ player_id: 'a' }), batter({ player_id: 'r' })] })
    expect(nextBatters(inn, ps)).toEqual(['m', 's'])
    expect(lastWicket(inn, ps)).toBe(false)
    expect(lastWicket({ ...inn, wickets: 2 }, ps)).toBe(true)
  })

  it('SCORE-15 how out', () => {
    expect(howOutText(batter({}), nameOf)).toBe('not out')
    expect(
      howOutText(batter({ out: true, how_out: 'caught', fielder_id: 'm', bowler_id: 's' }), nameOf),
    ).toBe('c Meera b Sachin')
    expect(howOutText(batter({ out: true, how_out: 'bowled', bowler_id: 's' }), nameOf)).toBe(
      'b Sachin',
    )
    expect(howOutText(batter({ out: true, how_out: 'run_out' }), nameOf)).toBe('run out')
  })
})
