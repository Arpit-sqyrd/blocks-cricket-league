import type {
  Ball,
  BatterLine,
  Extra,
  Innings,
  Match,
  Participant,
  Score,
  ScoreResult,
  Team,
  WicketKind,
} from './api.ts'

// Live score helpers (docs/superpowers/specs/2026-11-10-live-score-design.md). The database does
// the counting; these only turn its numbers into words and work out what the screen offers.

/** The wide / no ball penalty the labels assume (app_config.extra_penalty, default 1). */
export const PENALTY = 1

export const other = (team: Team): Team => (team === 'A' ? 'B' : 'A')

/** 22 legal balls → "3.4"; whole overs read as "4". */
export function overLabel(legalBalls: number) {
  const overs = Math.floor(legalBalls / 6)
  const balls = legalBalls % 6
  return balls === 0 ? String(overs) : `${overs}.${balls}`
}

/** The dot for one ball in "this over": "4", "W", "Wd", "Wd+1", "Nb", "Nb4". */
export function ballLabel(ball: Pick<Ball, 'runs' | 'extra' | 'extra_runs' | 'wicket'>) {
  if (ball.wicket) return 'W'
  if (ball.extra === 'wide') {
    const ran = ball.extra_runs - PENALTY
    return ran > 0 ? `Wd+${ran}` : 'Wd'
  }
  if (ball.extra === 'no_ball') return ball.runs > 0 ? `Nb${ball.runs}` : 'Nb'
  return String(ball.runs)
}

/** One line for the "Last balls" list. */
export function ballWords(ball: Ball) {
  if (ball.wicket) return 'OUT'
  if (ball.extra === 'wide')
    return ballLabel(ball) === 'Wd' ? 'Wide' : `Wide + ${ball.extra_runs - PENALTY}`
  if (ball.extra === 'no_ball') return ball.runs > 0 ? `No ball + ${ball.runs}` : 'No ball'
  if (ball.runs === 4) return 'FOUR'
  if (ball.runs === 6) return 'SIX'
  if (ball.runs === 0) return 'Dot ball'
  return ball.runs === 1 ? '1 run' : `${ball.runs} runs`
}

/** "3.4" for the ball itself: the legal balls before it plus one. */
export const ballNumber = (ball: Pick<Ball, 'over' | 'ball'>) => `${ball.over}.${ball.ball}`

export const ballsLeft = (innings: Innings) => Math.max(0, innings.overs * 6 - innings.legal_balls)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "Need 22 from 14 balls" while the chase is on; null otherwise. */
export function needText(score: Score) {
  const second = score.innings[1]
  if (!second || second.ended || score.target == null) return null
  const need = Math.max(0, score.target - second.runs)
  return `Need ${need} from ${plural(ballsLeft(second), 'ball')}`
}

/** "Team Aman": the captain's name, or Team A while captains aren't known. */
export function teamLabel(
  team: Team,
  match: Pick<Match, 'captain_a' | 'captain_b'>,
  nameOf: (id: string) => string,
) {
  const captain = team === 'A' ? match.captain_a : match.captain_b
  return captain ? `Team ${nameOf(captain)}` : `Team ${team}`
}

/** "Team Aman won by 12 runs", "… won by 3 wickets", "Match tied". */
export function resultText(result: ScoreResult, teamName: (team: Team) => string) {
  if (result.tie || !result.winner) return 'Match tied'
  const by =
    result.by_runs != null
      ? plural(result.by_runs, 'run')
      : result.by_wickets != null
        ? plural(result.by_wickets, 'wicket')
        : null
  return by ? `${teamName(result.winner)} won by ${by}` : `${teamName(result.winner)} won`
}

/**
 * The ways a batter can be out on this ball. A free hit or a no ball: run out only. A wide:
 * stumped or run out. Otherwise all four (no LBW in this league).
 */
export function allowedWickets(extra: Extra | null, freeHit: boolean): WicketKind[] {
  if (freeHit || extra === 'no_ball') return ['run_out']
  if (extra === 'wide') return ['stumped', 'run_out']
  return ['bowled', 'caught', 'run_out', 'stumped']
}

export const WICKET_NAMES: Record<WicketKind, string> = {
  bowled: 'Bowled',
  caught: 'Caught',
  run_out: 'Run out',
  stumped: 'Stumped',
}

/** Players on a side who were in for this match. */
export const sideOf = (participants: Participant[], team: Team) =>
  participants.filter((p) => p.team === team && !p.left_at).map((p) => p.player_id)

/** Who can still come in: on the batting side and not yet batted. */
export function nextBatters(innings: Innings, participants: Participant[]) {
  const batted = new Set(innings.batters.map((b) => b.player_id))
  return sideOf(participants, innings.batting_team).filter((id) => !batted.has(id))
}

/** True when the next wicket ends the innings (all out at batters − 1). */
export function lastWicket(innings: Innings, participants: Participant[]) {
  return innings.wickets + 1 >= sideOf(participants, innings.batting_team).length - 1
}

/** "c Meera b Sachin", "run out (Arjun)", "not out". */
export function howOutText(b: BatterLine, nameOf: (id: string) => string) {
  if (!b.out || !b.how_out) return 'not out'
  const bowler = b.bowler_id ? ` b ${nameOf(b.bowler_id)}` : ''
  switch (b.how_out) {
    case 'bowled':
      return `b ${b.bowler_id ? nameOf(b.bowler_id) : ''}`.trim()
    case 'caught':
      return `${b.fielder_id ? `c ${nameOf(b.fielder_id)}` : 'caught'}${bowler}`
    case 'stumped':
      return `${b.fielder_id ? `st ${nameOf(b.fielder_id)}` : 'stumped'}${bowler}`
    case 'run_out':
      return b.fielder_id ? `run out (${nameOf(b.fielder_id)})` : 'run out'
  }
}

/** "51/3" */
export const total = (innings: Pick<Innings, 'runs' | 'wickets'>) =>
  `${innings.runs}/${innings.wickets}`

/** The innings being played or just finished. */
export const currentInnings = (score: Score) => score.innings[score.innings.length - 1]

// ---------------------------------------------------------------- scorecard extras (Phase 6h)
// Worked out from get_score on the phone (no database change): run rates, who's yet to bat, the
// batters out so far, and the match's top performers.

const rate = (runs: number, legalBalls: number) => (legalBalls > 0 ? (runs * 6) / legalBalls : null)

/** Runs per over so far: "13.9", or null before the first legal ball. */
export function runRate(innings: Pick<Innings, 'runs' | 'legal_balls'>) {
  const r = rate(innings.runs, innings.legal_balls)
  return r === null ? null : r.toFixed(1)
}

/** Runs per over the chasing side needs: "9.4", or null when there's no chase on. */
export function requiredRate(score: Score) {
  const second = score.innings[1]
  if (!second || second.ended || score.target == null) return null
  const left = ballsLeft(second)
  if (left === 0) return null
  return ((Math.max(0, score.target - second.runs) * 6) / left).toFixed(1)
}

/** Strike rate: runs per 100 balls faced, "160.0"; "–" before a ball is faced. */
export const strikeRate = (b: Pick<BatterLine, 'runs' | 'balls'>) =>
  b.balls > 0 ? ((b.runs * 100) / b.balls).toFixed(1) : '–'

/** Economy: runs per over, "7.50"; "–" before a legal ball. */
export const economy = (b: { runs: number; legal_balls: number }) => {
  const r = rate(b.runs, b.legal_balls)
  return r === null ? '–' : r.toFixed(2)
}

/** Players on the batting side who haven't batted yet. */
export const yetToBat = (innings: Innings, participants: Participant[]) =>
  nextBatters(innings, participants)

/** The batters out so far, in batting order. */
export const outBatters = (innings: Innings) => innings.batters.filter((b) => b.out)

export type TopPerformers = {
  bat: { player_id: string; runs: number; balls: number } | null
  bowl: { player_id: string; wickets: number; runs: number } | null
}

/** The match's best batting (most runs, fewer balls breaks a tie) and bowling (most wickets, fewer runs). */
export function topPerformers(score: Score): TopPerformers {
  let bat: TopPerformers['bat'] = null
  let bowl: TopPerformers['bowl'] = null
  for (const inn of score.innings) {
    for (const b of inn.batters) {
      if (b.runs > 0 && (!bat || b.runs > bat.runs || (b.runs === bat.runs && b.balls < bat.balls)))
        bat = { player_id: b.player_id, runs: b.runs, balls: b.balls }
    }
    for (const b of inn.bowlers) {
      if (
        b.wickets > 0 &&
        (!bowl || b.wickets > bowl.wickets || (b.wickets === bowl.wickets && b.runs < bowl.runs))
      )
        bowl = { player_id: b.player_id, wickets: b.wickets, runs: b.runs }
    }
  }
  return { bat, bowl }
}

export type TeamStars = {
  /** The team's best batter in the innings it batted: most runs, fewer balls breaks a tie. */
  bat: { player_id: string; runs: number; balls: number } | null
  /** Its best bowler in the innings it bowled: most wickets, then fewest runs. */
  bowl: { player_id: string; wickets: number; runs: number; legal_balls: number } | null
}

/** One team's top scorer and top bowler, for the Result card (Task 47, DAY-06). */
export function teamStars(score: Score, team: Team): TeamStars {
  let bat: TeamStars['bat'] = null
  for (const b of score.innings.find((i) => i.batting_team === team)?.batters ?? []) {
    if (!bat || b.runs > bat.runs || (b.runs === bat.runs && b.balls < bat.balls))
      bat = { player_id: b.player_id, runs: b.runs, balls: b.balls }
  }
  let bowl: TeamStars['bowl'] = null
  for (const b of score.innings.find((i) => i.batting_team === other(team))?.bowlers ?? []) {
    if (b.legal_balls === 0 && b.runs === 0 && b.wickets === 0) continue
    if (!bowl || b.wickets > bowl.wickets || (b.wickets === bowl.wickets && b.runs < bowl.runs))
      bowl = {
        player_id: b.player_id,
        wickets: b.wickets,
        runs: b.runs,
        legal_balls: b.legal_balls,
      }
  }
  return { bat, bowl }
}
