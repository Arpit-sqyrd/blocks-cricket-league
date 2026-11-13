// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api.ts'
import { INTRO_SEEN_KEY, introSeen } from '../lib/intro.ts'
import { Intro } from './Intro.tsx'

vi.mock('../lib/api.ts', () => ({ api: { getSeason0Queue: vi.fn() } }))

const DAY = 864e5
const future = new Date(Date.now() + 3 * DAY).toISOString()
const past = new Date(Date.now() - DAY).toISOString()

function show(revealAt: string | null, ratingsOn = true) {
  const onDone = vi.fn()
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: <Intro season0RevealAt={revealAt} ratingsOn={ratingsOn} onDone={onDone} />,
      },
      { path: '/season0', element: <h1>Season 0</h1> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { user: userEvent.setup(), onDone, router }
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(api.getSeason0Queue).mockResolvedValue([
    { player_id: 'p1', display_name: 'Priya', tier: null, answered: false },
  ])
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('How it works', () => {
  it('UX-11 three steps while Season 0 is open, ending on Rate your teammates', async () => {
    const { user, onDone, router } = show(future)
    expect(screen.getByRole('dialog', { name: 'Rate everyone once' })).toBeTruthy()
    expect(screen.getByText(/^Rankings come out/)).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Step 1 of 3' })).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Play' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Rate everyone once' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Rate after you play' })).toBeTruthy()

    await user.click(await screen.findByRole('button', { name: 'Rate your teammates' }))
    expect(onDone).toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/season0')
    expect(localStorage.getItem(INTRO_SEEN_KEY)).toBe('1')
    expect(introSeen()).toBe(true)
  })

  it('UX-12 after the reveal there is no Season 0 step, and it ends on Let’s go', async () => {
    const { user, router } = show(past)
    expect(screen.getByRole('heading', { name: 'Play' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Step 1 of 2' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Let’s go' }))
    expect(router.state.location.pathname).toBe('/')
    expect(api.getSeason0Queue).not.toHaveBeenCalled()
  })

  it('UX-11 Skip and Escape close it and remember', async () => {
    const first = show(past)
    await first.user.click(screen.getByRole('button', { name: 'Skip' }))
    expect(first.onDone).toHaveBeenCalled()
    expect(introSeen()).toBe(true)
    cleanup()

    localStorage.clear()
    const second = show(past)
    await second.user.keyboard('{Escape}')
    expect(second.onDone).toHaveBeenCalled()
    expect(introSeen()).toBe(true)
  })

  it('UX-11 Season 0 already done: the last step says Let’s go', async () => {
    vi.mocked(api.getSeason0Queue).mockResolvedValue([
      { player_id: 'p1', display_name: 'Priya', tier: 3, answered: true },
    ])
    const { user, router } = show(future)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(await screen.findByRole('button', { name: 'Let’s go' }))
    expect(router.state.location.pathname).toBe('/')
  })

  it('UX-11 ratings off: play-first steps with no rating, ending on Let’s go', async () => {
    const { user, router } = show(future, false)
    expect(screen.getByRole('heading', { name: 'Join a match' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Step 1 of 3' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Pick teams' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Score it live' })).toBeTruthy()
    expect(screen.queryByText(/rat(e|ing)/i)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Let’s go' }))
    expect(router.state.location.pathname).toBe('/')
    expect(api.getSeason0Queue).not.toHaveBeenCalled()
  })
})
