// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { api, type Season0Row } from '../lib/api.ts'
import Season0 from './Season0.tsx'

// A fake backend: these tests prove the screen, not the database rules (pgTAP covers those).
vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: { getSeason0Queue: vi.fn(), submitSeason0: vi.fn() },
}))

const NAMES = [
  'Aman',
  'Priya',
  'Isha',
  'Neha',
  'Karan',
  'Rohan',
  'Meera',
  'Vikram',
  'Arjun',
  'Dev',
  'Kabir',
]
const unanswered = (): Season0Row[] =>
  NAMES.map((n) => ({ player_id: `p-${n}`, display_name: n, tier: null, answered: false }))

function me(revealAt: string | null): Me {
  return {
    id: 'p-Sachin',
    name: 'Sachin',
    isAdmin: false,
    config: { season0_reveal_at: revealAt, min_players: 10 },
  }
}
const NEXT_WEEK = new Date(Date.now() + 7 * 864e5).toISOString()

function renderSeason0(path = '/season0', revealAt: string | null = NEXT_WEEK) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me(revealAt))
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Season0 />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

const nextButton = () => screen.getByRole('button', { name: /^Next|^Finish/ }) as HTMLButtonElement

beforeEach(() => {
  window.scrollTo = vi.fn()
  vi.mocked(api.getSeason0Queue).mockResolvedValue(unanswered())
  vi.mocked(api.submitSeason0).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Season 0 screen', () => {
  it('S0-08 one teammate per card: Next unlocks once all three skills are answered', async () => {
    const user = renderSeason0()
    expect(await screen.findByRole('heading', { level: 2, name: 'Aman' })).toBeTruthy()
    expect(screen.getByText('0 of 11 rated')).toBeTruthy()
    expect(nextButton().disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Aman batting 7–8 Strong' }))
    await user.click(screen.getByRole('button', { name: 'Aman bowling Not sure' }))
    expect(nextButton().disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Aman fielding 4–6 Solid' }))
    expect(nextButton().disabled).toBe(false)
    expect(screen.getByText('1 of 11 rated')).toBeTruthy()
    expect(api.submitSeason0).toHaveBeenCalledWith('p-Aman', 'bat', 3)
    expect(api.submitSeason0).toHaveBeenCalledWith('p-Aman', 'bowl', null)
    expect(api.submitSeason0).toHaveBeenCalledWith('p-Aman', 'field', 2)

    await user.click(nextButton())
    expect(await screen.findByRole('heading', { level: 2, name: 'Priya' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '‹ Back' }))
    expect(
      screen.getByRole('button', { name: 'Aman batting 7–8 Strong' }).getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('S0-08 reload keeps the answers and opens the first teammate not finished', async () => {
    vi.mocked(api.getSeason0Queue).mockImplementation(async () =>
      unanswered().map((r, i) => (i < 4 ? { ...r, answered: true, tier: i % 2 ? 3 : null } : r)),
    )
    renderSeason0()
    expect(await screen.findByRole('heading', { level: 2, name: 'Karan' })).toBeTruthy()
    expect(screen.getByText('4 of 11 rated')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('36')
  })

  it('S0-08 after the last card: All rated', async () => {
    vi.mocked(api.getSeason0Queue).mockResolvedValue(
      unanswered().map((r) => ({ ...r, answered: true, tier: 2 })),
    )
    renderSeason0()
    expect(await screen.findByText('All rated')).toBeTruthy()
    expect(screen.getByText('11 of 11 rated')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back to Home' })).toBeTruthy()
  })

  it('a failed save says "Not saved · retry" and holds Next until it goes through', async () => {
    vi.mocked(api.getSeason0Queue).mockImplementation(async (skill) =>
      unanswered().map((r) =>
        r.display_name === 'Aman' && skill === 'field' ? r : { ...r, answered: true, tier: 2 },
      ),
    )
    vi.mocked(api.submitSeason0).mockRejectedValueOnce(new Error('offline'))
    const user = renderSeason0('/season0?n=1')
    await user.click(await screen.findByRole('button', { name: 'Aman fielding 9–10 Star' }))
    const retry = await screen.findByRole('button', { name: 'Not saved · retry' })
    expect(nextButton().disabled).toBe(true)

    await user.click(retry)
    expect(api.submitSeason0).toHaveBeenLastCalledWith('p-Aman', 'field', 4)
    expect(screen.queryByRole('button', { name: 'Not saved · retry' })).toBeNull()
    expect(nextButton().disabled).toBe(false)
  })

  it('S0-04 after the reveal the screen is closed', async () => {
    renderSeason0('/season0', new Date(Date.now() - 60_000).toISOString())
    expect(screen.getByText('Season 0 is closed and the rankings are out.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /batting/ })).toBeNull()
  })

  it('shows a waiting note when nobody else is on the roster', async () => {
    vi.mocked(api.getSeason0Queue).mockResolvedValue([])
    renderSeason0()
    expect(await screen.findByText('Waiting for teammates to join.')).toBeTruthy()
  })
})
