// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type PlayerStats as Stats } from '../lib/api.ts'
import Player from './Player.tsx'

vi.mock('../lib/api.ts', () => ({ api: { getPlayerStats: vi.fn(), getProfile: vi.fn() } }))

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
  won: 2,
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
      captain: 'Aman',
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
    expect(screen.getByText('3 matches')).toBeTruthy()
    expect(screen.getByText('2 won · 1 lost')).toBeTruthy()
    // Form: letters, newest first (ground-v3.html fix 32).
    expect(screen.getByRole('list', { name: /newest first/ })).toBeTruthy()
    // Batting, bowling and fielding sit behind three tabs over one scoreboard.
    const TAB = { Batting: 'Batting', Bowling: 'Bowling', Fielding: 'Fielding' } as const
    const tile = (section: keyof typeof TAB, label: string) => {
      fireEvent.click(screen.getByRole('button', { name: TAB[section] }))
      return within(screen.getByRole('region', { name: section })).getByText(label).nextSibling
        ?.textContent
    }
    expect(tile('Batting', 'Runs')).toBe('31')
    expect(tile('Batting', 'Strike rate')).toBe('155.0')
    expect(tile('Batting', '4s / 6s')).toBe('3 / 2')
    expect(tile('Bowling', 'Overs')).toBe('2.2')
    expect(tile('Bowling', 'Best')).toBe('2/7')
    expect(tile('Fielding', 'Catches')).toBe('2')
    expect(screen.getByText('72/4 v 64/5')).toBeTruthy()
    expect(screen.getByText('Won')).toBeTruthy()
    // An unscored match has no result (results come only from the live score).
    expect(screen.queryByText('Lost')).toBeNull()
    expect(screen.getByText('No score kept')).toBeTruthy()
    expect(api.getProfile).not.toHaveBeenCalled()
  })

  it('STAT-07 with ratings on, /players/:id is still the rating Profile', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(null)
    renderPlayer({ ...OFF, config: { ...OFF.config, ratings_enabled: true } })
    expect(await screen.findByText('Player not found.')).toBeTruthy()
    expect(api.getPlayerStats).not.toHaveBeenCalled()
  })
})
