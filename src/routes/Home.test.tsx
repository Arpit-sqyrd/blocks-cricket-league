// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api } from '../lib/api.ts'
import { INTRO_SEEN_KEY } from '../lib/intro.ts'
import Home from './Home.tsx'

vi.mock('../lib/api.ts', () => ({
  api: {
    listUpcomingMatches: vi.fn(),
    getPendingRating: vi.fn(),
    getProfile: vi.fn(),
    getRecentResults: vi.fn(),
    adminListRequests: vi.fn(),
    joinMatch: vi.fn(),
  },
}))

const OFF: Me = {
  id: 'p-Aman',
  name: 'Aman',
  isAdmin: false,
  config: { season0_reveal_at: '2030-01-01T00:00:00Z', min_players: 6, ratings_enabled: false },
}

function renderHome(me: Me = OFF) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me)
  queryClient.setQueryData(playersQuery.queryKey, [{ id: 'p-Aman', display_name: 'Aman' }])
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.setItem(INTRO_SEEN_KEY, '1')
  vi.mocked(api.listUpcomingMatches).mockResolvedValue([])
  // There is a pending rating in the data, but with ratings off nobody asks for it.
  vi.mocked(api.getPendingRating).mockResolvedValue({
    match_id: 'm0',
    remaining: 4,
    games: 1,
    gate: 'soft',
    day_games: 1,
    game_number: 1,
  })
  vi.mocked(api.getRecentResults).mockResolvedValue([
    {
      match_id: 'm9',
      starts_at: '2026-11-13T13:30:00Z',
      venue: 'Box cricket, M3M Urbana',
      captain_a: 'Aman',
      captain_b: 'Priya',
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
  ])
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Home with ratings off', () => {
  it('OFF-08 no player card, no rate or Season 0 card; Recent results shows', async () => {
    renderHome()
    expect(await screen.findByText('Recent results')).toBeTruthy()
    expect(screen.getByText('Team Aman won')).toBeTruthy()
    expect(screen.getByText('72/4 v 64/5')).toBeTruthy()
    expect(screen.getByText('Propose a match ›')).toBeTruthy()
    expect(screen.queryByText(/Rate your/)).toBeNull()
    expect(screen.queryByText(/Season 0/)).toBeNull()
    expect(screen.queryByText(/player card/i)).toBeNull()
    expect(api.getPendingRating).not.toHaveBeenCalled()
    expect(api.getProfile).not.toHaveBeenCalled()
  })
})
