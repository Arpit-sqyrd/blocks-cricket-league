// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type Match, type Participant } from '../lib/api.ts'
import { enablePush, markAlertsOffered, shouldOfferAlerts } from '../lib/push.ts'
import { routes } from '../routes.tsx'
import MatchScreen from './Match.tsx'
import Propose from './Propose.tsx'

vi.mock('../lib/api.ts', () => ({
  RpcError: class RpcError extends Error {
    readonly code: string
    constructor(code: string) {
      super(code)
      this.code = code
    }
  },
  api: {
    getMatch: vi.fn(),
    getScore: vi.fn(),
    joinMatch: vi.fn(),
    leaveMatch: vi.fn(),
    cancelMatch: vi.fn(),
    proposeMatch: vi.fn(),
    getPendingRating: vi.fn(),
    getTeamBalance: vi.fn(),
    suggestCaptains: vi.fn(),
    makeTeams: vi.fn(),
    movePlayer: vi.fn(),
    pickPlayer: vi.fn(),
    undoPick: vi.fn(),
    startMatch: vi.fn(),
    undoStart: vi.fn(),
    markOver: vi.fn(),
    playAgain: vi.fn(),
    listPlayers: vi.fn(),
    ensureSession: vi.fn(),
    hasSession: vi.fn(async () => true),
  },
}))

vi.mock('../lib/push.ts', () => ({
  shouldOfferAlerts: vi.fn(() => false),
  markAlertsOffered: vi.fn(),
  enablePush: vi.fn(),
}))

const NAMES = [
  'Aman',
  'Priya',
  'Isha',
  'Sachin',
  'Neha',
  'Karan',
  'Rohan',
  'Meera',
  'Vikram',
  'Arjun',
  'Dev',
  'Kabir',
]
const id = (n: string) => `p-${n}`
const ME: Me = {
  id: id('Sachin'),
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 6 },
}

const MATCH: Match = {
  id: 'm1',
  proposed_by: id('Karan'),
  starts_at: '2026-11-14T01:30:00Z',
  venue: 'Ground 2',
  status: 'proposed',
  captain_a: null,
  captain_b: null,
  started_at: null,
  over_at: null,
}
const player = (n: string, team: 'A' | 'B' | null = null, left = false): Participant => ({
  match_id: 'm1',
  player_id: id(n),
  team,
  joined_at: '2026-11-14T00:00:00Z',
  left_at: left ? 'x' : null,
})
// Sachin (you) and Rohan on A with captain Aman; Priya captains B with Neha, Isha, Karan.
const TEAMS = [
  player('Aman', 'A'),
  player('Sachin', 'A'),
  player('Rohan', 'A'),
  player('Priya', 'B'),
  player('Neha', 'B'),
  player('Isha', 'B'),
  player('Karan', 'B'),
]
const TEAMS_SET: Match = {
  ...MATCH,
  status: 'teams_set',
  captain_a: id('Aman'),
  captain_b: id('Priya'),
}
const BALANCE = {
  a: { bat: 7.1, bowl: 6.9, field: 7.0 },
  b: { bat: 7.0, bowl: 7.2, field: 6.8 },
  gap: 0.6,
  evenness: 91,
  game_of_day: 1,
  players: TEAMS.map((p) => ({ player_id: p.player_id, overall: 7.4 })),
}

function renderAt(path: string, me: Me = ME) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me)
  queryClient.setQueryData(
    playersQuery.queryKey,
    NAMES.map((n) => ({ id: id(n), display_name: n })),
  )
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/matches/new" element={<Propose />} />
          <Route path="/matches/:matchId" element={<MatchScreen />} />
          <Route path="/rate" element={<p>Rate screen</p>} />
          <Route path="/" element={<p>Home</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getScore).mockResolvedValue(null)
  vi.mocked(api.getMatch).mockResolvedValue({
    match: MATCH,
    participants: [
      player('Karan'),
      player('Aman'),
      player('Priya'),
      player('Sachin'),
      player('Kabir', null, true),
    ],
  })
  vi.mocked(api.getTeamBalance).mockResolvedValue(BALANCE)
  vi.mocked(api.suggestCaptains).mockResolvedValue([
    { captain_a: id('Aman'), captain_b: id('Priya') },
    { captain_a: id('Neha'), captain_b: id('Rohan') },
  ])
  vi.mocked(api.movePlayer).mockResolvedValue(BALANCE)
  for (const fn of [
    api.joinMatch,
    api.leaveMatch,
    api.cancelMatch,
    api.makeTeams,
    api.startMatch,
    api.undoStart,
    api.markOver,
    api.pickPlayer,
    api.undoPick,
  ]) {
    vi.mocked(fn).mockResolvedValue(undefined)
  }
  vi.mocked(api.getPendingRating).mockResolvedValue(null)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('Match screen: who’s in', () => {
  it('MR-10 shows who’s in and how many more until teams can be made', async () => {
    renderAt('/matches/m1')
    expect(await screen.findByText('Proposed by Karan')).toBeTruthy()
    expect(screen.getByText('2 more to make teams')).toBeTruthy()
    expect(screen.getByText('1 can’t make it')).toBeTruthy()
    expect(screen.getByText('Sachin (you)')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Make teams' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('MR-10 from 6 in, anyone in the match makes teams', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: NAMES.slice(0, 6).map((n) => player(n)),
    })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'Make teams' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', undefined)
  })

  it('MR-03 I’m in joins and Can’t make it leaves', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    const user = renderAt('/matches/m1')
    expect(await screen.findByText(/once 6 are in/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'I’m in' }))
    expect(api.joinMatch).toHaveBeenCalledWith('m1')
    await user.click(screen.getByRole('button', { name: 'Can’t make it' }))
    expect(api.leaveMatch).toHaveBeenCalledWith('m1')
  })

  it('MR-03 your answer shows as a state: You’re in is pressed, Can’t make it is not', async () => {
    renderAt('/matches/m1')
    const mine = await screen.findByRole('button', { name: 'You’re in' })
    expect(mine.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('button', { name: 'I’m in' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Can’t make it' }).getAttribute('aria-pressed')).toBe(
      'false',
    )
  })

  it('UX-06 the first join offers match alerts once; Turn on subscribes', async () => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.open = false
      this.dispatchEvent(new Event('close'))
    }
    vi.mocked(shouldOfferAlerts).mockReturnValue(true)
    vi.mocked(enablePush).mockResolvedValue(true)
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    const sheet = await screen.findByRole('dialog', { name: 'Turn on match alerts?' })
    expect(markAlertsOffered).toHaveBeenCalled()
    await user.click(within(sheet).getByRole('button', { name: 'Turn on' }))
    expect(enablePush).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('UX-06 once offered, joining asks nothing', async () => {
    vi.mocked(shouldOfferAlerts).mockReturnValue(false)
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    expect(api.joinMatch).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('RATE-16 a pending player’s I’m in goes to Rate first', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    vi.mocked(api.getPendingRating).mockResolvedValue({
      match_id: 'old',
      remaining: 3,
      games: 1,
      gate: 'soft',
      day_games: 1,
      game_number: 1,
    })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    expect(await screen.findByText('Rate screen')).toBeTruthy()
    expect(api.joinMatch).not.toHaveBeenCalled()
  })

  it('MR-09 the proposer can cancel after confirming; nobody else sees it', async () => {
    const user = renderAt('/matches/m1', { ...ME, id: id('Karan'), name: 'Karan' })
    await user.click(await screen.findByRole('button', { name: 'Cancel match' }))
    expect(api.cancelMatch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }))
    expect(api.cancelMatch).toHaveBeenCalledWith('m1')
    cleanup()
    renderAt('/matches/m1')
    await screen.findByText('2 more to make teams')
    expect(screen.queryByRole('button', { name: 'Cancel match' })).toBeNull()
  })

  it('shows the server’s reason when joining fails', async () => {
    const { RpcError } = await import('../lib/api.ts')
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    vi.mocked(api.joinMatch).mockRejectedValue(new RpcError('MATCH_NOT_JOINABLE'))
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Joining has closed for this match.',
    )
  })
})

describe('Match screen: teams', () => {
  beforeEach(() => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: TEAMS_SET, participants: TEAMS })
  })

  it('TEAM-11 shows the captains, the suggestions, the two sides and the balance', async () => {
    renderAt('/matches/m1')
    expect(await screen.findByText('Captains · Aman v Priya')).toBeTruthy()
    const current = await screen.findByRole('button', { name: 'Aman v Priya' })
    expect(current.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Neha v Rohan' })).toBeTruthy()
    expect(await screen.findByText('91% even')).toBeTruthy()
    expect(screen.getByText('3 v 4')).toBeTruthy()
    // Captains aren't buttons; everyone else is.
    expect(screen.queryByRole('button', { name: /^AAman/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Rohan.*move to Team Priya/ })).toBeTruthy()
    expect(screen.getAllByText('7.4').length).toBe(TEAMS.length)
  })

  it('TEAM-11 tapping a player moves them; a chip remakes teams with that pair', async () => {
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: /Neha.*move to Team Aman/ }))
    expect(api.movePlayer).toHaveBeenCalledWith('m1', id('Neha'))
    await user.click(await screen.findByRole('button', { name: 'Neha v Rohan' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', {
      captain_a: id('Neha'),
      captain_b: id('Rohan'),
    })
  })

  it('TEAM-05 Pick any 2 makes the chosen pair captains', async () => {
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'Pick any 2' }))
    const picker = screen.getByText('Pick 2 captains (0 of 2)').parentElement!
    await user.click(within(picker).getByRole('button', { name: 'Isha' }))
    await user.click(within(picker).getByRole('button', { name: 'Karan' }))
    expect(
      (within(picker).getByRole('button', { name: 'Neha' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Make them captains' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', {
      captain_a: id('Isha'),
      captain_b: id('Karan'),
    })
  })

  it('LIFE-19 Start match asks first, then starts', async () => {
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'Start match' }))
    expect(screen.getByText('Start with 7 players? Teams can’t change after this.')).toBeTruthy()
    expect(api.startMatch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Start' }))
    expect(api.startMatch).toHaveBeenCalledWith('m1')
  })

  it('MR-08 below 6 in, Start is disabled with how many more', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: TEAMS_SET,
      participants: TEAMS.slice(0, 5),
    })
    renderAt('/matches/m1')
    expect(await screen.findByText('1 more to start')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Start match' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('a player not in the match sees the teams but can’t change them', async () => {
    renderAt('/matches/m1', { ...ME, id: id('Dev'), name: 'Dev' })
    expect(await screen.findByText('Rohan')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /move to Team/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start match' })).toBeNull()
    expect(screen.getByRole('button', { name: 'I’m in' })).toBeTruthy()
  })
})

describe('Match screen: live and over', () => {
  it('LIFE-19 STAT-08 live shows End match and Undo start; End match only confirms, nobody picks a winner', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-14T01:31:00Z'))
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, status: 'live', started_at: '2026-11-14T01:30:00Z' },
      participants: TEAMS,
    })
    const user = renderAt('/matches/m1')
    expect(await screen.findByText('Match on', { selector: 'p' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Undo start · 4:00' }))
    expect(api.undoStart).toHaveBeenCalledWith('m1')
    await user.click(screen.getByRole('button', { name: 'End match' }))
    const confirm = screen.getByRole('group', { name: 'End the match' })
    expect(within(confirm).getByText(/^Is the match over\?/)).toBeTruthy()
    for (const name of ['Team Aman', 'Team Priya', 'Tie', 'Skip']) {
      expect(within(confirm).queryByRole('button', { name })).toBeNull()
    }
    await user.click(within(confirm).getByRole('button', { name: 'End match' }))
    expect(api.markOver).toHaveBeenCalledWith('m1')
  })

  it('STAT-08 an unscored match that is over shows "No score kept" and no result', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: {
        ...TEAMS_SET,
        status: 'over',
        started_at: '2020-01-01T00:00:00Z',
        over_at: '2020-01-01T01:00:00Z',
      },
      participants: TEAMS,
    })
    renderAt('/matches/m1')
    expect(await screen.findByText('No score kept')).toBeTruthy()
    expect(screen.queryByText(/ won$|^Tied$/)).toBeNull()
  })

  it('LIFE-19 no Undo start after 5 minutes', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, status: 'live', started_at: '2020-01-01T00:00:00Z' },
      participants: TEAMS,
    })
    renderAt('/matches/m1')
    expect(await screen.findByRole('button', { name: 'End match' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Undo start/ })).toBeNull()
  })

  it('LIFE-18 over: rate, and Play again with the same teams opens match 2', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, status: 'over', over_at: new Date().toISOString() },
      participants: TEAMS,
    })
    vi.mocked(api.playAgain).mockResolvedValue('m2')
    const user = renderAt('/matches/m1')
    expect(await screen.findByRole('link', { name: /Rate your teammates/ })).toBeTruthy()
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, id: 'm2' },
      participants: TEAMS,
    })
    vi.mocked(api.getTeamBalance).mockResolvedValue({ ...BALANCE, game_of_day: 2 })
    await user.click(screen.getByRole('button', { name: 'Same teams' }))
    expect(api.playAgain).toHaveBeenCalledWith('m1', false)
    expect(await screen.findByText('Match 2 today')).toBeTruthy()
  })
})

describe('Propose form', () => {
  it('MR-11 the venue starts as Box cricket, M3M Urbana and can be changed', async () => {
    const user = renderAt('/matches/new')
    const venue = (await screen.findByLabelText('Venue')) as HTMLInputElement
    expect(venue.value).toBe('Box cricket, M3M Urbana')
    await user.clear(venue)
    await user.type(venue, 'Ground 2')
    vi.mocked(api.proposeMatch).mockResolvedValue('m9')
    await user.click(screen.getByRole('button', { name: 'Propose and join' }))
    expect(api.proposeMatch).toHaveBeenCalledWith(expect.any(String), 'Ground 2')
  })

  it('MR-13 Now and Pick a time are two choices, Now first; MR-02 an old time is refused', async () => {
    const user = renderAt('/matches/new')
    const later = await screen.findByRole('button', { name: /^Pick a time/ })
    const now = screen.getByRole('button', { name: /^Now/ })
    expect(now.getAttribute('aria-pressed')).toBe('true')
    expect(later.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByLabelText('Date')).toBeNull()
    await user.click(later)
    expect(later.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('Date')).toBeTruthy()
    await user.clear(screen.getByLabelText('Date'))
    await user.type(screen.getByLabelText('Date'), '2020-01-01')
    await user.click(screen.getByRole('button', { name: 'Propose and join' }))
    expect(screen.getByRole('alert').textContent).toBe('That time has passed. Pick a later one.')
    expect(api.proposeMatch).not.toHaveBeenCalled()
  })

  it('MR-12 Now (the default) hides the date and time, proposes for now and opens the new match', async () => {
    vi.mocked(api.proposeMatch).mockResolvedValue('m9')
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...MATCH, id: 'm9' },
      participants: [player('Sachin')],
    })
    const user = renderAt('/matches/new')
    expect((await screen.findByRole('button', { name: /^Now/ })).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.queryByLabelText('Date')).toBeNull()
    expect(screen.queryByLabelText('Time')).toBeNull()
    const before = Date.now()
    await user.click(screen.getByRole('button', { name: 'Propose and join' }))
    expect(api.proposeMatch).toHaveBeenCalledWith(expect.any(String), 'Box cricket, M3M Urbana')
    const sent = new Date(vi.mocked(api.proposeMatch).mock.calls[0][0]).getTime()
    expect(Math.abs(sent - before)).toBeLessThan(5000)
    expect(await screen.findByText('Sachin (you)')).toBeTruthy()
  })
})

describe('old links', () => {
  it.each(['/matches/m1/captains', '/matches/m1/teams', '/teams?match=m1'])(
    'UX-07 %s lands on the Match screen',
    async (path) => {
      vi.mocked(api.getMatch).mockResolvedValue({ match: TEAMS_SET, participants: TEAMS })
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      queryClient.setQueryData(meQuery.queryKey, ME)
      queryClient.setQueryData(
        playersQuery.queryKey,
        NAMES.map((n) => ({ id: id(n), display_name: n })),
      )
      const router = createMemoryRouter(routes, { initialEntries: [path] })
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      )
      expect(await screen.findByText('Captains · Aman v Priya')).toBeTruthy()
      expect(router.state.location.pathname).toBe('/matches/m1')
    },
  )
})

// Phase 6g: ratings switched off. Captains pick in turns; no balance meter, overalls or Rate.
const OFF: Me = { ...ME, config: { ...ME.config, ratings_enabled: false } }

describe('Match screen: ratings off', () => {
  it('PICK-12 mid-pick: whose pick, the named bench, both sides with counts, Undo last pick; Start waits', async () => {
    // Aman (A) won the toss and picked Sachin; Priya (B) picks next.
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'A' },
      participants: [
        player('Aman', 'A'),
        { ...player('Sachin', 'A'), picked_at: '2026-11-14T01:00:00Z' },
        player('Priya', 'B'),
        player('Rohan'),
        player('Neha'),
        player('Isha'),
      ],
    })
    const user = renderAt('/matches/m1', OFF)
    // PICK-12 the turn is the page title; the bar counts picks (captains aren't picked).
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya’s pick' })).toBeTruthy()
    expect(screen.getByText('Pick 2 of 4')).toBeTruthy()
    expect(screen.getByText('Toss: Aman picks first')).toBeTruthy()
    // PICK-12 each flag has its count; the picking side says so.
    expect(screen.getByRole('heading', { level: 2, name: 'Team Aman · 2' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Team Priya · 1 · Picking' })).toBeTruthy()
    // PICK-12 the next step is on screen but waits until everyone is picked.
    expect(screen.queryByRole('button', { name: 'Start match' })).toBeNull()
    const waiting = screen.getByRole('button', { name: 'Start match · 3 left to pick' })
    expect((waiting as HTMLButtonElement).disabled).toBe(true)
    const pool = screen.getByRole('group', { name: 'Pick teams' })
    // PICK-12 bench players show their names, not just initials.
    for (const n of ['Rohan', 'Neha', 'Isha']) expect(within(pool).getByText(n)).toBeTruthy()
    await user.click(within(pool).getByRole('button', { name: /Rohan/ }))
    expect(api.pickPlayer).toHaveBeenCalledWith('m1', id('Rohan'))
    await user.click(screen.getByRole('button', { name: 'Undo last pick' }))
    expect(api.undoPick).toHaveBeenCalledWith('m1')
  })

  it('PICK-13 everyone picked: the normal board with moves and Start', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'A' },
      participants: TEAMS,
    })
    renderAt('/matches/m1', OFF)
    expect(await screen.findByRole('button', { name: 'Start match' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Pick teams' })).toBeNull()
    expect(screen.getByRole('button', { name: /Rohan.*move to Team Priya/ })).toBeTruthy()
  })

  it('OFF-09 no balance meter, no overall numbers, and no Rate card', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: TEAMS_SET, participants: TEAMS })
    renderAt('/matches/m1', OFF)
    expect(await screen.findByRole('button', { name: 'Start match' })).toBeTruthy()
    expect(screen.queryByRole('meter')).toBeNull()
    expect(screen.queryByText('7.4')).toBeNull()

    cleanup()
    vi.mocked(api.getMatch).mockResolvedValue({
      match: {
        ...TEAMS_SET,
        status: 'over',
        started_at: '2026-11-14T01:30:00Z',
        over_at: new Date().toISOString(),
      },
      participants: TEAMS,
    })
    renderAt('/matches/m1', OFF)
    expect(await screen.findByText('Play again')).toBeTruthy()
    expect(screen.queryByText(/Rate your teammates/)).toBeNull()
  })
})
