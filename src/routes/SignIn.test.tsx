// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, RpcError, type Access, type Player } from '../lib/api.ts'
import { cleanName } from '../lib/names.ts'
import SignIn from './SignIn.tsx'

// A fake backend: these tests prove the screen, not the database rules (pgTAP covers those).
vi.mock('../lib/api.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api.ts')>()
  return {
    RpcError: real.RpcError,
    TEST_MODE_PIN: '0000',
    api: {
      ensureSession: vi.fn(),
      listPlayers: vi.fn(),
      claimPlayer: vi.fn(),
      myPlayerId: vi.fn(),
      getPublicConfig: vi.fn(),
      signOut: vi.fn(),
      getMyAccess: vi.fn(),
      acknowledgeAccess: vi.fn(),
      requestJoin: vi.fn(),
      cancelJoinRequest: vi.fn(),
      requestPinReset: vi.fn(),
      setNewPin: vi.fn(),
    },
  }
})

const PLAYERS: Player[] = [
  { id: 'p-rohan', display_name: 'Rohan' },
  { id: 'p-tanvi', display_name: 'Tanvi' },
]
const OK = { ok: true, error: null, tries_left: null }
const NOBODY: Access = { state: 'none', display_name: null, is_admin: false, reset: null }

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
  vi.mocked(api.getMyAccess).mockResolvedValue(NOBODY)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Sign in screen', () => {
  it('AUTH-01 lists active players and filters by search', async () => {
    const user = renderSignIn()
    expect(await screen.findByRole('button', { name: 'Rohan' })).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: 'Find your name' }), 'tan')
    expect(screen.queryByRole('button', { name: 'Rohan' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Tanvi' })).toBeTruthy()
  })

  it('an empty roster points newcomers to I’m new; a search can match no one', async () => {
    vi.mocked(api.listPlayers).mockResolvedValue([])
    const user = renderSignIn()
    expect(await screen.findByText('No players yet. Be the first: tap I’m new.')).toBeTruthy()
    await user.type(screen.getByRole('searchbox', { name: 'Find your name' }), 'zed')
    expect(screen.getByText('No one called “zed”.')).toBeTruthy()
  })

  it('AUTH-03 a name signs in with its PIN', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue(OK)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    expect(screen.getByText('Enter your PIN')).toBeTruthy()
    await typePin(user, '0000')
    expect(api.claimPlayer).toHaveBeenCalledWith('p-rohan', '0000')
  })

  it('AUTH-04 a wrong PIN shows tries remaining and clears the dots', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue({ ok: false, error: 'BAD_PIN', tries_left: 4 })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    await typePin(user, '1111')
    expect((await screen.findByRole('alert')).textContent).toBe(
      "That PIN doesn't match. 4 tries left.",
    )
    expect(screen.getByRole('img', { name: '0 of 4 digits entered' })).toBeTruthy()
  })

  it('AUTH-05 a locked name says to try again in an hour', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue({ ok: false, error: 'PIN_LOCKED', tries_left: 0 })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    await typePin(user, '0000')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many tries. Try again in an hour.',
    )
  })

  it('typing digits on a keyboard fills the PIN', async () => {
    vi.mocked(api.claimPlayer).mockResolvedValue(OK)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    await user.keyboard('12{Backspace}34')
    expect(screen.getByRole('img', { name: '3 of 4 digits entered' })).toBeTruthy()
    await user.keyboard('5')
    expect(api.claimPlayer).toHaveBeenCalledWith('p-rohan', '1345')
  })

  it('AUTH-12 names follow the database rule', () => {
    expect(cleanName('  Rahul   K ')).toBe('Rahul K')
    expect(cleanName("D'Souza-Rao")).toBe("D'Souza-Rao")
    expect(cleanName('A')).toBeNull()
    expect(cleanName('R2D2')).toBeNull()
    expect(cleanName('a'.repeat(21))).toBeNull()
  })

  it('AUTH-11 I’m new: name, PIN twice, then the request is sent', async () => {
    vi.mocked(api.requestJoin).mockResolvedValue(undefined)
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'I’m new' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('alert').textContent).toContain('Use 2–20 letters')

    await user.type(screen.getByRole('textbox', { name: 'Your name' }), ' Rahul ')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Choose a 4-digit PIN')).toBeTruthy()
    await typePin(user, '4821')
    await typePin(user, '4822')
    expect(screen.getByRole('alert').textContent).toBe("Those PINs don't match. Choose again.")
    await typePin(user, '4821')
    await typePin(user, '4821')
    expect(api.requestJoin).toHaveBeenCalledWith('Rahul', '4821')
  })

  it('AUTH-12 a taken name sends the newcomer back to choose another', async () => {
    vi.mocked(api.requestJoin).mockRejectedValue(new RpcError('NAME_TAKEN'))
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'I’m new' }))
    await user.type(screen.getByRole('textbox', { name: 'Your name' }), 'Rohan')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await typePin(user, '4821')
    await typePin(user, '4821')
    expect(await screen.findByRole('textbox', { name: 'Your name' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(
      'That name is taken. Add an initial to tell you apart.',
    )
  })

  it('AUTH-11 a pending newcomer sees the waiting screen and can cancel', async () => {
    vi.mocked(api.getMyAccess).mockResolvedValue({
      ...NOBODY,
      state: 'pending',
      display_name: 'Rahul',
    })
    const user = renderSignIn()
    expect(await screen.findByRole('heading', { name: 'Waiting for approval' })).toBeTruthy()
    expect(screen.getByText('Hi Rahul, an admin will let you in soon.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(api.cancelJoinRequest).toHaveBeenCalled()
  })

  it('AUTH-15 a rejected newcomer is told once', async () => {
    vi.mocked(api.getMyAccess).mockResolvedValue({
      ...NOBODY,
      state: 'rejected',
      display_name: 'Rahul',
    })
    const user = renderSignIn()
    expect(await screen.findByRole('heading', { name: 'Not approved' })).toBeTruthy()
    vi.mocked(api.getMyAccess).mockResolvedValue(NOBODY)
    await user.click(screen.getByRole('button', { name: 'OK' }))
    expect(api.acknowledgeAccess).toHaveBeenCalled()
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
  })

  it('AUTH-19 Forgot PIN shows the code to keep, then the pending request', async () => {
    vi.mocked(api.requestPinReset).mockImplementation(async () => {
      vi.mocked(api.getMyAccess).mockResolvedValue({
        ...NOBODY,
        reset: { player_id: 'p-rohan', display_name: 'Rohan', state: 'pending' },
      })
      return { code: '482913' }
    })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    await user.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    expect(await screen.findByRole('heading', { name: 'Request sent' })).toBeTruthy()
    expect(screen.getByText('482 913')).toBeTruthy()
    expect(api.requestPinReset).toHaveBeenCalledWith('p-rohan')
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(await screen.findByRole('heading', { name: 'PIN reset requested' })).toBeTruthy()
  })

  it('AUTH-19 an approved reset on this browser chooses a new PIN without a code', async () => {
    vi.mocked(api.getMyAccess).mockResolvedValue({
      ...NOBODY,
      reset: { player_id: 'p-rohan', display_name: 'Rohan', state: 'approved' },
    })
    vi.mocked(api.setNewPin).mockResolvedValue(OK as never)
    const user = renderSignIn()
    expect(await screen.findByText('Approved: choose a new PIN')).toBeTruthy()
    await typePin(user, '5555')
    await typePin(user, '5555')
    expect(api.setNewPin).toHaveBeenCalledWith('p-rohan', '5555', null)
  })

  it('AUTH-19 another browser enters the code; a wrong code says so', async () => {
    vi.mocked(api.requestPinReset).mockRejectedValue(new RpcError('REQUEST_PENDING'))
    vi.mocked(api.setNewPin).mockResolvedValue({ ok: false, error: 'BAD_CODE', tries_left: 4 })
    const user = renderSignIn()
    await user.click(await screen.findByRole('button', { name: 'Rohan' }))
    await user.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    await user.type(await screen.findByRole('textbox', { name: '6-digit code' }), '111 111')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await typePin(user, '5555')
    await typePin(user, '5555')
    expect(api.setNewPin).toHaveBeenCalledWith('p-rohan', '5555', '111111')
    expect((await screen.findByRole('alert')).textContent).toBe("That code doesn't match. 4 left.")
  })

  it('AUTH-20 a rejected or expired reset is reported', async () => {
    vi.mocked(api.getMyAccess).mockResolvedValue({
      ...NOBODY,
      reset: { player_id: 'p-rohan', display_name: 'Rohan', state: 'expired' },
    })
    renderSignIn()
    expect(await screen.findByRole('heading', { name: 'PIN reset expired' })).toBeTruthy()
  })
})
