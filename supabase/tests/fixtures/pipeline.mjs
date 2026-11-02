// The ranking pipeline from docs/PLAN.md → "Ranking pipeline", as a test oracle.
//
// Not app code: the app computes rankings only in Postgres (recompute_ratings(), Task 10). This
// module re-derives the same numbers independently so tests can check the SQL against them. It is
// shared by ratings.gen.mjs (the Task 9 fixture) and simulate.mjs (box cricket seasons).

export const SKILLS = ['bat', 'bowl', 'field']
export const TIER_VALUE = { 1: 2.0, 2: 5.0, 3: 7.5, 4: 9.5 }

// app_config defaults. leagueMean is replaced by the Season 0 average at the reveal.
export const DEFAULT_CONFIG = {
  priorWeight: 3,
  decay: 0.85,
  season0Decay: 0.93,
  shrink: 10,
  leagueMean: 6.5,
}

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length

export function groupBy(rows, key) {
  const m = new Map()
  for (const r of rows) {
    const k = key(r)
    if (!m.has(k)) m.set(k, [])
    m.get(k).push(r)
  }
  return m
}

export function isStraightLine(scores) {
  return scores.length >= 4 && scores.every((s) => s === scores[0])
}

// How many scores to drop at each end: none below 5 raters, one at 5–7, two at 8 or more. Dropping
// two blunts a clique scoring its own members 10 (decision 2026-10-30, Jerry).
export const trimCount = (n) => (n >= 8 ? 2 : n >= 5 ? 1 : 0)

// Fewest scores that make a result. A match score needs 4 raters: with 3, two colleagues comparing
// notes could work out the third's score from a rating built on that one match (decision
// 2026-11-02, Jerry). A Season 0 prior still needs only 3.
export const MIN_MATCH_RATERS = 4
export const MIN_SEASON0_RATERS = 3

export function trimmedMean(xs, minN = MIN_SEASON0_RATERS) {
  if (xs.length < minN) return null
  const t = trimCount(xs.length)
  const s = [...xs].sort((a, b) => a - b)
  return mean(t ? s.slice(t, -t) : s)
}

// Overall is the mean of the skills that have a rating; null when none do.
export function overallOf(ratings) {
  const xs = ratings.filter((r) => r !== null)
  return xs.length ? mean(xs) : null
}

// What private.reveal_season0() stores as app_config.league_mean.
export function leagueMeanFromSeason0(season0) {
  const vals = season0.filter((r) => r.tier !== null).map((r) => TIER_VALUE[r.tier])
  return vals.length ? mean(vals) : DEFAULT_CONFIG.leagueMean
}

// Offsets are measured from league_mean, the Season 0 average frozen at the reveal, not the live
// mean of match ratings (decisions 2026-10-30, Jerry).
function offsets(rows, value, config) {
  const out = new Map()
  for (const [rater, rs] of groupBy(rows, (r) => r.rater)) {
    const n = rs.length
    out.set(rater, ((mean(rs.map(value)) - config.leagueMean) * n) / (n + config.shrink))
  }
  return { dataMean: rows.length ? mean(rows.map(value)) : null, offsets: out }
}

/**
 * matchRatings: { match, rater, ratee, skill, score }; match numbers are in play order.
 * season0: { rater, ratee, skill, tier | null }.
 * A skill with no prior (fewer than 3 Season 0 raters, or a newcomer) blends match scores alone;
 * no league average stands in for it. With neither, the rating is null (decision 2026-10-30, Jerry).
 */
export function recompute({
  players,
  matchRatings,
  season0,
  config = DEFAULT_CONFIG,
  roundMatchScores = false,
}) {
  const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100

  // 1. Straight-line filter on raw scores, per (match, rater, skill).
  const groups = groupBy(matchRatings, (r) => `${r.match}|${r.rater}|${r.skill}`)
  const surviving = [...groups.values()]
    .filter((g) => !isStraightLine(g.map((r) => r.score)))
    .flat()

  // 2. Calibration over what survived.
  const cal = offsets(surviving, (r) => r.score, config)

  // 3. Per (ratee, match, skill) trimmed mean, n ≥ 4.
  const matchScores = []
  for (const [, rs] of groupBy(surviving, (r) => `${r.ratee}|${r.match}|${r.skill}`)) {
    const vals = rs.map((r) => r.score - cal.offsets.get(r.rater))
    const score = trimmedMean(vals, MIN_MATCH_RATERS)
    if (score === null) continue
    const { ratee, match, skill } = rs[0]
    matchScores.push({
      player: ratee,
      match,
      skill,
      score: roundMatchScores ? round2(score) : score,
      raters: vals.length,
    })
  }

  // 4. Season 0 prior: tier map, calibration within Season 0, trimmed mean, n ≥ 3.
  const s0 = season0.filter((r) => r.tier !== null)
  const s0cal = offsets(s0, (r) => TIER_VALUE[r.tier], config)
  const calibratedS0 = (r) => TIER_VALUE[r.tier] - s0cal.offsets.get(r.rater)
  const priors = new Map()
  for (const [key, rs] of groupBy(s0, (r) => `${r.ratee}|${r.skill}`)) {
    priors.set(key, trimmedMean(rs.map(calibratedS0)))
  }

  // 5. Decay-weighted blend; k = later matches with a score for the same skill.
  const scoresBy = groupBy(matchScores, (s) => `${s.player}|${s.skill}`)
  const result = []
  for (const name of players) {
    const ratedMatches = new Set(matchScores.filter((s) => s.player === name).map((s) => s.match))
    const s0raters = new Set(s0.filter((r) => r.ratee === name).map((r) => r.rater))
    for (const skill of SKILLS) {
      const prior = priors.get(`${name}|${skill}`) ?? null
      const mine = [...(scoresBy.get(`${name}|${skill}`) ?? [])].sort((a, b) => a.match - b.match)
      // Season 0 fades by season0_decay per rated match in this skill (decision 2026-10-30, Jerry).
      const w0 = prior === null ? 0 : config.priorWeight * config.season0Decay ** mine.length
      let num = w0 * (prior ?? 0)
      let den = w0
      mine.forEach((s, i) => {
        const w = config.decay ** (mine.length - 1 - i)
        num += w * s.score
        den += w
      })
      result.push({
        player: name,
        skill,
        rating: den > 0 ? num / den : null,
        prior,
        ratedMatches: ratedMatches.size,
        season0Raters: s0raters.size,
        provisional: ratedMatches.size < 3 && s0raters.size < 5,
      })
    }
  }
  return { result, matchScores, cal, s0cal, priors, surviving }
}
