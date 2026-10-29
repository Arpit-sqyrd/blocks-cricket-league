// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type Player } from '../lib/api.ts'
import SignIn from './SignIn.tsx'

// A fake backend: these tests prove the screen, not the database rules (pgTAP covers those).
vi.mock('../lib/api.ts', () => ({
  TEST_MODE_PIN: '0000',
  api: {
    ensureSession: vi.fn(),
    listPlayers: vi.fn(),
    claimPlayer: vi.fn(),
    myPlayerId: vi.fn(),
    getPublicConfig: vi.fn(),
    signOut: vi.fn(),
  },
}))

const PLAYERS: Player[] = [
  { id: 'p-rohan', display_name: 'Rohan', claimed: true },
  { id: 'p-new', display_name: 'Tanvi', claimed: false },
]
const OK = { ok: true, error: null, tries_left: null }

function renderSignIn() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SignIn />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function typePin(user: ReturnType<typeof userEvent.setup>, pin: string) {
  for (const digit of pin) await user.click(screen.getByRole('button', { name: digit }))
}

beforeEach(() => {
  vi.mocked(api.ensureSession).mockResolvedValue(undefined)
  vi.mocked(api.listPlayers).mockResolvedValue(PLAYERS)
  vi.mocked(api.myPlayerId).mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Sign in screen', () => {
  it('AUTH-01 lists active players, with a lock on claimed names', async () => {
    const user = renderSignIn()
    const rohan = await screen.findByRole('button', { name: /Rohan/ })
    expect(rohan.querySelector('[aria-label="PIN set"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: /Tanvi/ }).textContent).toContain('New')

    await user.type(screen.getByRole('searchbox', { name: 'Find your name' }), 'tan')
    expect(screen.queryByRole('button', { name: /Rohan/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Tanvi/ })).toBeTruthy()
  })

  it('says so when the roster is empty or the search matches no one', async () => {
    vi.mocked(api.listPlayers).mockResolvedValue([])
    const user = renderSignIn()
    expect(await screen.findByText('No players on the roster yet.')).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: 'Find your name' }), 'zed')
    expect(screen.getByText('No one called “zed”.')).toBeTruthy()
  })

  it('AUTH-02 an unclaimed name chooses and confirms a PIN', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue(OK)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Tanvi/ }))
    expect(screen.getByText('First time? Choose a PIN')).toBeTruthy()

    await typePin(user, '4821')
    expect(screen.getByText('Confirm your PIN')).toBeTruthy()
    expect(api.claimPlayer).not.toHaveBeenCalled()

    await typePin(user, '4821')
    expect(api.claimPlayer).toHaveBeenCalledWith('p-new', '4821')
  })

  it('AUTH-02 a mismatched confirmation starts over without claiming', async () => {
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Tanvi/ }))
    await typePin(user, '4821')
    await typePin(user, '4822')
    expect(screen.getByRole('alert').textContent).toBe("Those PINs don't match. Choose again.")
    expect(screen.getByText('First time? Choose a PIN')).toBeTruthy()
    expect(api.claimPlayer).not.toHaveBeenCalled()
  })

  it('AUTH-03 a claimed name signs in with its PIN', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue(OK)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Rohan/ }))
    expect(screen.getByText('Enter your PIN')).toBeTruthy()
    await typePin(user, '0000')
    expect(api.claimPlayer).toHaveBeenCalledWith('p-rohan', '0000')
  })

  it('AUTH-04 a wrong PIN shows tries remaining and clears the dots', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue({ ok: false, error: 'BAD_PIN', tries_left: 4 })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Rohan/ }))
    await typePin(user, '1111')
    expect((await screen.findByRole('alert')).textContent).toBe(
      "That PIN doesn't match. 4 tries left.",
    )
    expect(screen.getByRole('img', { name: '0 of 4 digits entered' })).toBeTruthy()
  })

  it('AUTH-05 a locked name says to try again in an hour', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue({ ok: false, error: 'PIN_LOCKED', tries_left: 0 })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Rohan/ }))
    await typePin(user, '0000')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many tries. Try again in an hour.',
    )
  })

  it('typing digits on a keyboard fills the PIN', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue(OK)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: /Rohan/ }))
    await user.keyboard('12{Backspace}34')
    expect(screen.getByRole('img', { name: '3 of 4 digits entered' })).toBeTruthy()
    await user.keyboard('5')
    expect(api.claimPlayer).toHaveBeenCalledWith('p-rohan', '1345')
  })
})
