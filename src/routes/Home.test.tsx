// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api } from '../lib/api.ts'
import { INTRO_SEEN_KEY } from '../lib/intro.ts'
import { markAlertsOffered, shouldOfferAlerts } from '../lib/push.ts'
import Home from './Home.tsx'

vi.mock('../lib/push.ts', () => ({
  shouldOfferAlerts: vi.fn(() => false),
  markAlertsOffered: vi.fn(),
  enablePush: vi.fn(),
}))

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
  vi.mocked(shouldOfferAlerts).mockReturnValue(false)
})

// jsdom has no modal dialogs: the alerts sheet uses these.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

const upcoming = (startsAt: string, ids: string[]) => [
  {
    match: {
      id: 'm1',
      proposed_by: 'p-Priya',
      starts_at: startsAt,
      venue: 'Box cricket, M3M Urbana',
      status: 'proposed' as const,
      captain_a: null,
      captain_b: null,
      started_at: null,
      over_at: null,
    },
    participants: ids.map((player_id) => ({
      match_id: 'm1',
      player_id,
      team: null,
      joined_at: '',
      left_at: null,
    })),
  },
]

describe('Task 48 on Home', () => {
  it('PROF-13 after approval Home opens the alerts sheet once, right away when the intro was seen', async () => {
    vi.mocked(shouldOfferAlerts).mockReturnValue(true)
    renderHome()
    expect(await screen.findByRole('dialog', { name: 'Turn on alerts?' })).toBeTruthy()
    expect(markAlertsOffered).toHaveBeenCalled()
    // Offered on this device: the next visit asks nothing.
    cleanup()
    vi.mocked(shouldOfferAlerts).mockReturnValue(false)
    renderHome()
    await screen.findByRole('link', { name: 'Propose a match' })
    expect(screen.queryByRole('dialog', { name: 'Turn on alerts?' })).toBeNull()
  })

  it('PROF-13 with the How it works intro showing, the alerts sheet waits until it closes', async () => {
    localStorage.removeItem(INTRO_SEEN_KEY)
    vi.mocked(shouldOfferAlerts).mockReturnValue(true)
    renderHome()
    const user = userEvent.setup()
    await screen.findByRole('button', { name: 'Skip' })
    expect(screen.queryByRole('dialog', { name: 'Turn on alerts?' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Skip' }))
    expect(await screen.findByRole('dialog', { name: 'Turn on alerts?' })).toBeTruthy()
  })

  it('PROF-12 a spectator’s match card says Watching, not an answer', async () => {
    vi.mocked(api.listUpcomingMatches).mockResolvedValue(
      upcoming(new Date(Date.now() + 36e5).toISOString(), ['p-Priya']),
    )
    renderHome({ ...OFF, kind: 'spectator' })
    expect(await screen.findByText('Watching')).toBeTruthy()
    expect(screen.queryByText('In or out?')).toBeNull()
  })

  it('DAY-09 a match whose start passed but never started says Not started; the time keeps together', async () => {
    vi.mocked(api.listUpcomingMatches).mockResolvedValue(
      upcoming(new Date(Date.now() - 2 * 36e5).toISOString(), ['p-Priya']),
    )
    renderHome()
    expect(await screen.findByText('Not started')).toBeTruthy()
    expect(screen.getByText('In or out?')).toBeTruthy()
    // The default matcher folds the no-break space, so look at the raw text.
    expect(
      screen.getByText(
        (_, el) => !el?.children.length && /\u00a0(AM|PM)$/.test(el?.textContent ?? ''),
      ),
    ).toBeTruthy()
  })
})

describe('Home with ratings off', () => {
  it('OFF-08 no player card, no rate or Season 0 card, and no match history on Home', async () => {
    renderHome()
    expect(await screen.findByRole('link', { name: 'Propose a match' })).toBeTruthy()
    expect(screen.queryByText('Recent results')).toBeNull()
    expect(api.getRecentResults).not.toHaveBeenCalled()
    expect(screen.queryByText(/Rate your/)).toBeNull()
    expect(screen.queryByText(/Season 0/)).toBeNull()
    expect(screen.queryByText(/player card/i)).toBeNull()
    expect(api.getPendingRating).not.toHaveBeenCalled()
    expect(api.getProfile).not.toHaveBeenCalled()
  })

  it('DAY-07 the match card opens the match, shows your answer as a word and an over of balls', async () => {
    const ids = ['p-Aman', 'p-Priya', 'p-Isha', 'p-Neha', 'p-Dev']
    vi.mocked(api.listUpcomingMatches).mockResolvedValue([
      {
        match: {
          id: 'm1',
          proposed_by: 'p-Priya',
          starts_at: new Date(Date.now() + 36e5).toISOString(),
          venue: 'Box cricket, M3M Urbana',
          status: 'proposed',
          captain_a: null,
          captain_b: null,
          started_at: null,
          over_at: null,
        },
        participants: ids.map((player_id) => ({
          match_id: 'm1',
          player_id,
          team: null,
          joined_at: '',
          left_at: null,
        })),
      },
    ])
    renderHome()
    const card = await screen.findByRole('link', { name: /Box cricket, M3M Urbana\s*· 5 in/ })
    expect(card.getAttribute('href')).toBe('/matches/m1')
    expect(screen.getByText('You’re in')).toBeTruthy()
    expect(screen.queryByText('Not started')).toBeNull()
    expect(screen.getByRole('img', { name: '5 of 6 needed' })).toBeTruthy()
    expect(screen.getByText('1 more to play')).toBeTruthy()
    // No answer buttons on Home: you answer on the match.
    expect(screen.queryByRole('button', { name: /I’m in|Can’t make it/ })).toBeNull()
  })
})
