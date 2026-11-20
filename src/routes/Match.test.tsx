// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type Innings, type Match, type Participant, type Score } from '../lib/api.ts'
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
  avatarUrl: vi.fn(() => null),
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
    swapPlayers: vi.fn(),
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
// Phase 6g: ratings switched off.
const OFF: Me = { ...ME, config: { ...ME.config, ratings_enabled: false } }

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

// jsdom has no modal dialogs: the sheets (and the alerts prompt) use these.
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
  vi.mocked(api.swapPlayers).mockResolvedValue(BALANCE)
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
    expect(await screen.findByText('Need 2 more')).toBeTruthy()
    expect(screen.queryByText(/Proposed by/)).toBeNull()
    expect(screen.getByText('Can’t make it: Kabir')).toBeTruthy()
    expect(screen.getByText('Sachin (you)')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Make teams' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('DAY-01 one switch, six balls with 5 lit, Make teams disabled, Cancel only in ⋯', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...MATCH, proposed_by: id('Sachin') },
      participants: NAMES.slice(0, 5).map((n) => player(n)),
    })
    const user = renderAt('/matches/m1')
    const answer = await screen.findByRole('group', { name: 'Your answer' })
    expect(within(answer).getByRole('button', { name: 'You’re in' })).toBeTruthy()
    expect(within(answer).getByRole('button', { name: 'Can’t make it' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '5 of 6 needed' })).toBeTruthy()
    expect(screen.getByText('Need 1 more')).toBeTruthy()
    const make = screen.getByRole('button', { name: 'Make teams' })
    expect((make as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Cancel match' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'More' }))
    const more = screen.getByRole('dialog', { name: 'More' })
    expect(within(more).getByRole('button', { name: 'Cancel match' })).toBeTruthy()
    expect(within(more).getByRole('button', { name: 'Leave match' })).toBeTruthy()
  })

  it('MR-10 from 6 in, Make teams opens the captains step without a server call', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: NAMES.slice(0, 6).map((n) => player(n)),
    })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'Make teams' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Captains' })).toBeTruthy()
    expect(api.makeTeams).not.toHaveBeenCalled()
  })

  it('MR-03 I’m in joins and Can’t make it leaves', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    const user = renderAt('/matches/m1')
    expect(await screen.findByText('Anyone who’s in can make teams.')).toBeTruthy()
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
    vi.mocked(shouldOfferAlerts).mockReturnValue(true)
    vi.mocked(enablePush).mockResolvedValue(true)
    vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: [player('Karan')] })
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'I’m in' }))
    const sheet = await screen.findByRole('dialog', { name: 'Turn on alerts?' })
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

  it('MR-09 the proposer can cancel from ⋯ after confirming; nobody else sees it', async () => {
    const user = renderAt('/matches/m1', { ...ME, id: id('Karan'), name: 'Karan' })
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('button', { name: 'Cancel match' }))
    expect(api.cancelMatch).not.toHaveBeenCalled()
    const confirm = screen.getByRole('dialog', { name: 'Cancel this match?' })
    await user.click(within(confirm).getByRole('button', { name: 'Cancel match' }))
    expect(api.cancelMatch).toHaveBeenCalledWith('m1')
    cleanup()
    const other = renderAt('/matches/m1')
    await other.click(await screen.findByRole('button', { name: 'More' }))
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

describe('Task 48: spectators and tips', () => {
  it('PROF-12 a spectator sees no I’m in or Make teams, just “You’re watching” with a link to Me', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: NAMES.filter((n) => n !== 'Sachin')
        .slice(0, 6)
        .map((n) => player(n)),
    })
    renderAt('/matches/m1', { ...ME, kind: 'spectator' })
    expect(await screen.findByText('You’re watching')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Switch under Me' }).getAttribute('href')).toBe('/me')
    expect(screen.queryByRole('group', { name: 'Your answer' })).toBeNull()
    expect(screen.queryByRole('button', { name: /I’m in|Can’t make it/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Make teams' })).toBeNull()
    expect(screen.queryByText('Anyone who’s in can make teams.')).toBeNull()
  })

  it('PROF-12 a spectator watching teams being picked can’t pick, start or join', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'A' },
      participants: [
        player('Aman', 'A'),
        { ...player('Rohan', 'A'), picked_at: '2026-11-14T01:00:00Z' },
        player('Priya', 'B'),
        player('Neha'),
      ],
    })
    renderAt('/matches/m1', { ...OFF, kind: 'spectator' })
    const pool = await screen.findByRole('group', { name: 'Pick teams' })
    expect(within(pool).queryByRole('button')).toBeNull()
    expect(screen.getByText('You’re watching')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'I’m in' })).toBeNull()
  })

  it('PROF-12 a spectator on a live match sees the score card but no End match', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, status: 'live', started_at: new Date().toISOString() },
      participants: TEAMS,
    })
    renderAt('/matches/m1', { ...ME, id: id('Dev'), name: 'Dev', kind: 'spectator' })
    expect(await screen.findByRole('heading', { level: 2, name: 'Team Aman 3' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'End match' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Score this match' })).toBeNull()
  })

  it('DAY-08 tips show until your 2nd match, then step aside', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: NAMES.slice(0, 6).map((n) => player(n)),
    })
    let user = renderAt('/matches/m1', { ...OFF, played: 1 })
    expect(await screen.findByText('Anyone who’s in can make teams.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Make teams' }))
    expect(screen.getByText('Step 1 of 3')).toBeTruthy()
    expect(await screen.findByText('Suggested from who’s captained least lately.')).toBeTruthy()

    cleanup()
    user = renderAt('/matches/m1', { ...OFF, played: 2 })
    await screen.findByRole('button', { name: 'Make teams' })
    expect(screen.queryByText('Anyone who’s in can make teams.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Make teams' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Captains' })).toBeTruthy()
    expect(screen.queryByText('Step 1 of 3')).toBeNull()
    expect(screen.queryByText('Suggested from who’s captained least lately.')).toBeNull()
  })

  it('DAY-08 the toss step text and the undo note are tips too', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'B' },
      participants: [player('Aman', 'A'), player('Priya', 'B'), player('Sachin'), player('Rohan')],
    })
    renderAt('/matches/m1', { ...OFF, played: 3 })
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya picks first' })).toBeTruthy()
    expect(screen.queryByText('Step 2 of 3')).toBeNull()
  })
})

describe('Match screen: captains', () => {
  beforeEach(() => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: NAMES.slice(0, 6).map((n) => player(n)),
    })
  })

  it('DAY-02 captains step: the suggested pair; choosing greys out others at two; Toss calls make_teams', async () => {
    const user = renderAt('/matches/m1', OFF)
    await user.click(await screen.findByRole('button', { name: 'Make teams' }))
    expect(screen.getByText('Step 1 of 3')).toBeTruthy()
    expect(await screen.findByText('Aman')).toBeTruthy()
    expect(screen.getByText('Priya')).toBeTruthy()
    expect(api.suggestCaptains).toHaveBeenCalledWith('m1')

    expect(screen.getByText('Suggested from who’s captained least lately.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Change captains' }))
    const sheet = screen.getByRole('dialog', { name: 'Choose two captains' })
    expect(within(sheet).getByText('2 of 2 · tap one to change')).toBeTruthy()
    const neha = within(sheet).getByRole('button', { name: 'Neha' }) as HTMLButtonElement
    expect(neha.disabled).toBe(true)
    expect(within(sheet).getByRole('button', { name: 'Aman' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    await user.click(within(sheet).getByRole('button', { name: 'Aman' }))
    expect(neha.disabled).toBe(false)
    await user.click(neha)
    await user.click(within(sheet).getByRole('button', { name: 'Set captains' }))
    expect(api.makeTeams).not.toHaveBeenCalled()
    expect(screen.getByText('Neha')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Toss for first pick' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', {
      captain_a: id('Priya'),
      captain_b: id('Neha'),
    })
  })

  it('TEAM-01 with ratings on the captains step makes balanced teams straight away', async () => {
    const user = renderAt('/matches/m1')
    await user.click(await screen.findByRole('button', { name: 'Make teams' }))
    expect(screen.queryByText('Step 1 of 3')).toBeNull()
    await screen.findByText('Priya')
    await user.click(screen.getByRole('button', { name: 'Make teams' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', {
      captain_a: id('Aman'),
      captain_b: id('Priya'),
    })
  })
})

describe('Match screen: teams', () => {
  beforeEach(() => {
    vi.mocked(api.getMatch).mockResolvedValue({ match: TEAMS_SET, participants: TEAMS })
  })

  it('DAY-04 Teams are set: two columns; Swap Players swaps one from each side; Start asks in a sheet', async () => {
    const user = renderAt('/matches/m1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Teams are set' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Team Aman 3' })).toBeTruthy()
    // DAY-09: no visible "(you)" in the columns; the gold ring marks you.
    expect(screen.queryByText('Sachin (you)')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Team Priya 4' })).toBeTruthy()
    // No tap-to-move: rows aren't buttons until Swap Players.
    expect(screen.queryByRole('button', { name: /Rohan/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Swap Players' }))
    expect(screen.getByText('Tap one from each side')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Start match' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    // Captains can't be swapped.
    expect(screen.queryByRole('button', { name: /^Aman/ })).toBeNull()
    const rohan = screen.getByRole('button', { name: 'Rohan' })
    await user.click(rohan)
    expect(rohan.getAttribute('aria-pressed')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Neha' }))
    expect(api.swapPlayers).toHaveBeenCalledWith('m1', id('Rohan'), id('Neha'))
    expect(api.movePlayer).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Done swapping' }))
    await user.click(screen.getByRole('button', { name: 'Start match' }))
    const sheet = screen.getByRole('dialog', { name: 'Start the match?' })
    expect(within(sheet).getByText('3 v 4. Teams lock after this.')).toBeTruthy()
    expect(api.startMatch).not.toHaveBeenCalled()
    await user.click(within(sheet).getByRole('button', { name: 'Start' }))
    expect(api.startMatch).toHaveBeenCalledWith('m1')
  })

  it('TEAM-11 ratings on: the balance meter, captains marked C; Change captains remakes teams', async () => {
    const user = renderAt('/matches/m1')
    expect(await screen.findByText('91% even')).toBeTruthy()
    expect(screen.getAllByText('C').length).toBe(2)
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('button', { name: 'Change captains' }))
    const sheet = screen.getByRole('dialog', { name: 'Choose two captains' })
    await user.click(within(sheet).getByRole('button', { name: 'Aman' }))
    await user.click(within(sheet).getByRole('button', { name: 'Rohan' }))
    await user.click(within(sheet).getByRole('button', { name: 'Set captains' }))
    expect(api.makeTeams).toHaveBeenCalledWith('m1', {
      captain_a: id('Priya'),
      captain_b: id('Rohan'),
    })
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
    expect(screen.queryByRole('button', { name: 'Swap Players' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start match' })).toBeNull()
    expect(screen.getByRole('button', { name: 'I’m in' })).toBeTruthy()
  })
})

const inn = (over: Partial<Innings>): Innings => ({
  number: 1,
  batting_team: 'A',
  overs: 1,
  runs: 0,
  wickets: 0,
  legal_balls: 6,
  extras: 0,
  ended: true,
  striker_id: null,
  non_striker_id: null,
  bowler_id: null,
  last_over_bowler_id: null,
  free_hit: false,
  batters: [],
  bowlers: [],
  this_over: [],
  recent: [],
  ...over,
})
const bat = (n: string, runs: number, balls: number) => ({
  player_id: id(n),
  runs,
  balls,
  fours: 0,
  sixes: 0,
  how_out: null,
  fielder_id: null,
  bowler_id: null,
  out: false,
})
// Team Aman 20/1 off the over; Team Priya 18/2 in reply: Team Aman won by 2 runs.
const SCORE: Score = {
  scorer_id: id('Sachin'),
  target: 21,
  result: { winner: 'A', tie: false, by_runs: 2, by_wickets: null },
  innings: [
    inn({
      runs: 20,
      wickets: 1,
      batters: [bat('Rohan', 8, 4), bat('Sachin', 12, 5)],
      bowlers: [{ player_id: id('Neha'), legal_balls: 6, runs: 20, wickets: 1 }],
    }),
    inn({
      number: 2,
      batting_team: 'B',
      runs: 18,
      wickets: 2,
      batters: [bat('Priya', 10, 3), bat('Isha', 8, 4)],
      bowlers: [
        { player_id: id('Aman'), legal_balls: 3, runs: 8, wickets: 0 },
        { player_id: id('Rohan'), legal_balls: 3, runs: 10, wickets: 2 },
      ],
    }),
  ],
}

describe('Match screen: live and over', () => {
  it('LIFE-19 STAT-08 live shows End match and Undo start; End match only confirms, nobody picks a winner', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-14T01:31:00Z'))
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, status: 'live', started_at: '2026-11-14T01:30:00Z' },
      participants: TEAMS,
    })
    const user = renderAt('/matches/m1')
    expect(await screen.findByRole('heading', { level: 2, name: 'Team Aman 3' })).toBeTruthy()
    expect(screen.queryByText('Match on')).toBeNull()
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

  it('STAT-08 RES-01 an unscored match that is over shows "No score kept" and no result', async () => {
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
    expect(screen.queryByText(/ won /)).toBeNull()
    expect(screen.queryByText('Bat')).toBeNull()
    // The teams stay, each player a link to their stats.
    expect(screen.getByRole('link', { name: /^Aman/ }).getAttribute('href')).toBe(
      `/players/${id('Aman')}`,
    )
    expect(screen.getByRole('link', { name: 'Done' }).getAttribute('href')).toBe('/')
  })

  it('DAY-06 the result: the line, both totals, each team’s top scorer and top bowler', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: {
        ...TEAMS_SET,
        status: 'over',
        started_at: '2020-01-01T00:00:00Z',
        over_at: '2020-01-01T01:00:00Z',
      },
      participants: TEAMS,
    })
    vi.mocked(api.getScore).mockResolvedValue(SCORE)
    renderAt('/matches/m1')
    expect(await screen.findByText('Team Aman won by 2 runs')).toBeTruthy()
    expect(screen.getByText('20/1')).toBeTruthy()
    expect(screen.getByText('18/2')).toBeTruthy()
    expect(screen.getAllByText('Bat').length).toBe(2)
    expect(screen.getAllByText('Bowl').length).toBe(2)
    // Team Aman: Sachin top-scored; Rohan took 2 for 10 bowling at Team Priya.
    expect(screen.getByText('Sachin (you) · 12 off 5')).toBeTruthy()
    expect(screen.getByText('Rohan · 2 for 10 · 0.3 ov')).toBeTruthy()
    // Team Priya: Priya top-scored; Neha bowled the first innings.
    expect(screen.getByText('Priya · 10 off 3')).toBeTruthy()
    expect(screen.getByText('Neha · 1 for 20 · 1 ov')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Scorecard' })).toBeTruthy()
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
      expect(await screen.findByRole('heading', { level: 1, name: 'Teams are set' })).toBeTruthy()
      expect(router.state.location.pathname).toBe('/matches/m1')
    },
  )
})

// Phase 6g: ratings switched off. Captains pick in turns; no balance meter, overalls or Rate.
describe('Match screen: ratings off', () => {
  it('DAY-03 toss: the coin says who picks first; Start picking opens picking', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'B' },
      participants: [
        player('Aman', 'A'),
        player('Priya', 'B'),
        player('Sachin'),
        player('Rohan'),
        player('Neha'),
        player('Isha'),
      ],
    })
    const user = renderAt('/matches/m1', OFF)
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya picks first' })).toBeTruthy()
    expect(screen.getByText('Step 2 of 3')).toBeTruthy()
    expect(screen.queryByText(/take turns/)).toBeNull()
    expect(screen.queryByRole('group', { name: 'Pick teams' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Start picking' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Priya’s pick' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Pick teams' })).toBeTruthy()
  })

  it('PICK-12 mid-pick: whose pick, both columns with counts, the tiles, Undo last pick; no Start', async () => {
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
    // A pick already made: no toss, straight to picking.
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya’s pick' })).toBeTruthy()
    expect(screen.queryByText(/Step 3 of 3/)).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Team Aman 2' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Team Priya 1' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Start match/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
    const pool = screen.getByRole('group', { name: 'Pick teams' })
    expect(within(pool).getByText('Still to pick · 3')).toBeTruthy()
    for (const n of ['Rohan', 'Neha', 'Isha']) expect(within(pool).getByText(n)).toBeTruthy()
    await user.click(within(pool).getByRole('button', { name: /Rohan/ }))
    expect(api.pickPlayer).toHaveBeenCalledWith('m1', id('Rohan'))
    await user.click(screen.getByRole('button', { name: 'Undo last pick' }))
    expect(api.undoPick).toHaveBeenCalledWith('m1')
  })

  it('PICK-12 a player not in the match sees the tiles but can’t tap them', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'A' },
      participants: [
        player('Aman', 'A'),
        { ...player('Sachin', 'A'), picked_at: '2026-11-14T01:00:00Z' },
        player('Priya', 'B'),
        player('Rohan'),
      ],
    })
    renderAt('/matches/m1', { ...OFF, id: id('Dev'), name: 'Dev' })
    const pool = await screen.findByRole('group', { name: 'Pick teams' })
    expect(within(pool).getByText('Rohan')).toBeTruthy()
    expect(within(pool).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo last pick' })).toBeNull()
  })

  it('PICK-13 everyone picked: Teams are set with Swap Players and Start', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: { ...TEAMS_SET, first_pick: 'A' },
      participants: TEAMS,
    })
    renderAt('/matches/m1', OFF)
    expect(await screen.findByRole('heading', { level: 1, name: 'Teams are set' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start match' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Swap Players' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Pick teams' })).toBeNull()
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
