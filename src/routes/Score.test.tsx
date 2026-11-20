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
  avatarUrl: vi.fn(() => null),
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

function renderAs(name: string, extra: Partial<Me> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(meQuery.queryKey, { ...me(name), ...extra })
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
  it('SCORE-16 a runs key records that ball; the top shows the total and the overs', async () => {
    const user = renderAs('Sachin')
    const keys = within(await screen.findByRole('group', { name: 'Runs off the bat' }))
    for (const name of ['0 runs', '1 run', '2 runs', '3 runs', '4 runs', '6 runs'])
      expect(keys.getByRole('button', { name })).toBeTruthy()
    await user.click(keys.getByRole('button', { name: '4 runs' }))
    expect(api.recordBall).toHaveBeenCalledWith('m1', { runs: 4 })
    expect(screen.getByText('5/0')).toBeTruthy()
    // The numbers are Bebas, the word between them Inter: match the whole line.
    expect(
      screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === '0.2 of 2'),
    ).toBeTruthy()
  })

  it('SCORE-16 Wide and No ball open their sheet and send the runs in one tap', async () => {
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'Wide' }))
    let sheet = screen.getByRole('dialog', { name: 'Wide' })
    expect(within(sheet).queryByText(/to the team/)).toBeNull()
    await user.click(within(sheet).getByRole('button', { name: '1 run' }))
    expect(api.recordBall).toHaveBeenLastCalledWith('m1', {
      runs: 0,
      extra: 'wide',
      extraRuns: 1,
    })
    expect(await screen.findByText('Wide + 1')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'No ball' }))
    sheet = screen.getByRole('dialog', { name: 'No ball' })
    expect(within(sheet).getByText('1 run to the team. Runs off the bat go to Priya.')).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: '4 runs' }))
    expect(api.recordBall).toHaveBeenLastCalledWith('m1', {
      runs: 4,
      extra: 'no_ball',
      extraRuns: 0,
    })
  })

  it('SCORE-16 Out: a catch sends the catcher and the next batter', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: [...PARTICIPANTS, part('Dev', 'A')],
    })
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'Out' }))
    const sheet = screen.getByRole('dialog', { name: 'Out' })
    const kinds = within(within(sheet).getByRole('group', { name: 'How' })).getAllByRole('button')
    expect(kinds.map((b) => b.textContent)).toEqual(['Bowled', 'Caught', 'Run out', 'Stumped'])
    expect(within(sheet).queryByRole('group', { name: 'Who’s out' })).toBeNull()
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
    expect(await screen.findByText('Out: Priya, caught')).toBeTruthy()
  })

  it('SCORE-16 Out: a run out asks who’s out and the runs completed', async () => {
    vi.mocked(api.getMatch).mockResolvedValue({
      match: MATCH,
      participants: [...PARTICIPANTS, part('Dev', 'A')],
    })
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'Out' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Out' }))
    await user.click(sheet.getByRole('button', { name: 'Run out' }))
    const group = (name: string) => within(sheet.getByRole('group', { name }))
    expect(group('Who’s out').getByRole('button', { name: 'Priya' }).ariaPressed).toBe('true')
    await user.click(group('Who’s out').getByRole('button', { name: 'Isha' }))
    await user.click(group('Runs completed').getByRole('button', { name: '1 run' }))
    await user.click(group('Next batter').getByRole('button', { name: 'Sachin' }))
    await user.click(sheet.getByRole('button', { name: 'Out' }))
    expect(api.recordBall).toHaveBeenCalledWith('m1', {
      extra: null,
      wicket: 'run_out',
      runs: 1,
      extraRuns: 0,
      outId: id('Isha'),
      fielderId: null,
      nextBatter: id('Sachin'),
    })
  })

  it('SCORE-16 on a free hit only a run out is offered; Undo calls undo_ball', async () => {
    vi.mocked(api.getScore).mockResolvedValue(score({ innings: [inn({ free_hit: true })] }))
    const user = renderAs('Sachin')
    expect(await screen.findByText('Free hit')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Out' }))
    const group = screen.getByRole('group', { name: 'How' })
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Run out'])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Undo last ball' }))
    expect(api.undoBall).toHaveBeenCalledWith('m1')
  })

  it('SCORE-16 the pad shows over and ball, who’s on strike, the bowler and this over', async () => {
    renderAs('Sachin')
    expect(await screen.findByText('Team Sachin')).toBeTruthy()
    const rows = within(screen.getByRole('list', { name: 'At the crease' })).getAllByRole(
      'listitem',
    )
    expect(rows[0].textContent).toContain('Priya on strike 4 (1)')
    expect(rows[1].textContent).not.toContain('on strike')
    expect(screen.getByText(/bowling/).textContent).toBe('Neha bowling · 0.2-5-0')
    // One ball bowled and five empty slots.
    const over = screen.getByRole('list', { name: 'This over' })
    expect(within(over).getAllByRole('listitem', { hidden: true })).toHaveLength(6)
  })
})

describe('DAY-05 ball message', () => {
  it('DAY-05 "2 runs to Priya" shows with no Undo in it; Undo is the top-right icon', async () => {
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: '2 runs' }))
    const message = await screen.findByText('2 runs to Priya')
    const status = message.closest('[role="status"]') as HTMLElement
    expect(status).toBeTruthy()
    expect(within(status).queryByRole('button')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Undo last ball' }))
    expect(api.undoBall).toHaveBeenCalledWith('m1')
    expect(await screen.findByText('Last ball undone')).toBeTruthy()
  })
})

describe('Task 48: tips, the ball message, the wake lock and spectators', () => {
  it('DAY-09 the ball message reads as its words only: the dot’s label isn’t text', async () => {
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: '2 runs' }))
    await screen.findByText('2 runs to Priya')
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('2 runs to Priya')
    expect(status.querySelector('[data-label="2"]')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('DAY-08 tips show before your 2nd match: "on strike" and the No ball rule', async () => {
    const user = renderAs('Sachin', { played: 1 })
    const rows = within(await screen.findByRole('list', { name: 'At the crease' }))
    expect(rows.getByText('on strike').className).not.toMatch(/srOnly/)
    await user.click(screen.getByRole('button', { name: 'No ball' }))
    const sheet = within(screen.getByRole('dialog', { name: 'No ball' }))
    expect(sheet.getByText('1 run to the team. Runs off the bat go to Priya.')).toBeTruthy()
  })

  it('DAY-08 from your 2nd match the tips step aside; the striker is still said to screen readers', async () => {
    const user = renderAs('Sachin', { played: 2 })
    const rows = within(await screen.findByRole('list', { name: 'At the crease' }))
    expect(rows.getByText('on strike').className).toMatch(/srOnly/)
    await user.click(screen.getByRole('button', { name: 'No ball' }))
    const sheet = within(screen.getByRole('dialog', { name: 'No ball' }))
    expect(sheet.queryByText(/to the team/)).toBeNull()
    expect(sheet.getByRole('group', { name: 'Runs off the bat' })).toBeTruthy()
  })

  it('PROF-14 the scorer’s screen is kept awake, taken again on return, released on leaving', async () => {
    const release = vi.fn(async () => {})
    const request = vi.fn(async () => ({ release }))
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    try {
      renderAs('Sachin')
      await screen.findByRole('group', { name: 'Runs off the bat' })
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith('screen'))
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
      cleanup()
      await vi.waitFor(() => expect(release).toHaveBeenCalled())
      // Someone only watching keeps no lock.
      request.mockClear()
      renderAs('Dev')
      await screen.findByText('Full scorecard')
      expect(request).not.toHaveBeenCalled()
    } finally {
      delete (navigator as { wakeLock?: unknown }).wakeLock
      delete (document as { visibilityState?: unknown }).visibilityState
    }
  })

  it('PROF-14 a browser without the Wake Lock API scores as before', async () => {
    renderAs('Sachin')
    expect(await screen.findByRole('group', { name: 'Runs off the bat' })).toBeTruthy()
  })

  it('PROF-12 a spectator in the match can watch but not score or take over', async () => {
    renderAs('Aman', { kind: 'spectator' })
    expect(await screen.findByText('Full scorecard')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Take over scoring' })).toBeNull()
    expect(screen.queryByRole('button', { name: '4 runs' })).toBeNull()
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
      name: 'Neha · last over',
    }) as HTMLButtonElement
    expect(neha.disabled).toBe(true)
    expect(within(sheet).getByRole('button', { name: 'Undo last ball' })).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: 'Karan' }))
    expect(api.setBowler).toHaveBeenCalledWith('m1', id('Karan'))
  })

  it('SCORE-17 the innings break shows the target, then sets up the second innings', async () => {
    vi.mocked(api.getScore).mockResolvedValue(
      score({ target: 16, innings: [inn({ ended: true, runs: 15, legal_balls: 12 })] }),
    )
    const user = renderAs('Sachin')
    expect(await screen.findByText('Innings break')).toBeTruthy()
    expect(screen.getByText('15/0')).toBeTruthy()
    expect(screen.getByText('Team Sachin · 2 overs')).toBeTruthy()
    expect(screen.getByText('Team Aman need 16 to win')).toBeTruthy()
    expect(screen.getByText('from 12 balls')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Undo last ball' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Start second innings' }))

    expect(screen.getByRole('heading', { name: 'Second innings' })).toBeTruthy()

    expect(screen.queryByRole('button', { name: 'More overs' })).toBeNull()
    // Filled in: the first two of Team Aman open, the last of Team Sachin bowls.
    const openers = within(screen.getByRole('group', { name: 'Opening batters' }))
    const pressed = (name: string) => openers.getByRole('button', { name }).ariaPressed
    expect([pressed('Aman'), pressed('Neha'), pressed('Karan')]).toEqual(['true', 'true', 'false'])
    const bowler = within(screen.getByRole('group', { name: 'Opening bowler' }))
    expect(bowler.getByRole('button', { name: 'Isha' }).ariaPressed).toBe('true')
    // Change one opener and the bowler.
    await user.click(openers.getByRole('button', { name: 'Aman' }))
    await user.click(openers.getByRole('button', { name: 'Karan' }))
    await user.click(bowler.getByRole('button', { name: 'Priya' }))
    await user.click(screen.getByRole('button', { name: 'Start scoring' }))
    expect(api.startInnings).toHaveBeenCalledWith('m1', {
      battingTeam: 'B',
      overs: 2,
      striker: id('Neha'),
      nonStriker: id('Karan'),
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
    // DAY-09: the chase is said once, by the numbers (screen readers get it in words).
    expect(await screen.findByText('Team Aman need 10 from 9 balls')).toBeTruthy()
    expect(screen.getByText('Team Aman need 10 from 9 balls').className).toMatch(/srOnly/)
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
    // DAY-09: the batting side is named once (the label), not again as "Team Sachin batting".
    expect(await screen.findByText('Team Sachin · 1st innings')).toBeTruthy()
    expect(screen.queryByText('Team Sachin batting')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Take over scoring' })).toBeNull()
  })

  it('SCORE-18 nobody scoring yet: a player in the match starts in one tap', async () => {
    vi.mocked(api.getScore).mockResolvedValue(null)
    const user = renderAs('Sachin')
    expect(await screen.findByRole('heading', { name: 'First innings' })).toBeTruthy()
    expect(screen.queryByText(/Filled in for you/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Start scoring' }))
    expect(api.startInnings).toHaveBeenCalledWith('m1', {
      battingTeam: 'A',
      overs: 6,
      striker: id('Sachin'),
      nonStriker: id('Priya'),
      bowler: id('Karan'),
    })
  })

  it('SCORE-18 the setup can change overs, batting side, openers and bowler', async () => {
    vi.mocked(api.getScore).mockResolvedValue(null)
    const user = renderAs('Sachin')
    await user.click(await screen.findByRole('button', { name: 'More overs' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Batting first' })).getByRole('button', {
        name: 'Team Aman',
      }),
    )
    // A third opener replaces the earlier pick: Aman, Neha → Neha, Karan.
    await user.click(
      within(screen.getByRole('group', { name: 'Opening batters' })).getByRole('button', {
        name: 'Karan',
      }),
    )
    expect(screen.getByText('Neha on strike')).toBeTruthy()
    await user.click(
      within(screen.getByRole('group', { name: 'Opening bowler' })).getByRole('button', {
        name: 'Priya',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Start scoring' }))
    expect(api.startInnings).toHaveBeenCalledWith('m1', {
      battingTeam: 'B',
      overs: 7,
      striker: id('Neha'),
      nonStriker: id('Karan'),
      bowler: id('Priya'),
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
    expect(screen.getByRole('link', { name: 'Back to scoring ›' })).toBeTruthy()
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
