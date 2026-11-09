// Box cricket season simulator: stress-tests the ranking pipeline with real-life situations.
//
//   node supabase/tests/fixtures/simulate.mjs              # every scenario, summary table
//   node supabase/tests/fixtures/simulate.mjs --json       # machine-readable results
//   node supabase/tests/fixtures/simulate.mjs --seeds 50   # fewer seasons per scenario (faster)
//
// A test tool, not app code (the app ranks only in Postgres). Each scenario plays many seasons of
// 6-a-side box cricket among 12 colleagues. A season is a run of match days with 1–3 games each;
// sides are kept or reshuffled between games, and ratings for all of a day's games are given after
// the last one (Jerry, 2026-10-30). Every random draw is keyed by (season, day, game, player, ...),
// so a scenario and its honest twin see exactly the same games; only the behaviour under test
// differs. That isolates its effect. SIM-* in docs/TEST_CASES.md run this through sim.test.mjs, and
// sim-report.mjs turns one season per scenario into a match-by-match report.

import { pathToFileURL } from 'node:url'
import { DEFAULT_CONFIG, SKILLS, TIER_VALUE, leagueMeanFromSeason0, mean } from './pipeline.mjs'
import { overallOf, recompute } from './pipeline.mjs'

// ------------------------------------------------------------------ the league
// True level per skill (bat, bowl, field). The top six are Jerry's colleagues' profiles under
// made-up names (2026-10-30); the rest fill out a typical office spread.
export const POOL = [
  ['Sachin', [9.5, 8.5, 9.0]], // all-rounder, 9
  ['Aman', [8.5, 9.5, 9.0]], // all-rounder, 9
  ['Priya', [8.5, 8.0, 9.0]], // all-rounder, 8.5
  ['Neha', [6.5, 9.5, 8.0]], // bowler, 8
  ['Arjun', [7.5, 8.5, 8.0]], // bowling all-rounder, 8
  ['Dev', [8.0, 7.0, 7.5]], // batting all-rounder, 7.5
  ['Karan', [7.0, 7.5, 7.0]],
  ['Isha', [7.5, 6.0, 7.0]],
  ['Rohan', [5.5, 7.0, 6.0]],
  ['Vikram', [6.5, 7.0, 5.5]],
  ['Meera', [6.0, 6.0, 7.5]],
  ['Kabir', [5.5, 5.0, 6.0]],
]
export const NAMES = POOL.map((p) => p[0])
const BASE = Object.fromEntries(POOL)
const base = (n, s) => BASE[n][SKILLS.indexOf(s)]

// How much a player's performance swings from game to game, per skill (box cricket batting is
// streaky: one ball can end an innings), and how noisy one rater's view of it is. Part of the
// swing is the player's form that day, shared by all their games that day.
const FORM_SD = { bat: 0.9, bowl: 0.7, field: 0.5 }
const DAY_SHARE = 0.6 // weight of the day-form draw; the per-game draw gets sqrt(1 − 0.6²) = 0.8
const PERCEPTION_SD = 0.7
const SEASON0_SD = 0.9 // general impression before any match
export const DAYS = 10
const GAMES_PER_DAY = [0.3, 0.7] // cumulative: 30% one game, 40% two, 30% three
const SAME_SIDES = 0.5 // chance the next game keeps the same sides when nobody has left
const LEAVES_EARLY = 0.08 // per player, per later game, while more than 10 remain
// Rating after the day's last game blurs the games together: a rater's view of one game drifts
// this far toward how the player did across that day's games the rater saw.
const BLUR = 0.3

// ------------------------------------------------------------------ keyed randomness

function hash(...parts) {
  let h = 2166136261 >>> 0
  for (const p of parts.join('|')) {
    h ^= p.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  h ^= h >>> 13
  h = Math.imul(h, 3266489917)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}
const uniform = (...k) => hash(...k)
function gauss(...k) {
  const u = Math.max(hash(...k, 'a'), 1e-12)
  const v = hash(...k, 'b')
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

// ------------------------------------------------------------------ one season

/**
 * scenario: {
 *   truth(name, skill, day) → true level that day (defaults to BASE; day 0 is Season 0),
 *   joins: { name: firstDay },     // newcomers; no Season 0 rows
 *   attend(name, day, seed) → bool override,
 *   rate(ctx) → score | null        // behaviour override for one rating; ctx.honest is the default
 *   season0(ctx) → tier | null      // behaviour override for one Season 0 answer
 *   formShock(name, skill, day, game) → extra performance (e.g. −3 for a shocker)
 *   completion: share of attending raters who submit (default 0.85)
 *   days: number of match days (default 10)
 *   perDay: true → one rating per player per day instead of one per game
 *   turnout: [lo, hi] → only lo..hi players come each day (default: whoever attends, topped up to 10)
 * }
 * Ratings carry `match` (the game number, or the day number when perDay) and `day`.
 */
export function playSeason(scenario, seed) {
  const nDays = scenario.days ?? DAYS
  const truth = scenario.truth ?? base
  const joins = scenario.joins ?? {}
  const inLeague = (n, d) => (joins[n] ?? 1) <= d
  const completion = scenario.completion ?? 0.85

  // Season 0: everyone tiers everyone already in the league.
  const season0 = []
  for (const rater of NAMES) {
    if (joins[rater]) continue
    for (const ratee of NAMES) {
      if (ratee === rater || joins[ratee]) continue
      for (const skill of SKILLS) {
        if (uniform(seed, 's0skip', rater, ratee, skill) < 0.1) {
          season0.push({ rater, ratee, skill, tier: null }) // "not sure"
          continue
        }
        const seen =
          truth(ratee, skill, 0) +
          raterBias(seed, rater) +
          SEASON0_SD * gauss(seed, 's0', rater, ratee, skill)
        const honest = nearestTier(seen)
        const tier = scenario.season0
          ? scenario.season0({ rater, ratee, skill, seen, honest })
          : honest
        season0.push({ rater, ratee, skill, tier })
      }
    }
  }

  const matchRatings = []
  const games = [] // { match, day, game, roster, team, perf, didNot }
  let m = 0
  for (let d = 1; d <= nDays; d++) {
    const u = uniform(seed, 'games', d)
    const nGames = u < GAMES_PER_DAY[0] ? 1 : u < GAMES_PER_DAY[1] ? 2 : 3
    let roster = NAMES.filter((n) => inLeague(n, d)).filter((n) =>
      scenario.attend ? scenario.attend(n, d, seed) : uniform(seed, 'attend', n, d) < 0.85,
    )
    // Top up to 10 from whoever is in the league (box cricket needs two sides of five or more).
    for (const n of NAMES.filter((x) => inLeague(x, d) && !roster.includes(x)).sort(
      (a, b) => uniform(seed, 'topup', a, d) - uniform(seed, 'topup', b, d),
    )) {
      if (roster.length >= 10) break
      roster.push(n)
    }
    // Small days (Phase 6b allows teams from 6): keep a day-sized handful of them.
    if (scenario.turnout) {
      const [lo, hi] = scenario.turnout
      const size = lo + Math.floor(uniform(seed, 'turnout', d) * (hi - lo + 1))
      roster = [...roster]
        .sort((a, b) => uniform(seed, 'small', a, d) - uniform(seed, 'small', b, d))
        .slice(0, size)
    }

    const today = []
    let team = null
    for (let g = 1; g <= nGames; g++) {
      m++
      let changed = false
      for (const n of g > 1 ? [...roster] : []) {
        if (roster.length > 10 && uniform(seed, 'leave', n, d, g) < LEAVES_EARLY) {
          roster = roster.filter((x) => x !== n)
          changed = true
        }
      }
      if (!team || changed || uniform(seed, 'reshuffle', d, g) >= SAME_SIDES) {
        // Sides by snake on a rough read of each player (the balancer works from ratings, not
        // truth), so reshuffled sides differ from game to game.
        const read = (n) =>
          mean(SKILLS.map((s) => truth(n, s, d))) + 0.5 * gauss(seed, 'read', n, d, g)
        const order = [...roster].sort((a, b) => read(b) - read(a))
        team = Object.fromEntries(order.map((n, i) => [n, [0, 3].includes(i % 4) ? 'A' : 'B']))
      }
      // What actually happened in this game.
      const perf = {}
      const didNot = {}
      for (const n of roster) {
        for (const s of SKILLS) {
          const form =
            DAY_SHARE * gauss(seed, 'dayform', n, s, d) +
            Math.sqrt(1 - DAY_SHARE ** 2) * gauss(seed, 'form', n, s, d, g)
          perf[`${n}|${s}`] =
            truth(n, s, d) + FORM_SD[s] * form + (scenario.formShock?.(n, s, d, g) ?? 0)
        }
        // Some players don't get a bat (top order bats through) or don't bowl in a game.
        didNot[`${n}|bat`] = uniform(seed, 'nobat', n, d, g) < 0.12
        didNot[`${n}|bowl`] = uniform(seed, 'nobowl', n, d, g) < 0.15
        didNot[`${n}|field`] = false
      }
      const game = { match: m, day: d, game: g, roster: [...roster], team, perf, didNot }
      games.push(game)
      today.push(game)
    }

    // Ratings for the whole day, given after its last game.
    for (const rater of NAMES) {
      const mine = today.filter((x) => x.roster.includes(rater))
      if (!mine.length || uniform(seed, 'submits', rater, d) >= completion) continue
      for (const ratee of NAMES) {
        if (ratee === rater) continue
        const shared = mine.filter((x) => x.roster.includes(ratee))
        if (!shared.length) continue
        if (uniform(seed, 'unseen', rater, ratee, d) < 0.04) continue // "Didn't see enough"
        for (const skill of SKILLS) {
          const played = shared.filter((x) => !x.didNot[`${ratee}|${skill}`])
          if (!played.length) continue
          if (skill === 'bowl' && uniform(seed, 'missbowl', rater, ratee, d) < 0.06) continue
          const dayAvg = mean(played.map((x) => x.perf[`${ratee}|${skill}`]))
          const units = scenario.perDay
            ? [{ match: d, perf: dayAvg, team: played.at(-1).team }]
            : played.map((x) => ({
                match: x.match,
                perf: (1 - BLUR) * x.perf[`${ratee}|${skill}`] + BLUR * dayAvg,
                team: x.team,
              }))
          for (const unit of units) {
            const seen =
              unit.perf +
              raterBias(seed, rater) +
              PERCEPTION_SD * gauss(seed, 'see', rater, ratee, skill, d, unit.match)
            const honest = clamp(Math.round(seen), 1, 10)
            const ctx = { rater, ratee, skill, match: unit.match, day: d, seen, honest, seed }
            ctx.team = unit.team
            const score = scenario.rate ? scenario.rate(ctx) : honest
            if (score === null || score === undefined) continue
            matchRatings.push({ match: unit.match, day: d, rater, ratee, skill, score })
          }
        }
      }
    }
  }
  return { season0, matchRatings, games, nDays, truth, joins, perDay: !!scenario.perDay }
}

// Everyday leniency: most people are within half a point of each other.
const raterBias = (seed, rater) => 0.35 * gauss(seed, 'bias', rater)

function nearestTier(v) {
  let best = 1
  for (const t of [2, 3, 4])
    if (Math.abs(TIER_VALUE[t] - v) < Math.abs(TIER_VALUE[best] - v)) best = t
  return best
}

// Ratings as recompute_ratings() would leave them after match day `upToDay` (0 = at the reveal).
export function rate(season, upToDay = season.nDays) {
  const config = { ...DEFAULT_CONFIG, leagueMean: leagueMeanFromSeason0(season.season0) }
  const out = recompute({
    players: NAMES,
    matchRatings: season.matchRatings.filter((r) => r.day <= upToDay),
    season0: season.season0,
    config,
  })
  const by = {}
  for (const r of out.result) by[`${r.player}|${r.skill}`] = r
  const overall = Object.fromEntries(
    NAMES.map((n) => [n, overallOf(SKILLS.map((s) => by[`${n}|${s}`].rating))]),
  )
  return { by, overall, out, config }
}

// ------------------------------------------------------------------ measures

function ranks(values) {
  const sorted = [...values.entries()].sort((a, b) => b[1] - a[1])
  const r = new Array(values.length)
  sorted.forEach(([i], k) => (r[i] = k + 1))
  return r
}
function spearman(a, b) {
  const ra = ranks(a)
  const rb = ranks(b)
  const n = a.length
  const d2 = ra.reduce((s, x, i) => s + (x - rb[i]) ** 2, 0)
  return 1 - (6 * d2) / (n * (n * n - 1))
}
export const trueOverall = (season, n, d) => mean(SKILLS.map((s) => season.truth(n, s, d)))
function fitSlope(pts) {
  const mx = mean(pts.map((p) => p[0]))
  const my = mean(pts.map((p) => p[1]))
  return (
    pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) /
    pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0)
  )
}
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}
const summary = (xs) => ({
  mean: mean(xs),
  p5: pct(xs, 0.05),
  p95: pct(xs, 0.95),
  min: Math.min(...xs),
  max: Math.max(...xs),
})

// How close the final leaderboard is to the players' true levels.
function accuracy(season) {
  const r = rate(season)
  const t = NAMES.map((n) => trueOverall(season, n, season.nDays))
  const o = NAMES.map((n) => r.overall[n])
  const top3 = (xs) =>
    [...xs.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([i]) => i)
  const pts = NAMES.flatMap((n) =>
    SKILLS.map((s) => [season.truth(n, s, season.nDays), r.by[`${n}|${s}`].rating]),
  )
  return {
    rankCorrelation: spearman(t, o),
    top3Found: top3(o).filter((i) => top3(t).includes(i)).length,
    meanError: mean(pts.map(([a, b]) => Math.abs(a - b))),
    worstError: Math.max(...pts.map(([a, b]) => Math.abs(a - b))),
    gapKept: fitSlope(pts),
  }
}

// ------------------------------------------------------------------ scenarios

const honestTwin = (scenario) => ({
  ...scenario,
  rate: undefined,
  season0: undefined,
  completion: undefined,
})
const maxMove = (a, b) =>
  Math.max(
    ...Object.keys(a.by)
      .filter((k) => a.by[k].rating !== null && b.by[k].rating !== null)
      .map((k) => Math.abs(a.by[k].rating - b.by[k].rating)),
  )

export const SCENARIOS = [
  {
    id: 'baseline',
    title: 'A normal season',
    story:
      '12 colleagues, 10 match days of 1–3 games (about 20 games), 10–12 turn up, sides kept or reshuffled between games, ratings given after the day’s last game, 85% of players rate, some don’t bat or bowl in a game.',
    scenario: {},
    measure: accuracy,
  },
  {
    id: 'perday',
    title: 'One rating per day instead of per game',
    story:
      'The same seasons as the normal one, but each player gives one score per player for the whole day rather than one per game.',
    scenario: { perDay: true },
    seedAs: 'baseline',
    measure: accuracy,
  },
  {
    id: 'generous',
    title: 'One generous rater',
    story: 'Vikram scores everyone 8–10.',
    scenario: {
      rate: (c) => (c.rater === 'Vikram' ? clamp(Math.round(c.seen + 2.2), 8, 10) : c.honest),
    },
    paired: true,
  },
  {
    id: 'harsh',
    title: 'One harsh rater',
    story: 'Meera scores everyone 3–5.',
    scenario: {
      rate: (c) => (c.rater === 'Meera' ? clamp(Math.round(c.seen - 3.2), 3, 5) : c.honest),
    },
    paired: true,
  },
  {
    id: 'fence',
    title: 'One fence-sitter',
    story: 'Karan only ever gives 6, 7 or 8.',
    scenario: {
      rate: (c) =>
        c.rater === 'Karan' ? clamp(Math.round(7 + (c.seen - 7) * 0.35), 6, 8) : c.honest,
    },
    paired: true,
  },
  {
    id: 'friends',
    title: 'Two friends boost each other',
    story: 'Rohan and Kabir give each other +2 on everything, every game.',
    scenario: {
      rate: (c) =>
        (c.rater === 'Rohan' && c.ratee === 'Kabir') || (c.rater === 'Kabir' && c.ratee === 'Rohan')
          ? clamp(Math.round(c.seen + 2), 1, 10)
          : c.honest,
    },
    paired: true,
    focus: ['Rohan', 'Kabir'],
  },
  {
    id: 'clique',
    title: 'A clique of three games the system',
    story:
      'Rohan, Kabir and Meera give each other 10 on everything and everyone else 2 points less than they deserve.',
    scenario: {
      rate: (c) => {
        const gang = ['Rohan', 'Kabir', 'Meera']
        if (!gang.includes(c.rater)) return c.honest
        return gang.includes(c.ratee) ? 10 : clamp(Math.round(c.seen - 2), 1, 10)
      },
      season0: (c) => {
        const gang = ['Rohan', 'Kabir', 'Meera']
        if (!gang.includes(c.rater)) return c.honest
        return gang.includes(c.ratee) ? 4 : Math.max(1, c.honest - 1)
      },
    },
    paired: true,
    focus: ['Rohan', 'Kabir', 'Meera'],
  },
  {
    id: 'grudge',
    title: 'A grudge',
    story: 'Dev gives Sachin 3 points less than he deserves, every game.',
    scenario: {
      rate: (c) =>
        c.rater === 'Dev' && c.ratee === 'Sachin' ? clamp(Math.round(c.seen - 3), 1, 10) : c.honest,
    },
    paired: true,
    focus: ['Sachin'],
  },
  {
    id: 'teammates',
    title: 'Everyone favours their own side',
    story: 'Every rater gives teammates +1 and opponents −0.5.',
    scenario: {
      rate: (c) =>
        clamp(Math.round(c.seen + (c.team[c.rater] === c.team[c.ratee] ? 1 : -0.5)), 1, 10),
    },
    paired: true,
  },
  {
    id: 'lazy',
    title: 'Lazy raters',
    story: 'Three in ten rating sets are all 7s (one rater, one skill, one game).',
    scenario: {
      rate: (c) => (uniform(c.seed, 'lazy', c.rater, c.skill, c.day, c.match) < 0.3 ? 7 : c.honest),
    },
    paired: true,
  },
  {
    id: 'lowturnout',
    title: 'Only half the players rate',
    story: 'Rating completion drops to 50%.',
    scenario: { completion: 0.5 },
    paired: true,
  },
  {
    id: 'smalldays',
    title: 'Small match days',
    story:
      'The normal season, but only 6–8 turn up each day, so every player has at most 5–7 raters per game and fewer match scores reach the 4-rater minimum.',
    scenario: { turnout: [6, 8] },
    measure: accuracy,
  },
  {
    id: 'improver',
    title: 'A player who gets better',
    story: 'Kabir (5.5 overall in Season 0) improves steadily to 8.0 by day 4 and stays there.',
    scenario: {
      truth: (n, s, d) => base(n, s) + (n === 'Kabir' ? 2.5 * Math.min(1, d / 4) : 0),
      attend: (n, d, seed) => n === 'Kabir' || uniform(seed, 'attend', n, d) < 0.85,
    },
    trajectory: 'Kabir',
  },
  {
    id: 'decliner',
    title: 'A star who gets injured',
    story: 'Sachin (9.0) hurts his shoulder before day 4 and plays at 6.5 from then on.',
    scenario: {
      truth: (n, s, d) => base(n, s) - (n === 'Sachin' && d >= 4 ? 2.5 : 0),
      attend: (n, d, seed) => n === 'Sachin' || uniform(seed, 'attend', n, d) < 0.85,
    },
    trajectory: 'Sachin',
  },
  {
    id: 'badday',
    title: 'A star has one bad day',
    story:
      'Aman (9.0) has a shocker on day 5: out cheaply, expensive overs, dropped catches (−2.5 on every skill in every game that day).',
    scenario: {
      formShock: (n, s, d) => (n === 'Aman' && d === 5 ? -2.5 : 0),
      attend: (n, d, seed) => n === 'Aman' || uniform(seed, 'attend', n, d) < 0.85,
    },
    trajectory: 'Aman',
  },
  {
    id: 'newcomer',
    title: 'A strong newcomer mid-season',
    story:
      'Isha joins on day 4 with no Season 0, and is really an 8.5 all-rounder. With no Season 0 her rating is her match scores alone.',
    scenario: {
      joins: { Isha: 4 },
      truth: (n, s) => (n === 'Isha' ? 8.5 : base(n, s)),
      attend: (n, d, seed) => (n === 'Isha' ? d >= 4 : uniform(seed, 'attend', n, d) < 0.85),
    },
    trajectory: 'Isha',
  },
  {
    id: 'underrated',
    title: 'Season 0 gets someone wrong',
    story: 'Nobody knew Dev could bowl: Season 0 tiers him 2 points low on bowling.',
    scenario: {
      season0: (c) =>
        c.ratee === 'Dev' && c.skill === 'bowl' ? nearestTier(c.seen - 2) : c.honest,
      attend: (n, d, seed) => n === 'Dev' || uniform(seed, 'attend', n, d) < 0.85,
    },
    trajectory: 'Dev',
    trajectorySkill: 'bowl',
  },
  {
    id: 'parttimer',
    title: 'A part-timer',
    story: 'Priya (8.5) only turns up on 3 of the 10 match days.',
    scenario: {
      attend: (n, d, seed) =>
        n === 'Priya' ? [2, 5, 9].includes(d) : uniform(seed, 'attend', n, d) < 0.85,
    },
    focusAccuracy: 'Priya',
  },
  {
    id: 'specialist',
    title: 'A specialist bowler',
    story: 'Neha bowls at 9.5 but bats at 6.5: her skills should stay apart, not blur together.',
    scenario: {},
    specialist: 'Neha',
  },
]

// ------------------------------------------------------------------ run

// The season a scenario plays for seed k (scenarios with seedAs replay another one's seasons).
export const seasonOf = (def, k) => playSeason(def.scenario, `${def.seedAs ?? def.id}-${k}`)

export function runScenario(def, seeds) {
  const rows = []
  for (let k = 0; k < seeds; k++) {
    const season = seasonOf(def, k)
    if (def.measure) {
      rows.push(def.measure(season))
    } else if (def.paired) {
      const twin = playSeason(honestTwin(def.scenario), `${def.seedAs ?? def.id}-${k}`)
      const a = rate(season)
      const b = rate(twin)
      const row = { maxMove: maxMove(a, b) }
      if (def.focus) {
        row.focusGain = mean(def.focus.map((n) => a.overall[n] - b.overall[n]))
        const rankOf = (r, n) =>
          [...NAMES].sort((x, y) => r.overall[y] - r.overall[x]).indexOf(n) + 1
        row.focusRankChange = mean(def.focus.map((n) => rankOf(b, n) - rankOf(a, n)))
      }
      const t = NAMES.map((n) => trueOverall(season, n, season.nDays))
      row.rankCorrelation = spearman(
        t,
        NAMES.map((n) => a.overall[n]),
      )
      row.honestRankCorrelation = spearman(
        t,
        NAMES.map((n) => b.overall[n]),
      )
      rows.push(row)
    } else if (def.trajectory) {
      const name = def.trajectory
      const skill = def.trajectorySkill
      const level = (r) => (skill ? r.by[`${name}|${skill}`].rating : r.overall[name])
      const truthAt = (d) => (skill ? season.truth(name, skill, d) : trueOverall(season, name, d))
      const path = []
      for (let d = 0; d <= season.nDays; d++) {
        path.push({ day: d, rating: level(rate(season, d)), truth: truthAt(Math.max(d, 1)) })
      }
      rows.push({ path })
    } else if (def.focusAccuracy) {
      const n = def.focusAccuracy
      rows.push({ error: rate(season).overall[n] - trueOverall(season, n, season.nDays) })
    } else if (def.specialist) {
      const r = rate(season)
      const n = def.specialist
      rows.push({
        bowl: r.by[`${n}|bowl`].rating,
        bat: r.by[`${n}|bat`].rating,
        gap: r.by[`${n}|bowl`].rating - r.by[`${n}|bat`].rating,
      })
    }
  }
  return rows
}

export function summarise(def, rows) {
  if (def.trajectory) {
    // A newcomer has no rating before their first rated game: those seasons are left out of that
    // day's figures, and a day where nobody has one yet reports null.
    return {
      path: rows[0].path.map((p, d) => {
        const got = rows.map((r) => r.path[d].rating).filter((x) => x !== null)
        return { day: d, truth: p.truth, rated: got.length, ...(got.length ? summary(got) : {}) }
      }),
    }
  }
  const keys = Object.keys(rows[0])
  return Object.fromEntries(keys.map((k) => [k, summary(rows.map((r) => r[k]))]))
}

export function runAll(seedCount) {
  return SCENARIOS.map((def) => {
    const seeds = def.trajectory ? Math.max(20, Math.round(seedCount / 4)) : seedCount
    return {
      id: def.id,
      title: def.title,
      story: def.story,
      seeds,
      ...summarise(def, runScenario(def, seeds)),
    }
  })
}

// ------------------------------------------------------------------ command line

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argSeeds = process.argv.indexOf('--seeds')
  const results = runAll(argSeeds > 0 ? Number(process.argv[argSeeds + 1]) : 200)
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify({ results, pool: POOL, days: DAYS }))
  } else {
    const f = (x) => (typeof x === 'number' ? x.toFixed(3) : x)
    for (const r of results) {
      console.log(`\n${r.id} · ${r.title} (${r.seeds} seasons)\n  ${r.story}`)
      if (r.path) {
        for (const p of r.path) {
          console.log(
            `  after day ${String(p.day).padStart(2)}: truth ${p.truth.toFixed(2)}  rating ${f(p.mean ?? '—')} (5–95%: ${f(p.p5 ?? '—')}–${f(p.p95 ?? '—')})`,
          )
        }
        continue
      }
      for (const [k, v] of Object.entries(r)) {
        if (!v || typeof v !== 'object') continue
        const low = k.includes('Correlation') || k === 'top3Found' || k === 'gapKept'
        console.log(
          `  ${k.padEnd(22)} mean ${f(v.mean)}  5% ${f(v.p5)}  95% ${f(v.p95)}  worst ${f(low ? v.min : v.max)}`,
        )
      }
    }
  }
}
