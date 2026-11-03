// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type Match, type Participant } from '../lib/api.ts'
import MatchRequest from './MatchRequest.tsx'

vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: {
    getMatch: vi.fn(),
    joinMatch: vi.fn(),
    leaveMatch: vi.fn(),
    cancelMatch: vi.fn(),
    proposeMatch: vi.fn(),
    getPendingRating: vi.fn(),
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

const MATCH: Match = {
  id: 'm1',
  proposed_by: id('Karan'),
  starts_at: '2026-11-14T01:30:00Z',
  venue: 'Ground 2',
  status: 'proposed',
  captain_a: null,
  captain_b: null,
  a_start_at: null,
  b_start_at: null,
  over_at: null,
}
const joined = (names: string[], left: string[] = []): Participant[] => [
  ...names.map((n) => ({
    match_id: 'm1',
    player_id: id(n),
    team: null,
    joined_at: '',
    left_at: null,
  })),
  ...left.map((n) => ({
    match_id: 'm1',
    player_id: id(n),
    team: null,
    joined_at: '',
    left_at: 'x',
  })),
]

function renderAt(path: string, me: Me = ME) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me)
  queryClient.setQueryData(
    playersQuery.queryKey,
    NAMES.map((n) => ({ id: id(n), display_name: n })),
  )
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/matches/new" element={<MatchRequest />} />
          <Route path="/matches/:matchId" element={<MatchRequest />} />
          <Route path="/" element={<p>Home</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getMatch).mockResolvedValue({
    match: MATCH,
    participants: joined(
      ['Karan', 'Aman', 'Priya', 'Rohan', 'Neha', 'Isha', 'Vikram', 'Meera'],
      ['Kabir'],
    ),
  })
  vi.mocked(api.joinMatch).mockResolvedValue(undefined)
  vi.mocked(api.leaveMatch).mockResolvedValue(undefined)
  vi.mocked(api.cancelMatch).mockResolvedValue(undefined)
  vi.mocked(api.getPendingRating).mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Match request screen', () => {
  it('shows the request, the counter and who has answered', async () => {
    renderAt('/matches/m1')
    expect(await screen.findByText('MATCH REQUEST · PROPOSED BY KARAN')).toBeTruthy()
    expect(screen.getByText('2 more to lock it in')).toBeTruthy()
    expect(screen.getByText('1 can’t make it · 3 haven’t answered')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(8)
  })

  it('MR-03 I’m in joins and Can’t make it leaves', async () => {
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    expect(api.joinMatch).toHaveBeenCalledWith('m1')
    await user.click(screen.getByRole('button', { name: 'Can’t make it' }))
    expect(api.leaveMatch).toHaveBeenCalledWith('m1')
  })

  it('MR-10 at 10 the match is scheduled and links to the captain vote', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...MATCH, status: 'matchup_vote' },
      participants: joined(NAMES.slice(0, 10)),
    })
    renderAt('/matches/m1')
    expect(await screen.findByText('Match scheduled · captain vote open')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Vote for captains ›' }).getAttribute('href')).toBe(
      '/matches/m1/captains',
    )
    expect(screen.getByRole('button', { name: 'I’m in' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('MR-07 once live there is nothing to answer', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...MATCH, status: 'live' },
      participants: joined(NAMES),
    })
    renderAt('/matches/m1')
    expect(await screen.findByText('Match in progress')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'I’m in' })).toBeNull()
  })

  it('MR-09 the proposer can cancel after confirming', async () => {
    const user = renderAt('/matches/m1', { ...ME, id: id('Karan'), name: 'Karan' })
    await user.click(await screen.findByRole('button', { name: 'Cancel match' }))
    expect(api.cancelMatch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
    expect(api.cancelMatch).toHaveBeenCalledWith('m1')
  })

  it('MR-09 nobody else sees Cancel', async () => {
    renderAt('/matches/m1')
    await screen.findByText('2 more to lock it in')
    expect(screen.queryByRole('button', { name: 'Cancel match' })).toBeNull()
  })

  it('shows the server’s reason when joining fails', async () => {
    const { RpcError } = await import('../lib/api.ts')
    vi.mocked(api.joinMatch).mockRejectedValue(new RpcError('MATCH_NOT_JOINABLE'))
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This match is no longer open for joining.',
    )
  })
})

describe('Propose form', () => {
  it('MR-02 refuses a time in the past without calling the server', async () => {
    const user = renderAt('/matches/new')
    await user.clear(screen.getByLabelText('Date'))
    await user.type(screen.getByLabelText('Date'), '2020-01-01')
    await user.type(screen.getByLabelText('Venue'), 'Ground 2')
    await user.click(screen.getByRole('button', { name: 'Propose match' }))
    expect(screen.getByRole('alert').textContent).toBe('Pick a time in the future.')
    expect(api.proposeMatch).not.toHaveBeenCalled()
  })

  it('MR-01 proposes and opens the new request', async () => {
    vi.mocked(api.proposeMatch).mockResolvedValue('m9')
    vi.mocked(api.getMatch).mockResolvedValue({ match: { ...MATCH, id: 'm9' }, participants: [] })
    const user = renderAt('/matches/new')
    await user.type(screen.getByLabelText('Venue'), '  Ground 2 ')
    await user.click(screen.getByRole('button', { name: 'Propose match' }))
    expect(api.proposeMatch).toHaveBeenCalledWith(expect.any(String), 'Ground 2')
    expect(new Date(vi.mocked(api.proposeMatch).mock.calls[0][0]).getTime()).toBeGreaterThan(
      Date.now(),
    )
    expect(await screen.findByText('Nobody yet. Be the first.')).toBeTruthy()
  })
})
