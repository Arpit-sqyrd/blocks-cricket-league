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
    config: { season0_reveal_at: revealAt, min_players: 10, test_mode: true },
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

const nextButton = () => screen.getByRole('button', { name: /^Next|^Done/ }) as HTMLButtonElement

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
  it('S0-08 Next unlocks only after the 11th answer, one tap per player', async () => {
    const user = renderSeason0()
    await screen.findByRole('button', { name: 'Aman batting 7–8 Strong' })
    expect(screen.getByText('Step 1 of 3 · Batting')).toBeTruthy()

    for (const [i, name] of NAMES.entries()) {
      expect(nextButton().disabled).toBe(true)
      await user.click(
        screen.getByRole('button', {
          name: `${name} batting ${i === 0 ? 'Not sure' : '4–6 Solid'}`,
        }),
      )
    }
    expect(screen.getByText('11 of 11 rated')).toBeTruthy()
    expect(nextButton().disabled).toBe(false)
    expect(api.submitSeason0).toHaveBeenCalledTimes(11)
    expect(api.submitSeason0).toHaveBeenCalledWith('p-Aman', 'bat', null)
    expect(api.submitSeason0).toHaveBeenCalledWith('p-Kabir', 'bat', 2)

    await user.click(nextButton())
    expect(await screen.findByText('Step 2 of 3 · Bowling')).toBeTruthy()
    expect(api.getSeason0Queue).toHaveBeenLastCalledWith('bowl')
  })

  it('S0-02 a tap shows at once, and "Not sure" counts as an answer', async () => {
    const user = renderSeason0()
    const strong = await screen.findByRole('button', { name: 'Neha batting 7–8 Strong' })
    await user.click(strong)
    expect(strong.getAttribute('aria-pressed')).toBe('true')
    const notSure = screen.getByRole('button', { name: 'Kabir batting Not sure' })
    await user.click(notSure)
    expect(notSure.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('2 of 11 rated')).toBeTruthy()
  })

  it('S0-08 saved answers come back after a reload', async () => {
    vi.mocked(api.getSeason0Queue).mockResolvedValue(
      unanswered().map((r, i) => ({ ...r, answered: true, tier: i % 2 ? 3 : null })),
    )
    renderSeason0('/season0?step=bowl')
    expect(
      (await screen.findByRole('button', { name: 'Priya bowling 7–8 Strong' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true')
    expect(
      screen.getByRole('button', { name: 'Aman bowling Not sure' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(screen.getByText('11 of 11 rated')).toBeTruthy()
    expect(nextButton().textContent).toBe('Next: fielding ›')
    expect(nextButton().disabled).toBe(false)
  })

  it('a failed save says "Not saved · retry" and holds Next until it goes through', async () => {
    vi.mocked(api.getSeason0Queue).mockResolvedValue(
      unanswered().map((r) => (r.display_name === 'Dev' ? r : { ...r, answered: true, tier: 2 })),
    )
    vi.mocked(api.submitSeason0).mockRejectedValueOnce(new Error('offline'))
    const user = renderSeason0('/season0?step=field')
    await user.click(await screen.findByRole('button', { name: 'Dev fielding 9–10 Star' }))
    const retry = await screen.findByRole('button', { name: 'Not saved · retry' })
    expect(nextButton().disabled).toBe(true)
    expect(nextButton().textContent).toBe('Done')

    await user.click(retry)
    expect(api.submitSeason0).toHaveBeenLastCalledWith('p-Dev', 'field', 4)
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
