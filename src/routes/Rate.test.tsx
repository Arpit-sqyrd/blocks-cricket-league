// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type PendingRating, type QueuePlayer } from '../lib/api.ts'
import Rate from './Rate.tsx'

vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: {
    getPendingRating: vi.fn(),
    getRatingQueue: vi.fn(),
    getRatingCompletion: vi.fn(),
    getMatch: vi.fn(),
    submitMatchRatings: vi.fn(),
    joinMatch: vi.fn(),
  },
}))

const PENDING: PendingRating = {
  match_id: 'm1',
  remaining: 2,
  games: 1,
  gate: 'soft',
  day_games: 1,
  game_number: 1,
}
const queue = (done: string[] = []): QueuePlayer[] =>
  ['Rohan', 'Karan'].map((n) => ({
    player_id: `p-${n}`,
    display_name: n,
    team: 'A',
    done: done.includes(n),
  }))

function renderRate(path = '/rate') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/rate" element={<Rate />} />
          <Route path="/matches/:id" element={<p>Match screen</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getPendingRating).mockResolvedValue(PENDING)
  vi.mocked(api.getRatingQueue).mockResolvedValue(queue())
  vi.mocked(api.getRatingCompletion).mockResolvedValue({ rated: 8, total: 11 })
  vi.mocked(api.getMatch).mockResolvedValue(null)
  vi.mocked(api.submitMatchRatings).mockResolvedValue(undefined)
  vi.mocked(api.joinMatch).mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Rate screen', () => {
  it('RATE-17 nothing is preselected; Next waits for all three skills', async () => {
    const user = renderRate()
    expect(await screen.findByRole('heading', { name: 'Rohan' })).toBeTruthy()
    expect(screen.getByText('Player 1 of 2')).toBeTruthy()
    expect(screen.getByText('8 of 11 have rated')).toBeTruthy()
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0)
    const next = screen.getByRole('button', {
      name: 'Rate each skill to continue',
    }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Batting 7' }))
    await user.click(screen.getByRole('button', { name: 'Didn’t bowl' }))
    expect(next.disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Fielding 8' }))
    await user.click(screen.getByRole('button', { name: 'Next player ›' }))
    expect(api.submitMatchRatings).toHaveBeenCalledWith('m1', 'p-Rohan', {
      bat: 7,
      bowl: null,
      field: 8,
    })
  })

  it('RATE-06 "Didn’t see enough" skips the whole player', async () => {
    const user = renderRate()
    await user.click(
      await screen.findByRole('button', { name: 'Didn’t see enough of this player' }),
    )
    expect(api.submitMatchRatings).toHaveBeenCalledWith('m1', 'p-Rohan', { unseen: true })
  })

  it('RATE-28 on a multi-match day the header names the match', async () => {
    vi.mocked(api.getPendingRating).mockResolvedValue({
      ...PENDING,
      games: 3,
      day_games: 3,
      game_number: 1,
    })
    renderRate()
    expect(await screen.findByText('Match 1 of 3 · player 1 of 2')).toBeTruthy()
  })

  it('RATE-16 the soft gate offers "Join now, rate later", which joins at once', async () => {
    const user = renderRate('/rate?join=m9')
    await user.click(await screen.findByRole('button', { name: 'Join now, rate later' }))
    expect(api.joinMatch).toHaveBeenCalledWith('m9')
    expect(await screen.findByText('Match screen')).toBeTruthy()
  })

  it('RATE-16b the hard gate hides "Join now, rate later"', async () => {
    vi.mocked(api.getPendingRating).mockResolvedValue({ ...PENDING, gate: 'hard' })
    renderRate('/rate?join=m9')
    await screen.findByRole('heading', { name: 'Rohan' })
    expect(screen.queryByRole('button', { name: 'Join now, rate later' })).toBeNull()
  })

  it('RATE-16 finishing the queue joins and returns to the request', async () => {
    vi.mocked(api.getRatingQueue).mockResolvedValue(queue(['Rohan', 'Karan']))
    const user = renderRate('/rate?join=m9')
    await user.click(await screen.findByRole('button', { name: 'Join the match ›' }))
    expect(api.joinMatch).toHaveBeenCalledWith('m9')
  })

  it('says when there is nothing to rate', async () => {
    vi.mocked(api.getPendingRating).mockResolvedValue(null)
    renderRate()
    expect(
      await screen.findByText('You’re all caught up. Nobody is waiting on your ratings.'),
    ).toBeTruthy()
  })

  it('UX-04 a save lost to the network keeps the answer and offers "Not saved · retry"', async () => {
    vi.mocked(api.submitMatchRatings).mockRejectedValueOnce(
      Object.assign(new Error('Failed to fetch'), { name: 'NetworkError' }),
    )
    const user = renderRate()
    await user.click(await screen.findByRole('button', { name: 'Batting 6' }))
    await user.click(screen.getByRole('button', { name: 'Bowling 5' }))
    await user.click(screen.getByRole('button', { name: 'Fielding 7' }))
    await user.click(screen.getByRole('button', { name: 'Next player ›' }))
    const retry = await screen.findByRole('button', { name: 'Not saved · retry' })
    expect(screen.getByRole('button', { name: 'Fielding 7' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    await user.click(retry)
    expect(api.submitMatchRatings).toHaveBeenCalledTimes(2)
    expect(api.submitMatchRatings).toHaveBeenLastCalledWith('m1', 'p-Rohan', {
      bat: 6,
      bowl: 5,
      field: 7,
    })
  })
})
