// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { meQuery, playersQuery, type Me } from '../auth/session.ts'
import { api, type Innings, type Match, type Participant, type Score } from '../lib/api.ts'
import ScoreScreen, { MatchScoreCard } from './Score.tsx'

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
    startInnings: vi.fn(),
    recordBall: vi.fn(),
    setBowler: vi.fn(),
    undoBall: vi.fn(),
    takeOverScoring: vi.fn(),
    listPlayers: vi.fn(),
    ensureSession: vi.fn(),
    hasSession: vi.fn(async () => true),
  },
}))

const NAMES = ['Sachin', 'Priya', 'Isha', 'Aman', 'Neha', 'Karan', 'Dev']
const id = (n: string) => `p-${n}`
const me = (name: string): Me => ({
  id: id(name),
  name,
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 6 },
})

const MATCH: Match = {
  id: 'm1',
  proposed_by: id('Sachin'),
  starts_at: '2026-11-14T01:30:00Z',
  venue: 'Box cricket, M3M Urbana',
  status: 'live',
  captain_a: id('Sachin'),
  captain_b: id('Aman'),
  started_at: '2026-11-14T01:35:00Z',
  over_at: null,
}
const part = (n: string, team: 'A' | 'B'): Participant => ({
  match_id: 'm1',
  player_id: id(n),
  team,
  joined_at: '2026-11-14T00:00:00Z',
  left_at: null,
})
// Team Sachin: Sachin, Priya, Isha. Team Aman: Aman, Neha, Karan.
const PARTICIPANTS = [
  part('Sachin', 'A'),
  part('Priya', 'A'),
  part('Isha', 'A'),
  part('Aman', 'B'),
  part('Neha', 'B'),
  part('Karan', 'B'),
]

const batter = (n: string, runs = 0, balls = 0) => ({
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
const inn = (over: Partial<Innings> = {}): Innings => ({
  number: 1,
  batting_team: 'A',
  overs: 2,
  runs: 5,
  wickets: 0,
  legal_balls: 2,
  extras: 0,
  ended: false,
  striker_id: id('Priya'),
  non_striker_id: id('Isha'),
  bowler_id: id('Neha'),
  last_over_bowler_id: null,
  free_hit: false,
  batters: [batter('Priya', 4, 1), batter('Isha', 1, 1)],
  bowlers: [{ player_id: id('Neha'), legal_balls: 2, runs: 5, wickets: 0 }],
  this_over: [
    {
      seq: 1,
      over: 0,
      ball: 1,
      batter_id: id('Isha'),
      bowler_id: id('Neha'),
      runs: 1,
      extra: null,
      extra_runs: 0,
      legal: true,
      wicket: null,
      out_id: null,
      fielder_id: null,
    },
  ],
  recent: [],
  ...over,
})
const score = (over: Partial<Score> = {}): Score => ({
  scorer_id: id('Sachin'),
  target: null,
  result: null,
  innings: [inn()],
  ...over,
})

function renderAs(name: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, me(name))
  queryClient.setQueryData(
    playersQuery.queryKey,
    NAMES.map((n) => ({ id: id(n), display_name: n })),
  )
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/matches/m1/score']}>
        <Routes>
          <Route path="/matches/:matchId/score" element={<ScoreScreen />} />
          <Route path="/matches/:matchId" element={<p>Match screen</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.mocked(api.getMatch).mockResolvedValue({ match: MATCH, participants: PARTICIPANTS })
  vi.mocked(api.getScore).mockResolvedValue(score())
  for (const fn of [api.recordBall, api.setBowler, api.startInnings, api.takeOverScoring])
    vi.mocked(fn).mockResolvedValue(score())
  vi.mocked(api.undoBall).mockResolvedValue(score())
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('SCORE-16 scoring pad', () => {
  it('SCORE-16 a runs button records that ball', async () => {
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: '4 runs' }))
    expect(api.recordBall).toHaveBeenCalledWith('m1', { runs: 4 })
    expect(screen.getByText('5/0')).toBeTruthy()
    expect(screen.getByText('10 balls left')).toBeTruthy()
  })

  it('SCORE-16 Wide and No ball open their sheet and send the runs', async () => {
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'Wide' }))
    let sheet = screen.getByRole('dialog', { name: 'Wide · runs run?' })
    await user.click(within(sheet).getByRole('button', { name: '1 run' }))
    expect(within(sheet).getByText('+2 · bowled again')).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(api.recordBall).toHaveBeenLastCalledWith('m1', {
      runs: 0,
      extra: 'wide',
      extraRuns: 1,
    })

    await user.click(screen.getByRole('button', { name: 'No ball' }))
    sheet = screen.getByRole('dialog', { name: 'No ball · runs off the bat?' })
    await user.click(within(sheet).getByRole('button', { name: '4 runs' }))
    expect(within(sheet).getByText('+5 · bowled again')).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(api.recordBall).toHaveBeenLastCalledWith('m1', {
      runs: 4,
      extra: 'no_ball',
      extraRuns: 0,
    })
  })

  it('SCORE-16 a catch: the catcher and the next batter go with the ball', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: [...PARTICIPANTS, part('Dev', 'A')],
    })
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'Wicket' }))
    const sheet = screen.getByRole('dialog', { name: 'Wicket' })
    const kinds = within(within(sheet).getByRole('group', { name: 'How out' })).getAllByRole(
      'button',
    )
    expect(kinds.map((b) => b.textContent)).toEqual(['Bowled', 'Caught', 'Run out', 'Stumped'])
    await user.click(within(sheet).getByRole('button', { name: 'Caught' }))
    const out = within(sheet).getByRole('button', { name: 'Out' }) as HTMLButtonElement
    expect(out.disabled).toBe(true)
    await user.click(
      within(within(sheet).getByRole('group', { name: 'Caught by' })).getByRole('button', {
        name: 'Karan',
      }),
    )
    await user.click(
      within(within(sheet).getByRole('group', { name: 'Next batter' })).getByRole('button', {
        name: 'Sachin',
      }),
    )
    await user.click(out)
    expect(api.recordBall).toHaveBeenCalledWith('m1', {
      extra: null,
      wicket: 'caught',
      runs: 0,
      extraRuns: 0,
      outId: id('Priya'),
      fielderId: id('Karan'),
      nextBatter: id('Sachin'),
    })
  })

  it('SCORE-16 on a free hit only a run out is offered; Undo calls undo_ball', async () => {
    vi.mocked(api.getScore).mockResolvedValue(score({ innings: [inn({ free_hit: true })] }))
    const user = renderAs('Sachin')
    expect(await screen.findByText('Free hit')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Wicket' }))
    const group = screen.getByRole('group', { name: 'How out' })
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Run out'])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Undo last ball' }))
    expect(api.undoBall).toHaveBeenCalledWith('m1')
  })

  it('SCORE-16 the pad shows over and ball, the striker, and confirms each ball with Undo', async () => {
    const user = renderAs('Sachin')
    expect(await screen.findByText('Team Sachin · over 1, ball 3')).toBeTruthy()
    const crease = screen.getByRole('list', { name: 'At the crease' })
    expect(within(crease).getAllByRole('listitem')[0].textContent).toContain(
      'Priya 4 (1) (on strike)',
    )
    await user.click(screen.getByRole('button', { name: '0 runs' }))
    const status = await screen.findByText('Dot ball to Priya')
    expect(status.closest('[role="status"]')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(api.undoBall).toHaveBeenCalledWith('m1')
    expect(await screen.findByText('Last ball undone')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })
})

describe('SCORE-17 over end and innings break', () => {
  it('SCORE-17 asks who bowls next, with last over’s bowler disabled', async () => {
    vi.mocked(api.getScore).mockResolvedValue(
      score({
        innings: [
          inn({ bowler_id: null, last_over_bowler_id: id('Neha'), legal_balls: 6, this_over: [] }),
        ],
      }),
    )
    const user = renderAs('Sachin')
    const sheet = await screen.findByRole('dialog', { name: 'Who bowls next?' })
    const neha = within(sheet).getByRole('button', {
      name: 'Neha (bowled last over)',
    }) as HTMLButtonElement
    expect(neha.disabled).toBe(true)
    await user.click(within(sheet).getByRole('button', { name: 'Karan' }))
    expect(api.setBowler).toHaveBeenCalledWith('m1', id('Karan'))
  })

  it('SCORE-17 the innings break shows the target and sets up the second innings', async () => {
    vi.mocked(api.getScore).mockResolvedValue(
      score({ target: 16, innings: [inn({ ended: true, runs: 15, legal_balls: 12 })] }),
    )
    const user = renderAs('Sachin')
    expect(await screen.findByText('Innings break')).toBeTruthy()
    expect(screen.getByText('Team Aman need 16 to win')).toBeTruthy()
    const openers = screen.getByRole('group', { name: 'Opening batters' })
    expect(
      within(openers)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Aman', 'Neha', 'Karan'])
    const start = screen.getByRole('button', { name: 'Start second innings' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    await user.click(within(openers).getByRole('button', { name: 'Neha' }))
    await user.click(within(openers).getByRole('button', { name: 'Aman' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Opening bowler' })).getByRole('button', {
        name: 'Priya',
      }),
    )
    await user.click(start)
    expect(api.startInnings).toHaveBeenCalledWith('m1', {
      battingTeam: 'B',
      overs: 2,
      striker: id('Neha'),
      nonStriker: id('Aman'),
      bowler: id('Priya'),
    })
  })
})

describe('SCORE-18 live view', () => {
  it('SCORE-18 another player in the match sees the score and can take over', async () => {
    vi.mocked(api.getScore).mockResolvedValue(
      score({
        target: 16,
        innings: [
          inn({ ended: true, runs: 15, legal_balls: 12 }),
          inn({
            number: 2,
            batting_team: 'B',
            runs: 6,
            legal_balls: 3,
            striker_id: id('Aman'),
            non_striker_id: id('Neha'),
            bowler_id: id('Priya'),
            batters: [batter('Aman', 6, 2), batter('Neha')],
            bowlers: [{ player_id: id('Priya'), legal_balls: 3, runs: 6, wickets: 0 }],
          }),
        ],
      }),
    )
    const user = renderAs('Aman')
    expect(await screen.findByText('Team Aman need 10 from 9 balls')).toBeTruthy()
    // The first innings total is on its innings tab.
    expect(screen.getByRole('button', { name: 'Team Sachin 15/0' })).toBeTruthy()
    expect(screen.getByText('6/0')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '4 runs' })).toBeNull()
    expect(screen.getByText('Full scorecard')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Take over scoring' }))
    expect(api.takeOverScoring).toHaveBeenCalledWith('m1')
  })

  it('SCORE-18 someone not in the match only watches', async () => {
    renderAs('Dev')
    expect(await screen.findByText('Team Sachin batting')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Take over scoring' })).toBeNull()
  })

  it('SCORE-18 nobody scoring yet: a player in the match gets the setup', async () => {
    vi.mocked(api.getScore).mockResolvedValue(null)
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'More overs' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Opening batters' })).getByRole('button', {
        name: 'Priya',
      }),
    )
    await user.click(
      within(screen.getByRole('group', { name: 'Opening batters' })).getByRole('button', {
        name: 'Isha',
      }),
    )
    await user.click(
      within(screen.getByRole('group', { name: 'Opening bowler' })).getByRole('button', {
        name: 'Neha',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Start scoring' }))
    expect(api.startInnings).toHaveBeenCalledWith('m1', {
      battingTeam: 'A',
      overs: 7,
      striker: id('Priya'),
      nonStriker: id('Isha'),
      bowler: id('Neha'),
    })
  })
})

describe('SCORE-18 the Match screen score card', () => {
  const nameOf = (pid: string | null | undefined) => (pid ? pid.replace('p-', '') : '')
  const card = (sc: Score | null, meId: string, amIn: boolean, match: Match = MATCH) =>
    render(
      <MemoryRouter>
        <MatchScoreCard score={sc} match={match} nameOf={nameOf} meId={meId} amIn={amIn} />
      </MemoryRouter>,
    )

  it('SCORE-18 nobody scoring: players in the match get "Score this match"', () => {
    card(null, id('Aman'), true)
    expect(screen.getByRole('link', { name: 'Score this match' }).getAttribute('href')).toBe(
      '/matches/m1/score',
    )
    cleanup()
    card(null, id('Dev'), false)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('SCORE-18 the scorer opens scoring; others watch; after the match, the result', () => {
    card(score(), id('Sachin'), true)
    expect(screen.getByRole('link', { name: 'Open scoring ›' })).toBeTruthy()
    cleanup()
    card(score(), id('Aman'), true)
    expect(screen.getByRole('link', { name: 'Live score ›' })).toBeTruthy()
    cleanup()
    card(
      score({ result: { winner: 'B', tie: false, by_runs: null, by_wickets: 2 } }),
      id('Aman'),
      true,
      { ...MATCH, status: 'over' },
    )
    expect(screen.getByText('Team Aman won by 2 wickets')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Scorecard ›' })).toBeTruthy()
  })
})
