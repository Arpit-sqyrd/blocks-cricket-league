// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type AdminPlayer } from '../lib/api.ts'
import Admin from './Admin.tsx'

vi.mock('../lib/api.ts', () => ({
  api: {
    adminListRequests: vi.fn(),
    adminListPlayers: vi.fn(),
    adminDecideJoin: vi.fn(),
    adminDecideReset: vi.fn(),
    adminSetAdmin: vi.fn(),
    adminSetActive: vi.fn(),
    adminRemoveAvatar: vi.fn(),
  },
}))

const me: Me = {
  id: 'p-Aman',
  name: 'Aman',
  isAdmin: true,
  config: { season0_reveal_at: null, min_players: 6 },
}

function renderAdmin() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me)
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin']}>
        <Admin />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.adminListRequests).mockResolvedValue({
    joins: [
      { id: 'j1', display_name: 'Rahul', created_at: '2026-11-10T10:00:00Z', kind: 'spectator' },
    ],
    resets: [
      { id: 'r1', player_id: 'p-Dev', display_name: 'Dev', created_at: '2026-11-10T10:05:00Z' },
    ],
  })
  // Sorted by name, as admin_list_players returns them.
  const people: AdminPlayer[] = [
    { id: 'p-Aman', display_name: 'Aman', is_admin: true, active: true },
    { id: 'p-Priya', display_name: 'Priya', is_admin: false, active: true, avatar_version: 3 },
    { id: 'p-Kabir', display_name: 'Kabir', is_admin: false, active: true, kind: 'spectator' },
    { id: 'p-Meera', display_name: 'Meera', is_admin: false, active: false },
    { id: 'p-Rohan', display_name: 'Rohan', is_admin: false, active: true, kind: 'player' },
    { id: 'p-Zoya', display_name: 'Zoya', is_admin: false, active: false, kind: 'spectator' },
    { id: 'p-Anu', display_name: 'Anu', is_admin: false, active: true, kind: 'spectator' },
  ]
  vi.mocked(api.adminListPlayers).mockResolvedValue(
    people.sort((a, b) => a.display_name.localeCompare(b.display_name)),
  )
  for (const fn of [
    api.adminDecideJoin,
    api.adminDecideReset,
    api.adminSetAdmin,
    api.adminSetActive,
    api.adminRemoveAvatar,
  ]) {
    vi.mocked(fn).mockResolvedValue(undefined)
  }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Admin confirms (in the app, not the browser’s OK / Cancel)', () => {
  it('AUTH-24 Reject asks first with action-labelled buttons; Keep request changes nothing', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const user = renderAdmin()
    await user.click(await screen.findByRole('button', { name: 'Reject Rahul' }))
    const box = screen.getByRole('group', { name: 'Reject request' })
    expect(within(box).getByText(/Reject Rahul’s request\?/)).toBeTruthy()
    await user.click(within(box).getByRole('button', { name: 'Keep request' }))
    expect(screen.queryByRole('group', { name: 'Reject request' })).toBeNull()
    expect(api.adminDecideJoin).not.toHaveBeenCalled()
    expect(confirmSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Reject Rahul' }))
    await user.click(screen.getByRole('button', { name: 'Reject request' }))
    expect(api.adminDecideJoin).toHaveBeenCalledWith('j1', false)
  })

  it('AUTH-24 rejecting a PIN reset and making an admin both confirm first', async () => {
    const user = renderAdmin()
    await user.click(await screen.findByRole('button', { name: 'Reject PIN reset for Dev' }))
    await user.click(screen.getByRole('button', { name: 'Reject reset' }))
    expect(api.adminDecideReset).toHaveBeenCalledWith('r1', false)

    await user.click(await screen.findByRole('button', { name: 'Make admin: Priya' }))
    expect(api.adminSetAdmin).not.toHaveBeenCalled()
    const box = screen.getByRole('group', { name: 'Make admin' })
    await user.click(within(box).getByRole('button', { name: 'Make admin' }))
    expect(api.adminSetAdmin).toHaveBeenCalledWith('p-Priya', true)
  })

  it('AUTH-24 Approve acts at once, with no confirm', async () => {
    const user = renderAdmin()
    await user.click(await screen.findByRole('button', { name: 'Approve Rahul' }))
    expect(api.adminDecideJoin).toHaveBeenCalledWith('j1', true)
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('PROF-02 requests show Spectator, Kabir is under Spectators; your own row has no Remove', async () => {
    renderAdmin()
    expect(await screen.findByText(/^Spectator · /)).toBeTruthy() // Rahul's request
    const spectators = await screen.findByRole('region', { name: 'Spectators' })
    expect(within(spectators).getByText('Kabir')).toBeTruthy()
    expect(screen.queryByText('Player')).toBeNull()
    expect(screen.getByText('Aman (you)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove: Aman' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove admin: Aman' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove: Priya' })).toBeTruthy()
  })

  it('PROF-05 an admin removes someone’s photo after a confirm', async () => {
    const user = renderAdmin()
    expect(screen.queryByRole('button', { name: 'Remove photo: Kabir' })).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Remove photo: Priya' }))
    expect(api.adminRemoveAvatar).not.toHaveBeenCalled()
    const box = screen.getByRole('group', { name: 'Remove photo' })
    await user.click(within(box).getByRole('button', { name: 'Remove photo' }))
    expect(api.adminRemoveAvatar).toHaveBeenCalledWith('p-Priya')
  })

  it('AUTH-31 Players then Spectators, each A–Z, removed people not shown', async () => {
    renderAdmin()
    const players = await screen.findByRole('region', { name: 'Players' })
    const spectators = await screen.findByRole('region', { name: 'Spectators' })
    const names = (region: HTMLElement) =>
      within(region)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('strong')?.textContent)
    expect(names(players)).toEqual(['Aman (you)', 'Priya', 'Rohan'])
    expect(names(spectators)).toEqual(['Anu', 'Kabir'])
    // Players come first on the screen.
    expect(
      players.compareDocumentPosition(spectators) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.queryByText('Meera')).toBeNull()
    expect(screen.queryByText('Zoya')).toBeNull()
    expect(screen.queryByText('Removed')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Bring back/ })).toBeNull()
    expect(within(players).getByText('Admin')).toBeTruthy() // only Admin is tagged
    expect(within(spectators).queryByText('Spectator')).toBeNull()
  })

  it('AUTH-31 no Spectators heading when there are none', async () => {
    vi.mocked(api.adminListPlayers).mockResolvedValue([
      { id: 'p-Aman', display_name: 'Aman', is_admin: true, active: true },
    ])
    renderAdmin()
    expect(await screen.findByText('Aman (you)')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Spectators' })).toBeNull()
  })
})
