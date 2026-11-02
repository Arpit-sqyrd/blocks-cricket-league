// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type Match, type Participant, type Trade } from '../lib/api.ts'
import Teams from './Teams.tsx'

vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: {
    listUpcomingMatches: vi.fn(),
    getMatch: vi.fn(),
    getTeamBalance: vi.fn(),
    pendingTrade: vi.fn(),
    previewTrade: vi.fn(),
    proposeTrade: vi.fn(),
    respondTrade: vi.fn(),
    withdrawTrade: vi.fn(),
    listPlayers: vi.fn(),
    ensureSession: vi.fn(),
  },
}))

const id = (n: string) => `p-${n}`
const A = ['Aman', 'Rohan', 'Isha', 'Dev', 'Meera']
const B = ['Priya', 'Karan', 'Neha', 'Vikram', 'Arjun']
const MATCH: Match = {
  id: 'm1',
  proposed_by: id('Aman'),
  starts_at: '2026-11-07T01:30:00Z',
  venue: 'G',
  status: 'teams_set',
  captain_a: id('Aman'),
  captain_b: id('Priya'),
}
const participants: Participant[] = [
  ...A.map((n) => ({
    match_id: 'm1',
    player_id: id(n),
    team: 'A' as const,
    joined_at: '2026-11-01T00:00:00Z',
    left_at: null,
  })),
  ...B.map((n) => ({
    match_id: 'm1',
    player_id: id(n),
    team: 'B' as const,
    joined_at: '2026-11-01T00:00:00Z',
    left_at: null,
  })),
]

function renderTeams(meName: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const me: Me = {
    id: id(meName),
    name: meName,
    config: { season0_reveal_at: null, min_players: 10, test_mode: true },
  }
  queryClient.setQueryData(meQuery.queryKey, me)
  queryClient.setQueryData(
    playersQuery.queryKey,
    [...A, ...B].map((n) => ({ id: id(n), display_name: n, claimed: true })),
  )
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/teams']}>
        <Teams />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.listUpcomingMatches).mockResolvedValue([{ match: MATCH, participants }])
  vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants })
  vi.mocked(api.getTeamBalance).mockResolvedValue({
    a: { bat: 7.4, bowl: 7.1, field: 7.5 },
    b: { bat: 7.2, bowl: 7.3, field: 7.4 },
    gap: 0.5,
    evenness: 92,
    players: [...A, ...B].map((n) => ({ player_id: id(n), overall: 7 })),
  })
  vi.mocked(api.pendingTrade).mockResolvedValue(null)
  vi.mocked(api.previewTrade).mockResolvedValue({ before: 92, after: 88 })
  vi.mocked(api.proposeTrade).mockResolvedValue('t1')
  vi.mocked(api.respondTrade).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Teams screen', () => {
  it('shows the balance and both sides with captains marked', async () => {
    renderTeams('Rohan')
    expect(await screen.findByText('92% even')).toBeTruthy()
    expect(screen.getByText(/Aman \(C\)/)).toBeTruthy()
    expect(screen.getByText(/Priya \(C\)/)).toBeTruthy()
  })

  it('a non-captain sees the teams read-only', async () => {
    renderTeams('Rohan')
    await screen.findByText('92% even')
    expect(screen.queryByRole('button', { name: /Karan/ })).toBeNull()
  })

  it('TRD-11 a captain picks a trade, sees the balance get worse, and sends it', async () => {
    const user = renderTeams('Aman')
    expect(
      ((await screen.findByRole('button', { name: /Aman \(C\)/ })) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(
      (screen.getByRole('button', { name: /Priya \(C\)/ }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await user.click(screen.getByRole('button', { name: /Rohan/ }))
    await user.click(screen.getByRole('button', { name: /Karan/ }))
    const delta = await screen.findByText('Balance 92% → 88%')
    expect(delta.className).toMatch(/worse/)
    await user.click(screen.getByRole('button', { name: 'Send to Priya' }))
    expect(api.proposeTrade).toHaveBeenCalledWith('m1', id('Rohan'), id('Karan'))
  })

  it('TRD-06 the other captain can accept an incoming trade', async () => {
    const t: Trade = {
      id: 't1',
      match_id: 'm1',
      proposed_by: id('Aman'),
      give_player: id('Rohan'),
      get_player: id('Karan'),
      status: 'pending',
    }
    vi.mocked(api.pendingTrade).mockResolvedValue(t)
    const user = renderTeams('Priya')
    expect(await screen.findByText('Aman offers Rohan for Karan')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Accept' }))
    expect(api.respondTrade).toHaveBeenCalledWith('t1', true)
  })

  it('says when there are no teams yet', async () => {
    vi.mocked(api.listUpcomingMatches).mockResolvedValue([])
    renderTeams('Rohan')
    expect(
      await screen.findByText('No teams yet. They’re split when a captain vote closes.'),
    ).toBeTruthy()
  })
})
