// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, RpcError, type Access } from '../lib/api.ts'
import { cleanName } from '../lib/names.ts'
import SignIn from './SignIn.tsx'

// A fake backend: these tests prove the screen, not the database rules (pgTAP covers those).
vi.mock('../lib/api.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api.ts')>()
  return {
    RpcError: real.RpcError,
    api: {
      ensureSession: vi.fn(),
      hasSession: vi.fn(),
      listPlayers: vi.fn(),
      signIn: vi.fn(),
      myPlayerId: vi.fn(),
      getPublicConfig: vi.fn(),
      signOut: vi.fn(),
      getMyAccess: vi.fn(),
      acknowledgeAccess: vi.fn(),
      requestJoin: vi.fn(),
      cancelJoinRequest: vi.fn(),
      requestPinResetByName: vi.fn(),
      setNewPin: vi.fn(),
    },
  }
})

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

const SIGN_IN = 'Sign in'
const SIGN_UP = 'Sign up'

/** From the welcome view to one of the two forms. */
async function choose(user: ReturnType<typeof userEvent.setup>, choice: string) {
  await user.click(await screen.findByRole('button', { name: choice }))
}

/** Sign in: pick Sign in, type a name, then Next. */
async function logIn(user: ReturnType<typeof userEvent.setup>, name: string) {
  await choose(user, SIGN_IN)
  await user.type(await screen.findByRole('textbox', { name: 'Your name' }), name)
  await user.click(screen.getByRole('button', { name: 'Next' }))
}

async function typePin(user: ReturnType<typeof userEvent.setup>, pin: string) {
  for (const digit of pin) await user.click(screen.getByRole('button', { name: digit }))
}

beforeEach(() => {
  vi.mocked(api.ensureSession).mockResolvedValue(undefined)
  vi.mocked(api.hasSession).mockResolvedValue(true)
  vi.mocked(api.myPlayerId).mockResolvedValue(null)
  vi.mocked(api.getMyAccess).mockResolvedValue(NOBODY)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Sign in screen', () => {
  it('AUTH-01 AUTH-29 opens on a welcome with two choices, and lists nobody', async () => {
    const user = renderSignIn()
    expect(await screen.findByRole('heading', { name: 'Our box cricket, sorted' })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull() // nothing is chosen for them
    await choose(user, SIGN_UP)
    expect(screen.getByRole('heading', { name: 'Sign up' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    await choose(user, SIGN_IN)
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(api.listPlayers).not.toHaveBeenCalled()
  })

  it('AUTH-03 AUTH-26 Sign in: the typed name, then its PIN', async () => {
    vi.mocked(api.signIn).mockResolvedValue(OK)
    const user = renderSignIn()
    await choose(user, SIGN_IN)
    await user.click(await screen.findByRole('button', { name: 'Next' }))
    expect(screen.getByRole('alert').textContent).toBe('Enter your name.')
    await user.type(screen.getByRole('textbox', { name: 'Your name' }), ' Rohan ')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Rohan' })).toBeTruthy()
    expect(screen.getByText('Enter your PIN')).toBeTruthy()
    await typePin(user, '0000')
    expect(api.signIn).toHaveBeenCalledWith('Rohan', '0000')
  })

  it('AUTH-26 a wrong name or PIN says only that they don’t match, and clears the dots', async () => {
    vi.mocked(api.signIn).mockResolvedValue({ ok: false, error: 'BAD_PIN', tries_left: null })
    const user = renderSignIn()
    await logIn(user, 'Rohann')
    await typePin(user, '1111')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That name and PIN don’t match. Try again.',
    )
    expect(screen.getByRole('img', { name: '0 of 4 digits entered' })).toBeTruthy()
  })

  it('AUTH-30 after a wrong name or PIN, Sign in offers Sign up', async () => {
    vi.mocked(api.signIn).mockResolvedValue({ ok: false, error: 'BAD_PIN', tries_left: null })
    const user = renderSignIn()
    await logIn(user, 'Rahul')
    expect(screen.queryByRole('button', { name: 'New here? Sign up' })).toBeNull()
    await typePin(user, '1111')
    await user.click(await screen.findByRole('button', { name: 'New here? Sign up' }))
    expect(screen.getByRole('heading', { name: 'Sign up' })).toBeTruthy()
  })

  it('AUTH-05 a locked name says to try again in an hour', async () => {
    vi.mocked(api.signIn).mockResolvedValue({ ok: false, error: 'PIN_LOCKED', tries_left: 0 })
    const user = renderSignIn()
    await logIn(user, 'Rohan')
    await typePin(user, '0000')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many tries. Try again in an hour.',
    )
  })

  it('typing digits on a keyboard fills the PIN', async () => {
    vi.mocked(api.signIn).mockResolvedValue(OK)
    const user = renderSignIn()
    await logIn(user, 'Rohan')
    await user.keyboard('12{Backspace}34')
    expect(screen.getByRole('img', { name: '3 of 4 digits entered' })).toBeTruthy()
    await user.keyboard('5')
    expect(api.signIn).toHaveBeenCalledWith('Rohan', '1345')
  })

  it('AUTH-12 names follow the database rule', () => {
    expect(cleanName('  Rahul   K ')).toBe('Rahul K')
    expect(cleanName("D'Souza-Rao")).toBe("D'Souza-Rao")
    expect(cleanName('A')).toBeNull()
    expect(cleanName('R2D2')).toBeNull()
    expect(cleanName('a'.repeat(21))).toBeNull()
  })

  it('AUTH-11 Sign up: name, PIN twice, then the request is sent', async () => {
    vi.mocked(api.requestJoin).mockResolvedValue(undefined)
    const user = renderSignIn()
    await choose(user, SIGN_UP)
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('alert').textContent).toContain('Use 2–20 letters')

    await user.type(screen.getByRole('textbox', { name: 'Your name' }), ' Rahul ')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Choose a PIN' }))
    expect(screen.getByText('Choose a 4-digit PIN')).toBeTruthy()
    await typePin(user, '4821')
    await typePin(user, '4822')
    expect(screen.getByRole('alert').textContent).toBe('Those PINs don’t match. Choose again.')
    await typePin(user, '4821')
    await typePin(user, '4821')
    expect(api.requestJoin).toHaveBeenCalledWith('Rahul', '4821', 'player')
  })

  it('PROF-11 sign-up asks how you take part, Player first, and sends the choice', async () => {
    vi.mocked(api.requestJoin).mockResolvedValue(undefined)
    const user = renderSignIn()
    await choose(user, SIGN_UP)
    await user.type(screen.getByRole('textbox', { name: 'Your name' }), 'Rahul')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'How will you take part?' })).toBeTruthy()
    expect(screen.getByText('You can change this later under Me.')).toBeTruthy()
    const player = screen.getByRole('radio', { name: /^Player/ }) as HTMLInputElement
    const spectator = screen.getByRole('radio', { name: /^Spectator/ }) as HTMLInputElement
    expect(player.checked).toBe(true)
    await user.click(spectator)
    // Back to the PIN and back again keeps the choice.
    await user.click(screen.getByRole('button', { name: 'Choose a PIN' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect((screen.getByRole('radio', { name: /^Spectator/ }) as HTMLInputElement).checked).toBe(
      true,
    )
    await user.click(screen.getByRole('button', { name: 'Choose a PIN' }))
    await typePin(user, '4821')
    await typePin(user, '4821')
    expect(api.requestJoin).toHaveBeenCalledWith('Rahul', '4821', 'spectator')
  })

  it('PROF-11 the waiting screen says you asked to watch', async () => {
    vi.mocked(api.getMyAccess).mockResolvedValue({
      ...NOBODY,
      state: 'pending',
      display_name: 'Rahul',
      kind: 'spectator',
    })
    renderSignIn()
    expect(await screen.findByText('Requested as Rahul, a spectator.')).toBeTruthy()
  })

  it('AUTH-12 a taken name sends the newcomer back to choose another', async () => {
    vi.mocked(api.requestJoin).mockRejectedValue(new RpcError('NAME_TAKEN'))
    const user = renderSignIn()
    await choose(user, SIGN_UP)
    await user.type(screen.getByRole('textbox', { name: 'Your name' }), 'Rohan')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Choose a PIN' }))
    await typePin(user, '4821')
    await typePin(user, '4821')
    expect(await screen.findByRole('heading', { name: 'Sign up' })).toBeTruthy()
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
    expect(screen.getByText('Requested as Rahul, a player.')).toBeTruthy()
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
    await user.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(api.acknowledgeAccess).toHaveBeenCalled()
    expect(await screen.findByRole('heading', { name: 'Our box cricket, sorted' })).toBeTruthy()
  })

  it('AUTH-19 Forgot PIN shows the code to keep, then the pending request', async () => {
    vi.mocked(api.requestPinResetByName).mockImplementation(async () => {
      vi.mocked(api.getMyAccess).mockResolvedValue({
        ...NOBODY,
        reset: { player_id: 'p-rohan', display_name: 'Rohan', state: 'pending' },
      })
      return { code: '482913', player_id: 'p-rohan', display_name: 'Rohan' }
    })
    const user = renderSignIn()
    await logIn(user, 'rohan')
    await user.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    expect(await screen.findByRole('heading', { name: 'Request sent' })).toBeTruthy()
    expect(screen.getByText('482 913')).toBeTruthy()
    expect(api.requestPinResetByName).toHaveBeenCalledWith('rohan')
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
    expect(await screen.findByText('Choose a new PIN')).toBeTruthy()
    await typePin(user, '5555')
    await typePin(user, '5555')
    expect(api.setNewPin).toHaveBeenCalledWith('p-rohan', '5555', null)
  })

  it('AUTH-19 another browser enters the code; a wrong code says so', async () => {
    vi.mocked(api.requestPinResetByName).mockResolvedValue({
      code: null,
      player_id: 'p-rohan',
      display_name: 'Rohan',
    })
    vi.mocked(api.setNewPin).mockResolvedValue({ ok: false, error: 'BAD_CODE', tries_left: 4 })
    const user = renderSignIn()
    await logIn(user, 'Rohan')
    await user.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    await user.type(await screen.findByRole('textbox', { name: '6-digit code' }), '111 111')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await typePin(user, '5555')
    await typePin(user, '5555')
    expect(api.setNewPin).toHaveBeenCalledWith('p-rohan', '5555', '111111')
    expect((await screen.findByRole('alert')).textContent).toBe(
      'That code doesn’t match. 4 tries left.',
    )
  })

  it('AUTH-28 Forgot PIN for a name nobody has says so', async () => {
    vi.mocked(api.requestPinResetByName).mockRejectedValue(new RpcError('NOT_ON_ROSTER'))
    const user = renderSignIn()
    await logIn(user, 'Nobody')
    await user.click(screen.getByRole('button', { name: 'Forgot PIN?' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Name not found. Check the spelling.',
    )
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
