// Box cricket season simulator: stress-tests the ranking pipeline with real-life situations.
//
//   node supabase/tests/fixtures/simulate.mjs              # every scenario, summary table
//   node supabase/tests/fixtures/simulate.mjs --json       # machine-readable results
//   node supabase/tests/fixtures/simulate.mjs --seeds 50   # fewer seasons per scenario (faster)
//
// A test tool, not app code (the app ranks only in Postgres). Each scenario plays many seasons of
// 6-a-side box cricket among 12 colleagues: who turns up, how each player actually performs on the
// day, and how each rater perceives and scores it. Every random draw is keyed by (season, match,
// player, ...), so a scenario and its honest twin see exactly the same matches; only the behaviour
// under test differs. That isolates its effect.

import { SKILLS, groupBy, leagueMeanFromSeason0, mean, recompute } from './pipeline.mjs'
import { DEFAULT_CONFIG, TIER_VALUE } from './pipeline.mjs'

// ------------------------------------------------------------------ the league
// True level per skill (bat, bowl, field). The top six are Jerry's colleagues' profiles under
// made-up names (2026-10-30); the rest fill out a typical office spread.
const POOL = [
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
const NAMES = POOL.map((p) => p[0])
const BASE = Object.fromEntries(POOL)

// How much a player's performance swings from day to day, per skill (box cricket batting is
// streaky: one ball can end an innings), and how noisy one rater's view of it is.
const FORM_SD = { bat: 0.9, bowl: 0.7, field: 0.5 }
const PERCEPTION_SD = 0.7
const SEASON0_SD = 0.9 // general impression before any match
const MATCHES = 15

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
 *   truth(name, skill, match) → true level that day (defaults to BASE),
 *   joins: { name: firstMatch },   // newcomers; no Season 0 rows
 *   attend(name, match, seed) → bool override,
 *   rate(ctx) → score | null        // behaviour override for one rating; ctx.honest is the default
 *   season0(ctx) → tier | null      // behaviour override for one Season 0 answer
 *   formShock(name, skill, match) → extra performance that day (e.g. −3 for a duck)
 *   completion: share of attending raters who submit (default 0.85)
 *   matches: number of matches (default 15)
 * }
 */
function playSeason(scenario, seed) {
  const nMatches = scenario.matches ?? MATCHES
  const truth = scenario.truth ?? ((n, s) => BASE[n][SKILLS.indexOf(s)])
  const joins = scenario.joins ?? {}
  const inLeague = (n, m) => (joins[n] ?? 1) <= m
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

  // Matches.
  const matchRatings = []
  const rosters = []
  for (let m = 1; m <= nMatches; m++) {
    let roster = NAMES.filter((n) => inLeague(n, m)).filter((n) =>
      scenario.attend ? scenario.attend(n, m, seed) : uniform(seed, 'attend', n, m) < 0.85,
    )
    // Top up to 10 from whoever is in the league (box cricket needs two sides of five or more).
    for (const n of NAMES.filter((x) => inLeague(x, m) && !roster.includes(x)).sort(
      (a, b) => uniform(seed, 'topup', a, m) - uniform(seed, 'topup', b, m),
    )) {
      if (roster.length >= 10) break
      roster.push(n)
    }
    // Sides by snake on true overall, which is roughly what the balancer produces.
    const overall = (n) => mean(SKILLS.map((s) => truth(n, s, m)))
    const order = [...roster].sort((a, b) => overall(b) - overall(a))
    const team = Object.fromEntries(order.map((n, i) => [n, [0, 3].includes(i % 4) ? 'A' : 'B']))
    rosters.push({ match: m, roster, team })

    // What actually happened on the day.
    const perf = {}
    const didNot = {}
    for (const n of roster) {
      for (const s of SKILLS) {
        perf[`${n}|${s}`] =
          truth(n, s, m) +
          FORM_SD[s] * gauss(seed, 'form', n, s, m) +
          (scenario.formShock?.(n, s, m) ?? 0)
      }
      // Some players don't get a bat (top order bats through) or don't bowl that day.
      didNot[`${n}|bat`] = uniform(seed, 'nobat', n, m) < 0.12
      didNot[`${n}|bowl`] = uniform(seed, 'nobowl', n, m) < 0.15
      didNot[`${n}|field`] = false
    }

    for (const rater of roster) {
      if (uniform(seed, 'submits', rater, m) >= completion) continue
      for (const ratee of roster) {
        if (ratee === rater) continue
        if (uniform(seed, 'unseen', rater, ratee, m) < 0.04) continue // "Didn't see enough"
        for (const skill of SKILLS) {
          if (didNot[`${ratee}|${skill}`]) continue
          if (skill === 'bowl' && uniform(seed, 'missbowl', rater, ratee, m) < 0.06) continue
          const seen =
            perf[`${ratee}|${skill}`] +
            raterBias(seed, rater) +
            PERCEPTION_SD * gauss(seed, 'see', rater, ratee, skill, m)
          const honest = clamp(Math.round(seen), 1, 10)
          const ctx = { rater, ratee, skill, match: m, seen, honest, team, seed }
          const score = scenario.rate ? scenario.rate(ctx) : honest
          if (score === null || score === undefined) continue
          matchRatings.push({ match: m, rater, ratee, skill, score })
        }
      }
    }
  }
  return { season0, matchRatings, rosters, nMatches, truth, joins }
}

// Everyday leniency: most people are within half a point of each other.
const raterBias = (seed, rater) => 0.35 * gauss(seed, 'bias', rater)

function nearestTier(v) {
  let best = 1
  for (const t of [2, 3, 4])
    if (Math.abs(TIER_VALUE[t] - v) < Math.abs(TIER_VALUE[best] - v)) best = t
  return best
}

function rate(season, upToMatch = season.nMatches) {
  const config = { ...DEFAULT_CONFIG, leagueMean: leagueMeanFromSeason0(season.season0) }
  const out = recompute({
    players: NAMES,
    matchRatings: season.matchRatings.filter((r) => r.match <= upToMatch),
    season0: season.season0,
    config,
    onNoPrior: 'leagueSkillMean',
  })
  const by = {}
  for (const r of out.result) by[`${r.player}|${r.skill}`] = r
  const overall = Object.fromEntries(
    NAMES.map((n) => [n, mean(SKILLS.map((s) => by[`${n}|${s}`].rating))]),
  )
  return { by, overall, out }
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
const trueOverall = (season, n, m) => mean(SKILLS.map((s) => season.truth(n, s, m)))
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

// ------------------------------------------------------------------ scenarios

const honestTwin = (scenario) => ({
  ...scenario,
  rate: undefined,
  season0: undefined,
  completion: undefined,
})
const maxMove = (a, b) =>
  Math.max(...Object.keys(a.by).map((k) => Math.abs(a.by[k].rating - b.by[k].rating)))

const SCENARIOS = [
  {
    id: 'baseline',
    title: 'A normal season',
    story:
      '12 colleagues, 15 matches, 10–12 turn up each week, honest raters with everyday leniency, 85% submit ratings, some players don’t bat or bowl on a given day.',
    scenario: {},
    measure(season) {
      const r = rate(season)
      const t = NAMES.map((n) => trueOverall(season, n, season.nMatches))
      const o = NAMES.map((n) => r.overall[n])
      const top3True = [...t.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([i]) => i)
      const top3Got = [...o.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([i]) => i)
      const pts = NAMES.flatMap((n) =>
        SKILLS.map((s) => [season.truth(n, s, season.nMatches), r.by[`${n}|${s}`].rating]),
      )
      return {
        rankCorrelation: spearman(t, o),
        top3Found: top3Got.filter((i) => top3True.includes(i)).length,
        meanError: mean(pts.map(([a, b]) => Math.abs(a - b))),
        worstError: Math.max(...pts.map(([a, b]) => Math.abs(a - b))),
        gapKept: fitSlope(pts),
      }
    },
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
    story: 'Rohan and Kabir give each other +2 on everything, every match.',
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
    story: 'Dev gives Sachin 3 points less than he deserves, every match.',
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
    story: 'Three in ten rating sets are all 7s (one rater, one skill, one match).',
    scenario: {
      rate: (c) => (uniform(c.seed, 'lazy', c.rater, c.skill, c.match) < 0.3 ? 7 : c.honest),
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
    id: 'improver',
    title: 'A player who gets better',
    story: 'Kabir (5.5 overall in Season 0) improves steadily to 8.0 by match 6 and stays there.',
    scenario: {
      truth: (n, s, m) => {
        const b = BASE[n][SKILLS.indexOf(s)]
        if (n !== 'Kabir') return b
        return b + 2.5 * Math.min(1, m / 6)
      },
      attend: (n, m, seed) => n === 'Kabir' || uniform(seed, 'attend', n, m) < 0.85,
    },
    trajectory: 'Kabir',
  },
  {
    id: 'decliner',
    title: 'A star who gets injured',
    story: 'Sachin (9.0) hurts his shoulder before match 6 and plays at 6.5 from then on.',
    scenario: {
      truth: (n, s, m) => {
        const b = BASE[n][SKILLS.indexOf(s)]
        return n === 'Sachin' && m >= 6 ? b - 2.5 : b
      },
      attend: (n, m, seed) => n === 'Sachin' || uniform(seed, 'attend', n, m) < 0.85,
    },
    trajectory: 'Sachin',
  },
  {
    id: 'badday',
    title: 'A star has one bad day',
    story:
      'Aman (9.0) has a shocker in match 8: out first ball, hit for 20 in his over, drops two catches (−3 on every skill).',
    scenario: {
      formShock: (n, s, m) => (n === 'Aman' && m === 8 ? -3 : 0),
      attend: (n, m, seed) => n === 'Aman' || uniform(seed, 'attend', n, m) < 0.85,
    },
    trajectory: 'Aman',
  },
  {
    id: 'newcomer',
    title: 'A strong newcomer mid-season',
    story: 'Isha joins at match 6 with no Season 0, and is really an 8.5 all-rounder.',
    scenario: {
      joins: { Isha: 6 },
      truth: (n, s) => (n === 'Isha' ? 8.5 : BASE[n][SKILLS.indexOf(s)]),
      attend: (n, m, seed) => (n === 'Isha' ? m >= 6 : uniform(seed, 'attend', n, m) < 0.85),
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
      attend: (n, m, seed) => n === 'Dev' || uniform(seed, 'attend', n, m) < 0.85,
    },
    trajectory: 'Dev',
    trajectorySkill: 'bowl',
  },
  {
    id: 'parttimer',
    title: 'A part-timer',
    story: 'Priya (8.5) only turns up for 4 of the 15 matches.',
    scenario: {
      attend: (n, m, seed) =>
        n === 'Priya' ? [3, 7, 11, 14].includes(m) : uniform(seed, 'attend', n, m) < 0.85,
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

function runScenario(def, seeds) {
  const rows = []
  for (let k = 0; k < seeds; k++) {
    const seed = `${def.id}-${k}`
    const season = playSeason(def.scenario, seed)
    if (def.measure) {
      rows.push(def.measure(season))
    } else if (def.paired) {
      const twin = playSeason(honestTwin(def.scenario), seed)
      const a = rate(season)
      const b = rate(twin)
      const row = { maxMove: maxMove(a, b) }
      if (def.focus) {
        row.focusGain = mean(def.focus.map((n) => a.overall[n] - b.overall[n]))
        const rankOf = (r, n) =>
          [...NAMES].sort((x, y) => r.overall[y] - r.overall[x]).indexOf(n) + 1
        row.focusRankChange = mean(def.focus.map((n) => rankOf(b, n) - rankOf(a, n)))
      }
      const t = NAMES.map((n) => trueOverall(season, n, season.nMatches))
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
      const truthAt = (m) => (skill ? season.truth(name, skill, m) : trueOverall(season, name, m))
      const path = []
      for (let m = 0; m <= season.nMatches; m++) {
        const r = rate(season, m)
        path.push({ match: m, rating: level(r), truth: truthAt(Math.max(m, 1)) })
      }
      rows.push({ path })
    } else if (def.focusAccuracy) {
      const r = rate(season)
      const n = def.focusAccuracy
      rows.push({ error: r.overall[n] - trueOverall(season, n, season.nMatches) })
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

function summarise(def, rows) {
  if (def.trajectory) {
    const n = rows[0].path.length
    return {
      path: Array.from({ length: n }, (_, m) => ({
        match: m,
        truth: rows[0].path[m].truth,
        ...summary(rows.map((r) => r.path[m].rating)),
      })),
    }
  }
  const keys = Object.keys(rows[0])
  return Object.fromEntries(keys.map((k) => [k, summary(rows.map((r) => r[k]))]))
}

const argSeeds = process.argv.indexOf('--seeds')
const SEEDS = argSeeds > 0 ? Number(process.argv[argSeeds + 1]) : 200
const results = SCENARIOS.map((def) => {
  const seeds = def.trajectory ? Math.max(20, Math.round(SEEDS / 4)) : SEEDS
  return {
    id: def.id,
    title: def.title,
    story: def.story,
    seeds,
    ...summarise(def, runScenario(def, seeds)),
  }
})

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify({ results, pool: POOL, matches: MATCHES }))
} else {
  const f = (x) => (typeof x === 'number' ? x.toFixed(3) : x)
  for (const r of results) {
    console.log(`\n${r.id} · ${r.title} (${r.seeds} seasons)\n  ${r.story}`)
    if (r.path) {
      for (const p of r.path.filter((p) => [0, 1, 3, 5, 6, 8, 9, 10, 12, 15].includes(p.match))) {
        console.log(
          `  after ${String(p.match).padStart(2)}: truth ${p.truth.toFixed(2)}  rating ${f(p.mean)} (5–95%: ${f(p.p5)}–${f(p.p95)})`,
        )
      }
      continue
    }
    for (const [k, v] of Object.entries(r)) {
      if (!v || typeof v !== 'object') continue
      console.log(
        `  ${k.padEnd(22)} mean ${f(v.mean)}  5% ${f(v.p5)}  95% ${f(v.p95)}  worst ${f(k.includes('Correlation') || k === 'top3Found' || k === 'gapKept' ? v.min : v.max)}`,
      )
    }
  }
}
