import { describe, expect, it } from 'vitest'
import type { Match, Participant, PendingRating } from './api.ts'
import { whatsNext, type UpcomingMatch } from './home.ts'

const match = (id: string, status: Match['status']): Match => ({
  id,
  proposed_by: 'p-x',
  starts_at: '2026-11-14T01:30:00Z',
  venue: 'Box',
  status,
  captain_a: null,
  captain_b: null,
  started_at: null,
  over_at: null,
})
const inIt = (matchId: string, playerId: string): Participant => ({
  match_id: matchId,
  player_id: playerId,
  team: null,
  joined_at: '',
  left_at: null,
})
const PENDING: PendingRating = {
  match_id: 'old',
  remaining: 3,
  games: 1,
  gate: 'soft',
  day_games: 1,
  game_number: 1,
}
const ME = 'p-me'
const TEAMS: UpcomingMatch = { match: match('m1', 'teams_set'), participants: [inIt('m1', ME)] }
const OPEN: UpcomingMatch = { match: match('m2', 'proposed'), participants: [] }

describe('whatsNext', () => {
  it('UX-09 rate, then your match, then the next match, then Season 0, then propose', () => {
    const all = { meId: ME, pending: PENDING, matches: [OPEN], season0Open: true }
    expect(whatsNext(all).kind).toBe('rate')
    expect(whatsNext({ ...all, pending: null })).toEqual({ kind: 'next', item: OPEN })
    expect(whatsNext({ ...all, pending: null, matches: [] }).kind).toBe('season0')
    expect(whatsNext({ ...all, pending: null, matches: [], season0Open: false }).kind).toBe(
      'propose',
    )
  })

  it('UX-09 while you’re in a match whose teams are out, rating waits', () => {
    expect(
      whatsNext({ meId: ME, pending: PENDING, matches: [OPEN, TEAMS], season0Open: false }),
    ).toEqual({ kind: 'mine', item: TEAMS })
  })

  it('UX-09 someone else’s teams_set match is just the next match', () => {
    const other = { ...TEAMS, participants: [inIt('m1', 'p-other')] }
    expect(whatsNext({ meId: ME, pending: null, matches: [other], season0Open: false })).toEqual({
      kind: 'next',
      item: other,
    })
  })
})
