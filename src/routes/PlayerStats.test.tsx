// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type PlayerStats as Stats } from '../lib/api.ts'
import Player from './Player.tsx'

vi.mock('../lib/api.ts', () => ({
  api: { getPlayerStats: vi.fn(), getProfile: vi.fn(), listPlayers: vi.fn() },
  avatarUrl: (id: string, v: number | null | undefined) => (v ? `https://photos.test/${id}` : null),
}))

const OFF: Me = {
  id: 'p-Aman',
  name: 'Aman',
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 6, ratings_enabled: false },
}

const STATS: Stats = {
  player_id: 'p-Priya',
  display_name: 'Priya',
  played: 3,
  won: 1,
  lost: 1,
  tied: 0,
  batting: {
    innings: 2,
    runs: 31,
    balls: 20,
    fours: 3,
    sixes: 2,
    outs: 1,
    highest: 24,
    average: 31,
    strike_rate: 155,
  },
  bowling: { balls: 14, runs: 19, wickets: 3, economy: 8.14, best: { wickets: 2, runs: 7 } },
  fielding: { catches: 2, run_outs: 1, stumpings: 0 },
  history: [
    {
      match_id: 'm2',
      played_at: '2026-11-13T13:30:00Z',
      team: 'A',
      captain: 'Priya',
      score: {
        runs: 72,
        wickets: 4,
        balls: 36,
        opp_runs: 64,
        opp_wickets: 5,
        opp_balls: 36,
        result: 'won',
      },
    },
    {
      match_id: 'm1',
      played_at: '2026-11-12T13:30:00Z',
      team: 'B',
      captain: 'Neha',
      score: null,
    },
  ],
}

function renderPlayer(me: Me = OFF) {
  vi.mocked(api.listPlayers).mockResolvedValue([
    { id: 'p-Priya', display_name: 'Priya', kind: 'player', avatar_version: 2 },
  ])
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me)
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/players/p-Priya']}>
        <Routes>
          <Route path="/players/:playerId" element={<Player />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Player stats (ratings off)', () => {
  it('STAT-07 shows the record, batting, bowling, fielding and match history', async () => {
    vi.mocked(api.getPlayerStats).mockResolvedValue(STATS)
    renderPlayer()
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya' })).toBeTruthy()
    // The card: photo, name on the board, Player and how often they've captained.
    expect(screen.getByText('Player')).toBeTruthy()
    expect(screen.getByText('Captain ×1')).toBeTruthy()
    expect(document.querySelector('img[src="https://photos.test/p-Priya"]')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit your profile' })).toBeNull()
    // One row of key numbers; the record adds up even with an unscored match (smoke test).
    const key = (label: string) => screen.getAllByText(label)[0].nextSibling?.textContent
    expect(key('Played')).toBe('3')
    expect(key('Won')).toBe('1')
    expect(key('Win rate')).toBe('50%')
    expect(screen.getByText('3 played · 1 won · 1 lost · 1 not scored')).toBeTruthy()
    // Form: letters; the order is for screen readers only.
    expect(screen.getByRole('list', { name: /newest first/ })).toBeTruthy()
    expect(screen.queryByText(/newest first/)).toBeNull()
    // Each tab leads with its main number and the best, the rest in one row.
    const TAB = { Batting: 'Batting', Bowling: 'Bowling', Fielding: 'Fielding' } as const
    const tile = (section: keyof typeof TAB, label: string) => {
      fireEvent.click(screen.getByRole('button', { name: TAB[section] }))
      return within(screen.getByRole('region', { name: section })).getByText(label).nextSibling
        ?.textContent
    }
    expect(tile('Batting', 'Runs')).toBe('31')
    expect(tile('Batting', 'Best')).toBe('24')
    expect(tile('Batting', 'SR')).toBe('155.0')
    expect(tile('Batting', '4s / 6s')).toBe('3 / 2')
    expect(tile('Bowling', 'Wickets')).toBe('3')
    expect(tile('Bowling', 'Overs')).toBe('2.2')
    expect(tile('Bowling', 'Best')).toBe('2/7')
    expect(tile('Fielding', 'Catches')).toBe('2')
    expect(screen.queryByText(/scored live/)).toBeNull() // no footnote
    expect(screen.getByRole('heading', { name: 'Matches' })).toBeTruthy()
    expect(screen.getByText('72/4 v 64/5')).toBeTruthy()
    expect(screen.getByText('Won', { selector: 'li span' })).toBeTruthy()
    // An unscored match has no result (results come only from the live score).
    expect(screen.queryByText('Lost')).toBeNull()
    expect(screen.getByText('Not scored')).toBeTruthy()
    expect(api.getProfile).not.toHaveBeenCalled()
  })

  it('STAT-07 with ratings on, /players/:id is still the rating Profile', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(null)
    renderPlayer({ ...OFF, config: { ...OFF.config, ratings_enabled: true } })
    expect(await screen.findByText('Player not found.')).toBeTruthy()
    expect(api.getPlayerStats).not.toHaveBeenCalled()
  })
})
