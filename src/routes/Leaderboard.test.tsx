// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type LeaderboardRow } from '../lib/api.ts'
import Leaderboard from './Leaderboard.tsx'

vi.mock('../lib/api.ts', () => ({ api: { getLeaderboard: vi.fn() } }))

const row = (rank: number, name: string, extra: Partial<LeaderboardRow> = {}): LeaderboardRow => ({
  rank,
  player_id: `p-${name}`,
  display_name: name,
  score: 9 - rank / 2,
  rated_matches: 5,
  provisional: false,
  movement: null,
  ...extra,
})

const me = (revealAt: string | null): Me => ({
  id: 'p-Sachin',
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: revealAt, min_players: 10 },
})
const PAST = new Date(Date.now() - 864e5).toISOString()

function renderBoard(revealAt: string | null = PAST) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me(revealAt))
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/rankings']}>
        <Leaderboard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getLeaderboard).mockImplementation(async (tab) => ({
    stale: false,
    rows:
      tab === 'overall'
        ? [
            row(1, 'Aman', { movement: 2 }),
            row(2, 'Sachin', { movement: -1 }),
            row(3, 'Isha', { provisional: true, rated_matches: 2, movement: 0 }),
          ]
        : [row(1, 'Isha', { provisional: true, rated_matches: 2 }), row(2, 'Aman')],
  }))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Rankings screen', () => {
  it('LB-01 lists rows in rank order with scores to one decimal and a You tag', async () => {
    renderBoard()
    const list = await screen.findByRole('list', { name: 'Overall rankings' })
    await within(list).findByText('Aman')
    const items = within(list).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('a')!.textContent)).toEqual([
      expect.stringContaining('Aman'),
      expect.stringContaining('Sachin'),
      expect.stringContaining('Isha'),
    ])
    expect(items[0].textContent).toContain('8.5')
    expect(within(items[1]).getByText('You')).toBeTruthy()
    expect(items[1].querySelector('a')!.getAttribute('href')).toBe('/me')
    expect(items[0].querySelector('a')!.getAttribute('href')).toBe('/players/p-Aman')
  })

  it('LB-02 rows are player cards without jargon; How ratings work opens the sheet', async () => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true
    }
    const user = renderBoard()
    expect(await screen.findByText('2 matches')).toBeTruthy()
    expect(screen.queryByText(/Provisional|Calibrated/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'How ratings work' }))
    expect(screen.getByText(/Nobody ever sees who rated whom/)).toBeTruthy()
  })

  it('LB-03 movement arrows on Overall only, none for no change', async () => {
    const user = renderBoard()
    expect(await screen.findByLabelText('up 2 places')).toBeTruthy()
    expect(screen.getByLabelText('down 1 place')).toBeTruthy()
    expect(screen.queryByLabelText(/(up|down) 0 places/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Bat' }))
    const bat = await screen.findByRole('list', { name: 'Bat rankings' })
    await waitFor(() => expect(bat.getAttribute('aria-busy')).toBe('false'))
    expect(api.getLeaderboard).toHaveBeenLastCalledWith('bat')
    expect(screen.getByRole('button', { name: 'Bat' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByLabelText(/^(up|down) /)).toBeNull()
  })

  it('LB-01 switching tabs keeps the last list on screen, marked busy, until the next arrives', async () => {
    let finish: () => void = () => {}
    const user = renderBoard()
    await screen.findByRole('list', { name: 'Overall rankings' })
    vi.mocked(api.getLeaderboard).mockImplementationOnce(
      (tab) =>
        new Promise((resolve) => {
          finish = () => resolve({ stale: false, rows: [row(1, 'Isha'), row(2, tab)] })
        }),
    )
    await user.click(screen.getByRole('button', { name: 'Bat' }))
    const list = screen.getByRole('list', { name: 'Bat rankings' })
    expect(list.getAttribute('aria-busy')).toBe('true')
    expect(within(list).getAllByRole('link').length).toBe(3)
    expect(screen.queryByText('Loading rankings…')).toBeNull()
    finish()
    await waitFor(() => expect(list.getAttribute('aria-busy')).toBe('false'))
    expect(within(list).getAllByRole('link').length).toBe(2)
  })

  it('S0-05 shows a countdown before the reveal, not a list', () => {
    renderBoard(new Date(Date.now() + 3.5 * 864e5).toISOString())
    expect(screen.getByText('Rankings come out in 3 days')).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    expect(api.getLeaderboard).toHaveBeenCalled() // harmless: the server returns no rows anyway
  })
})
