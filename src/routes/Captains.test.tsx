// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type MatchupOption, type MatchupState } from '../lib/api.ts'
import Captains from './Captains.tsx'

vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: {
    getMatchupState: vi.fn(),
    getMatch: vi.fn(),
    voteMatchup: vi.fn(),
    nominateMatchup: vi.fn(),
    listPlayers: vi.fn(),
    ensureSession: vi.fn(),
  },
}))

const NAMES = [
  'Aman',
  'Priya',
  'Isha',
  'Sachin',
  'Neha',
  'Karan',
  'Rohan',
  'Meera',
  'Vikram',
  'Arjun',
  'Dev',
  'Kabir',
]
const id = (n: string) => `p-${n}`
const ME: Me = {
  id: id('Sachin'),
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 10, test_mode: true },
}

const option = (
  o: string,
  a: string,
  b: string,
  extra: Partial<MatchupOption> = {},
): MatchupOption => ({
  id: o,
  player_1: id(a),
  player_2: id(b),
  source: 'suggested',
  overall_1: 7.4,
  overall_2: 7.5,
  last_faced_at: null,
  recent_captaincies: 0,
  votes: null,
  ...extra,
})
const STATE: MatchupState = {
  status: 'matchup_vote',
  vote_closes_at: '2026-11-14T00:30:00Z',
  captain_a: null,
  captain_b: null,
  my_vote: null,
  pending: false,
  participants: 11,
  voted: 3,
  options: [
    option('o1', 'Sachin', 'Isha'),
    option('o2', 'Aman', 'Priya', { last_faced_at: '2026-10-10T02:00:00Z', recent_captaincies: 2 }),
    option('o3', 'Neha', 'Karan', { recent_captaincies: 1 }),
  ],
}

function renderCaptains() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, ME)
  queryClient.setQueryData(
    playersQuery.queryKey,
    NAMES.map((n) => ({ id: id(n), display_name: n })),
  )
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/matches/m1/captains']}>
        <Routes>
          <Route path="/matches/:matchId/captains" element={<Captains />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getMatchupState).mockResolvedValue(STATE)
  vi.mocked(api.getMatch).mockResolvedValue({
    match: {
      id: 'm1',
      proposed_by: id('Karan'),
      starts_at: '2026-11-14T01:30:00Z',
      venue: 'G',
      status: 'matchup_vote',
      captain_a: null,
      captain_b: null,
      a_start_at: null,
      b_start_at: null,
      over_at: null,
    },
    participants: NAMES.slice(0, 11).map((n) => ({
      match_id: 'm1',
      player_id: id(n),
      team: null,
      joined_at: '',
      left_at: null,
    })),
  })
  vi.mocked(api.voteMatchup).mockResolvedValue(undefined)
  vi.mocked(api.nominateMatchup).mockResolvedValue('o4')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Captains screen', () => {
  it('CAP-07 your own pair is disabled and labelled', async () => {
    renderCaptains()
    const own = await screen.findByRole('button', { name: /Sachin vs Isha/ })
    expect((own as HTMLButtonElement).disabled).toBe(true)
    expect(own.textContent).toContain('You’re in this pair')
  })

  it('shows freshness tags and the vote progress', async () => {
    renderCaptains()
    expect(await screen.findByText('Rematch of Sat, 10 Oct')).toBeTruthy()
    expect(screen.getByText('First time facing off')).toBeTruthy()
    expect(screen.getByText(/^3 of 11 voted · closes at 60%/)).toBeTruthy()
  })

  it('CAP-08 counts are hidden until you vote; casting sends your pick', async () => {
    const user = renderCaptains()
    await screen.findByRole('button', { name: /Aman vs Priya/ })
    expect(screen.queryByText(/^\d+ votes?$/)).toBeNull()
    const cast = screen.getByRole('button', { name: 'Cast vote' }) as HTMLButtonElement
    expect(cast.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: /Neha vs Karan/ }))
    await user.click(cast)
    expect(api.voteMatchup).toHaveBeenCalledWith('m1', 'o3')
  })

  it('CAP-08 after voting the counts show', async () => {
    vi.mocked(api.getMatchupState).mockResolvedValue({
      ...STATE,
      my_vote: 'o3',
      options: STATE.options.map((o, i) => ({ ...o, votes: [2, 1, 1][i] })),
    })
    renderCaptains()
    expect(await screen.findByText('Vote cast · teams split when voting closes')).toBeTruthy()
    expect(screen.getByText('2 votes')).toBeTruthy()
  })

  it('CAP-07b a pending player is sent to rate and cannot vote', async () => {
    vi.mocked(api.getMatchupState).mockResolvedValue({ ...STATE, pending: true })
    renderCaptains()
    expect(await screen.findByRole('link', { name: 'Rate your last match to vote ›' })).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: /Neha vs Karan/ }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(screen.queryByRole('button', { name: 'Cast vote' })).toBeNull()
  })

  it('CAP-04 nominating sends the two picked players', async () => {
    const user = renderCaptains()
    await user.click(await screen.findByRole('button', { name: '+ Nominate a different matchup' }))
    await user.selectOptions(screen.getByLabelText('Captain 1'), id('Rohan'))
    await user.selectOptions(screen.getByLabelText('Captain 2'), id('Dev'))
    await user.click(screen.getByRole('button', { name: 'Add matchup' }))
    expect(api.nominateMatchup).toHaveBeenCalledWith('m1', id('Rohan'), id('Dev'))
  })

  it('once closed it shows the captains and links to Teams', async () => {
    vi.mocked(api.getMatchupState).mockResolvedValue({
      ...STATE,
      status: 'teams_set',
      captain_a: id('Neha'),
      captain_b: id('Karan'),
    })
    renderCaptains()
    expect(await screen.findByRole('heading', { name: 'Neha vs Karan' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See the teams ›' })).toBeTruthy()
  })
})
