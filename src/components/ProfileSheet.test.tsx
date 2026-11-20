// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, RpcError, type Access, type Player, type PlayerStats } from '../lib/api.ts'
import { cropToBlob } from '../lib/avatar.ts'
import { errorMessage } from '../lib/errors.ts'
import Me from '../routes/Me.tsx'

// Your profile (Task 48): Me → the player card → one sheet for photo, name and player or
// spectator. A fake backend that remembers what the sheet changed, so the screen can show it.

vi.mock('../lib/api.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api.ts')>()
  return {
    RpcError: real.RpcError,
    avatarUrl: (id: string, v: number | null | undefined) =>
      v === null || v === undefined ? null : `https://photos.test/${id}.webp?v=${v}`,
    api: {
      hasSession: vi.fn(),
      getMyAccess: vi.fn(),
      myPlayerId: vi.fn(),
      getPublicConfig: vi.fn(),
      listPlayers: vi.fn(),
      listUpcomingMatches: vi.fn(),
      getPlayerStats: vi.fn(),
      getProfile: vi.fn(),
      setDisplayName: vi.fn(),
      setMyKind: vi.fn(),
      uploadAvatar: vi.fn(),
      removeAvatar: vi.fn(),
      signOut: vi.fn(),
    },
  }
})

// jsdom can't decode pictures or draw on a canvas: the picked file becomes a fake 800×600 image
// and the crop a fake WebP (src/lib/avatar.test.ts checks the real drawing).
vi.mock('../lib/avatar.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/avatar.ts')>()
  return {
    ...real,
    loadImage: vi.fn(async () => ({ src: 'blob:photo', naturalWidth: 800, naturalHeight: 600 })),
    cropToBlob: vi.fn(async () => new Blob(['webp'], { type: 'image/webp' })),
  }
})

const ME = 'p-Aman'
let state: { name: string; kind: 'player' | 'spectator'; photo: number | null }

const STATS: PlayerStats = {
  player_id: ME,
  display_name: 'Aman',
  played: 2,
  won: 1,
  lost: 1,
  tied: 0,
  batting: {
    innings: 2,
    runs: 30,
    balls: 20,
    fours: 2,
    sixes: 1,
    outs: 2,
    highest: 20,
    average: 15,
    strike_rate: 150,
  },
  bowling: { balls: 12, runs: 20, wickets: 1, economy: 10, best: { wickets: 1, runs: 8 } },
  fielding: { catches: 0, run_outs: 0, stumpings: 0 },
  history: [],
}

/** A proposed match on Friday with Aman and five others in. */
const UPCOMING = [
  {
    match: {
      id: 'm1',
      proposed_by: 'p-Priya',
      starts_at: '2026-11-20T13:30:00Z',
      venue: 'Box',
      status: 'proposed' as const,
      captain_a: null,
      captain_b: null,
      started_at: null,
      over_at: null,
    },
    participants: [ME, 'p1', 'p2', 'p3', 'p4', 'p5'].map((player_id) => ({
      match_id: 'm1',
      player_id,
      team: null,
      joined_at: '2026-11-19T10:00:00Z',
      left_at: null,
    })),
  },
]

function renderMe() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/me']}>
        <Me />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

async function openProfile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Edit your profile' }))
  return screen.getByRole('dialog', { name: 'Your profile' })
}

/** The tag under the name on the card (the sheet is closed, so it's the only one). */
const cardTag = (text: string) => screen.queryByText(text, { selector: 'h1 + span > span' })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
})

beforeEach(() => {
  state = { name: 'Aman', kind: 'player', photo: null }
  vi.mocked(api.hasSession).mockResolvedValue(true)
  vi.mocked(api.myPlayerId).mockResolvedValue(ME)
  vi.mocked(api.getPublicConfig).mockResolvedValue({
    season0_reveal_at: null,
    min_players: 6,
    ratings_enabled: false,
  })
  vi.mocked(api.getMyAccess).mockImplementation(async (): Promise<Access> => ({
    state: 'player',
    display_name: state.name,
    is_admin: false,
    reset: null,
    kind: state.kind,
    played: 2,
  }))
  vi.mocked(api.listPlayers).mockImplementation(async (): Promise<Player[]> => [
    { id: ME, display_name: state.name, kind: state.kind, avatar_version: state.photo },
  ])
  vi.mocked(api.listUpcomingMatches).mockResolvedValue(UPCOMING)
  vi.mocked(api.getPlayerStats).mockImplementation(async () => ({
    ...STATS,
    display_name: state.name,
  }))
  vi.mocked(api.setDisplayName).mockImplementation(async (name: string) => {
    if (name.toLowerCase() === 'priya') throw new RpcError('NAME_TAKEN')
    state.name = name
  })
  vi.mocked(api.setMyKind).mockImplementation(async (kind) => {
    state.kind = kind
    return { left: kind === 'spectator' ? 1 : 0 }
  })
  vi.mocked(api.uploadAvatar).mockImplementation(async () => {
    state.photo = (state.photo ?? 0) + 1
    return state.photo
  })
  vi.mocked(api.removeAvatar).mockImplementation(async () => {
    state.photo = null
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Your profile', () => {
  it('PROF-09 rename, a taken name, and switching to spectator (asked in the sheet) and back', async () => {
    const user = renderMe()
    expect(await screen.findByRole('heading', { level: 1, name: 'Aman' })).toBeTruthy()
    // Settings keep only Match alerts (hidden where push isn't available) and Sign out.
    expect(screen.queryByText(/Your name|Taking part/)).toBeNull()
    expect(cardTag('Player')).toBeTruthy()

    let sheet = await openProfile(user)
    await user.click(within(sheet).getByRole('button', { name: /^Name/ }))
    const field = within(sheet).getByRole('textbox', { name: 'Your name' })
    await user.clear(field)
    await user.type(field, '  Aman  K ')
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(api.setDisplayName).toHaveBeenCalledWith('Aman K')
    // Back on Your profile, with the new name; the sheet stayed open.
    expect(await within(sheet).findByRole('heading', { name: 'Your profile' })).toBeTruthy()
    expect(await within(sheet).findByRole('button', { name: /^Name\s*Aman K/ })).toBeTruthy()

    await user.click(within(sheet).getByRole('button', { name: /^Name/ }))
    await user.clear(within(sheet).getByRole('textbox', { name: 'Your name' }))
    await user.type(within(sheet).getByRole('textbox', { name: 'Your name' }), 'Priya')
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect((await within(sheet).findByRole('alert')).textContent).toBe(
      errorMessage(new RpcError('NAME_TAKEN')),
    )
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }))

    // Spectator asks first, inside the sheet, naming the match you'd leave.
    await user.click(within(sheet).getByRole('button', { name: 'Spectator' }))
    let confirm = within(sheet).getByRole('group', { name: 'Switch to spectator' })
    expect(confirm.textContent).toContain('Watch instead of play? You won’t be picked.')
    expect(confirm.textContent).toMatch(/You’ll leave .+ \(6 in, goes to 5\)\./)
    await user.click(within(confirm).getByRole('button', { name: 'Keep playing' }))
    expect(within(sheet).queryByRole('group', { name: 'Switch to spectator' })).toBeNull()
    expect(api.setMyKind).not.toHaveBeenCalled()

    await user.click(within(sheet).getByRole('button', { name: 'Spectator' }))
    confirm = within(sheet).getByRole('group', { name: 'Switch to spectator' })
    await user.click(within(confirm).getByRole('button', { name: 'Switch' }))
    expect(api.setMyKind).toHaveBeenCalledWith('spectator')
    expect(
      (await within(sheet).findByRole('button', { name: 'Spectator' })).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true')
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Spectator', { selector: 'h1 + span > span' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Aman K' })).toBeTruthy()

    // Back to player: no question this time.
    sheet = await openProfile(user)
    await user.click(within(sheet).getByRole('button', { name: 'Player' }))
    expect(api.setMyKind).toHaveBeenLastCalledWith('player')
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Player', { selector: 'h1 + span > span' })).toBeTruthy()
    expect(cardTag('Spectator')).toBeNull()
  })

  it('PROF-10 pick a photo, fit it, save; then remove it', async () => {
    const user = renderMe()
    let sheet = await openProfile(user)
    await user.click(within(sheet).getByRole('button', { name: /^Photo\s*Add/ }))
    expect(within(sheet).getByRole('heading', { name: 'Your photo' })).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true)

    const file = new File(['jpeg'], 'me.jpg', { type: 'image/jpeg' })
    await user.upload(within(sheet).getByLabelText('Upload a photo'), file)
    // Fit it: zoom in, then move it a step right with the keyboard (drag does the same).
    const zoom = await within(sheet).findByRole('slider', { name: 'Zoom' })
    fireEvent.change(zoom, { target: { value: '2' } })
    const crop = within(sheet).getByRole('group', { name: /Photo position/ })
    fireEvent.keyDown(crop, { key: 'ArrowRight' })
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))

    expect(cropToBlob).toHaveBeenCalledWith(expect.objectContaining({ naturalWidth: 800 }), {
      z: 2,
      x: 0.05,
      y: 0,
    })
    expect(api.uploadAvatar).toHaveBeenCalledWith(ME, expect.any(Blob))
    expect(vi.mocked(api.uploadAvatar).mock.calls[0][1].type).toBe('image/webp')
    // Back on Your profile; the circle now shows the photo.
    expect(await within(sheet).findByRole('button', { name: /^Photo\s*Change/ })).toBeTruthy()
    expect(sheet.querySelector('img[src="https://photos.test/p-Aman.webp?v=1"]')).toBeTruthy()

    await user.click(within(sheet).getByRole('button', { name: /^Photo/ }))
    await user.click(within(sheet).getByRole('button', { name: 'Remove photo' }))
    expect(api.removeAvatar).toHaveBeenCalledWith(ME)
    sheet = screen.getByRole('dialog', { name: 'Your profile' })
    expect(await within(sheet).findByRole('button', { name: /^Photo\s*Add/ })).toBeTruthy()
    expect(sheet.querySelector('img')).toBeNull()
  })
})
