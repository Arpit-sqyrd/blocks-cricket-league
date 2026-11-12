// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type Profile as ProfileData, type ProfileMatch } from '../lib/api.ts'
import Profile from './Profile.tsx'

vi.mock('../lib/api.ts', () => ({ api: { getProfile: vi.fn() } }))

const ME: Me = {
  id: 'p-Sachin',
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: '2026-09-01T00:00:00Z', min_players: 10 },
}

const match = (
  day: number,
  scores: [number | null, number | null, number | null],
): ProfileMatch => ({
  match_id: `m${day}`,
  played_at: `2026-10-${String(day).padStart(2, '0')}T02:00:00Z`,
  team: day % 2 ? 'A' : 'B',
  captain: day % 2 ? 'Aman' : 'Priya',
  score: {
    runs: 60 + day,
    wickets: 3,
    balls: 36,
    opp_runs: 64,
    opp_wickets: 5,
    opp_balls: 36,
    result: 60 + day > 64 ? 'won' : 60 + day < 64 ? 'lost' : 'tie',
  },
  raters: 9,
  bat: scores[0],
  bowl: scores[1],
  field: scores[2],
})

const TREND = [
  match(3, [6.8, 6.2, 7.0]),
  match(10, [7.2, null, 7.4]),
  match(17, [7.0, 7.1, 7.2]),
  match(24, [7.9, 6.8, 7.8]),
  match(31, [8.2, 7.0, 7.9]),
]

const PROFILE: ProfileData = {
  stale: false,
  player_id: 'p-Aman',
  display_name: 'Aman',
  revealed: true,
  ratings: {
    bat: 7.8,
    bowl: 6.9,
    field: 7.5,
    overall: 7.4,
    rank: 4,
    movement: 1,
    rated_matches: 5,
    provisional: false,
    delta: { bat: 0.3, bowl: 0, field: -0.2 },
  },
  trend: TREND,
  history: [...TREND].reverse(),
}

function renderProfile(path = '/players/p-Aman') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, ME)
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/me" element={<Profile />} />
          <Route path="/players/:playerId" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getProfile).mockResolvedValue(PROFILE)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Profile screen', () => {
  it('LB-02 the player card shows rank, overall and each skill with its change', async () => {
    renderProfile()
    expect(await screen.findByRole('heading', { level: 1, name: 'Aman' })).toBeTruthy()
    expect(screen.getByText('#4')).toBeTruthy()
    expect(screen.getByText('7.4')).toBeTruthy() // the card's big overall
    expect(screen.getByText('▲ 0.3')).toBeTruthy()
    expect(screen.getByText('▼ 0.2')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'How ratings work' })).toBeTruthy()
    expect(api.getProfile).toHaveBeenCalledWith('p-Aman')
  })

  it('LB-04 the trend plots one point per shown score and the toggle switches skill', async () => {
    const user = renderProfile()
    const chart = await screen.findByRole('img', { name: /^Batting over the last 5 matches/ })
    expect(chart.getAttribute('data-points')).toBe('5')
    expect(chart.getAttribute('aria-label')).toBe(
      'Batting over the last 5 matches, from 6.8 to 8.2',
    )

    await user.click(screen.getByRole('button', { name: 'Bowl' }))
    const bowling = screen.getByRole('img', { name: /^Bowling/ })
    expect(bowling.getAttribute('data-points')).toBe('4') // one hidden score is a gap
  })

  it('SCORE-20 match history shows the result and the score, not ratings', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({
      ...PROFILE,
      history: [
        { ...TREND[0], score: { ...TREND[0].score!, runs: 72, wickets: 4, result: 'won' } },
        { ...TREND[1], score: null },
      ],
    })
    renderProfile()
    const history = within(
      (await screen.findByRole('heading', { name: 'Match history' })).parentElement!,
    )
    expect(history.getByText('Won')).toBeTruthy()
    expect(history.getByText('72/4 v 64/5')).toBeTruthy()
    expect(history.getByText('No score kept')).toBeTruthy()
    // The per-match ratings stay in the Form chart only.
    expect(history.queryByText(/\d\.\d · \d\.\d/)).toBeNull()
  })

  it('LB-05 a player with no matches gets an empty history, not an error', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...PROFILE, trend: [], history: [] })
    renderProfile()
    expect(await screen.findByText('No matches yet.')).toBeTruthy()
    expect(screen.getByText('Not enough rated matches to draw a trend yet.')).toBeTruthy()
  })

  it('/me loads your own profile', async () => {
    renderProfile('/me')
    await screen.findByText('#4')
    expect(api.getProfile).toHaveBeenCalledWith('p-Sachin')
  })

  it('an unknown player says so', async () => {
    vi.mocked(api.getProfile).mockResolvedValue(null)
    renderProfile('/players/nobody')
    expect(await screen.findByText('Player not found.')).toBeTruthy()
  })
})
