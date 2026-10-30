// Generates supabase/tests/fixtures/ratings.sql (Task 9) and its expected values.
//
//   node supabase/tests/fixtures/ratings.gen.mjs > supabase/tests/fixtures/ratings.sql
//   node supabase/tests/fixtures/ratings.gen.mjs --report     # checks and a worked example
//
// This is a test oracle, not app code. The app computes rankings only in Postgres
// (recompute_ratings(), Task 10); this script re-derives the same numbers independently from
// docs/PLAN.md → "Ranking pipeline" so the SQL can be checked against them. It is deterministic:
// the same seed always writes the same file.

const PLAYERS = [
  // name,    abbr,  true bat / bowl / field, rater bias (match ratings and Season 0)
  ['Aman', 'Ama', [8.5, 9.5, 9.0], 0.3], // all-rounder, 9 overall
  ['Priya', 'Pri', [8.5, 8.0, 9.0], -0.2], // all-rounder, 8.5
  ['Isha', 'Ish', [7.5, 6.0, 7.0], 0.0],
  ['Sachin', 'Sac', [9.5, 8.5, 9.0], 0.5], // all-rounder, 9
  ['Neha', 'Neh', [6.5, 9.5, 8.0], -0.4], // bowler, 8
  ['Karan', 'Kar', [7.0, 7.5, 7.0], 0.2],
  ['Rohan', 'Roh', [5.5, 7.0, 6.0], -0.3],
  ['Meera', 'Mee', [6.0, 6.0, 7.5], 0.0], // the harsh rater (scores 3–5)
  ['Vikram', 'Vik', [6.5, 7.0, 5.5], 0.0], // the generous rater (scores 8–10)
  ['Arjun', 'Arj', [7.5, 8.5, 8.0], 0.1], // bowling all-rounder, 8
  ['Dev', 'Dev', [8.0, 7.0, 7.5], -0.5], // batting all-rounder, 7.5
  ['Kabir', 'Kab', [5.5, 5.0, 6.0], 0.4],
]
const NAMES = PLAYERS.map((p) => p[0])
const SKILLS = ['bat', 'bowl', 'field']
const GENEROUS = 'Vikram'
const HARSH = 'Meera'
// How far above / below the truth the two extreme raters score, before clamping to 8–10 and 3–5.
const GENEROUS_LIFT = 2.0
const HARSH_DROP = 3.5
const STRAIGHT_LINE = { match: 3, rater: 'Rohan', skill: 'bat', score: 7 }
const THIN = { match: 5, ratee: 'Kabir', skill: 'bowl', raters: ['Aman', 'Karan'] }
const NEWCOMER = { name: 'Isha', knownBy: ['Sachin', 'Priya', 'Arjun', 'Karan'] }

// Rosters in play order; the first two are the captains (A, B), the rest alternate A, B, ...
const CORE = ['Aman', 'Priya', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Arjun', 'Dev', 'Kabir']
const MATCHES = [
  { no: 1, roster: rotate(CORE, 0).concat(HARSH) },
  { no: 2, roster: rotate(CORE, 2).concat(GENEROUS) },
  { no: 3, roster: rotate(CORE, 4).concat('Isha', HARSH) },
  {
    no: 4,
    roster: rotate(CORE, 6)
      .filter((n) => n !== 'Dev')
      .concat(GENEROUS, 'Dev'),
  },
  { no: 5, roster: rotate(CORE, 1).concat('Isha') },
]

// app_config defaults. leagueMean is set from Season 0 below, as reveal_season0() does.
const CONFIG = { priorWeight: 3, decay: 0.85, season0Decay: 0.93, shrink: 10, leagueMean: 6.5 }
const TIER_VALUE = { 1: 2.0, 2: 5.0, 3: 7.5, 4: 9.5 }

function rotate(list, k) {
  return list.slice(k).concat(list.slice(0, k))
}

// ------------------------------------------------------------------ deterministic data

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = mulberry32(20261030)
const noise = (spread) => (rand() + rand() + rand() - 1.5) * spread // roughly normal, σ ≈ 0.5·spread
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const player = (name) => PLAYERS.find((p) => p[0] === name)
const truth = (name, skill) => player(name)[2][SKILLS.indexOf(skill)]
const bias = (name) => player(name)[3]

function rawScore(rater, ratee, skill) {
  const t = truth(ratee, skill)
  if (rater === GENEROUS) return clamp(Math.round(t + GENEROUS_LIFT + noise(1.6)), 8, 10)
  if (rater === HARSH) return clamp(Math.round(t - HARSH_DROP + noise(1.6)), 3, 5)
  return clamp(Math.round(t + bias(rater) + noise(1.8)), 1, 10)
}

// matchRatings: { match, rater, ratee, skill, score }
const matchRatings = []
for (const m of MATCHES) {
  for (const rater of m.roster) {
    for (const skill of SKILLS) {
      for (const ratee of m.roster) {
        if (ratee === rater) continue
        let score = rawScore(rater, ratee, skill)
        const thin = m.no === THIN.match && ratee === THIN.ratee && skill === THIN.skill
        if (thin && !THIN.raters.includes(rater)) continue // "Didn't bowl"
        if (!thin && skill === 'bowl' && rand() < 0.08) continue // skipped: didn't see them bowl
        const sl = STRAIGHT_LINE
        if (m.no === sl.match && rater === sl.rater && skill === sl.skill) score = sl.score
        matchRatings.push({ match: m.no, rater, ratee, skill, score })
      }
    }
  }
}

function nearestTier(v) {
  let best = 1
  for (const t of [1, 2, 3, 4])
    if (Math.abs(TIER_VALUE[t] - v) < Math.abs(TIER_VALUE[best] - v)) best = t
  return best
}

// season0: { rater, ratee, skill, tier | null }, absent = never answered
const season0 = []
for (const rater of NAMES) {
  for (const skill of SKILLS) {
    for (const ratee of NAMES) {
      if (ratee === rater) continue
      let tier = nearestTier(truth(ratee, skill) + bias(rater) + noise(1.6))
      if (ratee === NEWCOMER.name && !NEWCOMER.knownBy.includes(rater)) tier = null
      else if (rater === NEWCOMER.name && rand() < 0.5)
        tier = null // new, doesn't know everyone
      else if (rand() < 0.07) tier = null // "Not sure"
      if (rater === 'Dev' && skill === 'field' && ['Rohan', 'Kabir'].includes(ratee)) continue // unanswered
      season0.push({ rater, ratee, skill, tier })
    }
  }
}

// ------------------------------------------------------------------ the pipeline (docs/PLAN.md)

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length

function isStraightLine(scores) {
  return scores.length >= 4 && scores.every((s) => s === scores[0])
}

function trimmedMean(xs) {
  if (xs.length < 3) return null
  const s = [...xs].sort((a, b) => a - b)
  return mean(xs.length >= 5 ? s.slice(1, -1) : s)
}

// Offsets are measured from league_mean, the Season 0 average frozen at the reveal, not the live
// mean of match ratings (decisions 2026-10-30, Jerry).
function offsets(rows, value) {
  const byRater = groupBy(rows, (r) => r.rater)
  const out = new Map()
  for (const [rater, rs] of byRater) {
    const n = rs.length
    out.set(rater, ((mean(rs.map(value)) - CONFIG.leagueMean) * n) / (n + CONFIG.shrink))
  }
  return { dataMean: mean(rows.map(value)), offsets: out }
}

function groupBy(rows, key) {
  const m = new Map()
  for (const r of rows) {
    const k = key(r)
    if (!m.has(k)) m.set(k, [])
    m.get(k).push(r)
  }
  return m
}

function recompute(ratings, { roundMatchScores = false } = {}) {
  // 1. Straight-line filter on raw scores, per (match, rater, skill).
  const groups = groupBy(ratings, (r) => `${r.match}|${r.rater}|${r.skill}`)
  const surviving = [...groups.values()]
    .filter((g) => !isStraightLine(g.map((r) => r.score)))
    .flat()

  // 2. Calibration over what survived.
  const cal = offsets(surviving, (r) => r.score)

  // 3. Per (ratee, match, skill) trimmed mean, n ≥ 3.
  const matchScores = []
  for (const [, rs] of groupBy(surviving, (r) => `${r.ratee}|${r.match}|${r.skill}`)) {
    const vals = rs.map((r) => r.score - cal.offsets.get(r.rater))
    const score = trimmedMean(vals)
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
  const s0cal = offsets(s0, (r) => TIER_VALUE[r.tier])
  const priors = new Map()
  for (const [key, rs] of groupBy(s0, (r) => `${r.ratee}|${r.skill}`)) {
    priors.set(key, trimmedMean(rs.map((r) => TIER_VALUE[r.tier] - s0cal.offsets.get(r.rater))))
  }

  // 5. Decay-weighted blend; k = later matches with a score for the same skill.
  const result = []
  for (const name of NAMES) {
    const ratedMatches = new Set(matchScores.filter((s) => s.player === name).map((s) => s.match))
    const s0raters = new Set(s0.filter((r) => r.ratee === name).map((r) => r.rater))
    for (const skill of SKILLS) {
      const prior = priors.get(`${name}|${skill}`)
      if (prior == null) throw new Error(`${name} ${skill} has no prior; the fixture avoids that`)
      const mine = matchScores
        .filter((s) => s.player === name && s.skill === skill)
        .sort((a, b) => a.match - b.match)
      // Season 0 fades by season0_decay per rated match in this skill (decision 2026-10-30, Jerry).
      const w0 = CONFIG.priorWeight * CONFIG.season0Decay ** mine.length
      let num = w0 * prior
      let den = w0
      mine.forEach((s, i) => {
        const w = CONFIG.decay ** (mine.length - 1 - i)
        num += w * s.score
        den += w
      })
      result.push({
        player: name,
        skill,
        rating: num / den,
        prior,
        ratedMatches: ratedMatches.size,
        season0Raters: s0raters.size,
        provisional: ratedMatches.size < 3 && s0raters.size < 5,
      })
    }
  }
  return { result, matchScores, cal, s0cal, priors, surviving }
}

const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100

// ------------------------------------------------------------------ checks

function check(cond, msg) {
  if (!cond && process.argv.includes('--report')) console.log(`CHECK FAILED: ${msg}`)
  else if (!cond) throw new Error(`fixture check failed: ${msg}`)
}

CONFIG.leagueMean = mean(season0.filter((r) => r.tier !== null).map((r) => TIER_VALUE[r.tier]))
const full = recompute(matchRatings)
const maxMove = (other) =>
  Math.max(...full.result.map((r, i) => Math.abs(r.rating - other.result[i].rating)))
const withoutGenerous = recompute(matchRatings.filter((r) => r.rater !== GENEROUS))
const withoutHarsh = recompute(matchRatings.filter((r) => r.rater !== HARSH))
const rounded = recompute(matchRatings, { roundMatchScores: true })

for (const [who, lo, hi, mLo, mHi] of [
  [GENEROUS, 8, 10, 8.7, 9.3],
  [HARSH, 3, 5, 3.7, 4.3],
]) {
  const mine = matchRatings.filter((r) => r.rater === who)
  check(
    mine.every((r) => r.score >= lo && r.score <= hi),
    `${who} stays within ${lo}–${hi}`,
  )
  check(mean(mine.map((r) => r.score)) >= mLo, `${who} mean ≥ ${mLo}`)
  check(mean(mine.map((r) => r.score)) <= mHi, `${who} mean ≤ ${mHi}`)
}
for (const [key, g] of groupBy(matchRatings, (r) => `${r.match}|${r.rater}|${r.skill}`)) {
  const sl = `${STRAIGHT_LINE.match}|${STRAIGHT_LINE.rater}|${STRAIGHT_LINE.skill}`
  check(
    isStraightLine(g.map((r) => r.score)) === (key === sl),
    `straight line only at ${sl} (${key})`,
  )
}
for (const [key, g] of groupBy(matchRatings, (r) => `${r.match}|${r.ratee}|${r.skill}`)) {
  const thin = `${THIN.match}|${THIN.ratee}|${THIN.skill}`
  check(g.length >= 3 || key === thin, `only ${thin} has fewer than 3 raters (${key})`)
}
check(withoutGenerous.result.length === 36, '36 ratings')
check(maxMove(withoutGenerous) <= 0.07, `generous rater moves ≤ 0.07 (${maxMove(withoutGenerous)})`)
check(maxMove(withoutHarsh) <= 0.07, `harsh rater moves ≤ 0.07 (${maxMove(withoutHarsh)})`)
// Rounding stored match scores to 2 dp first must not matter: a move under 0.005 keeps the
// rounded rating within one step (0.01) of the expected value, which the tests allow.
check(maxMove(rounded) < 0.005, 'rounding match scores to 2 dp changes no rating by 0.005')
for (const m of MATCHES) check(m.roster.length >= 10, `match ${m.no} has ≥ 10 players`)
const isha = full.result.filter((r) => r.player === NEWCOMER.name)
check(
  isha.every((r) => r.provisional && r.ratedMatches === 2),
  'Isha is provisional on 2 matches',
)
check(full.result.filter((r) => r.provisional).length === 3, 'only Isha is provisional')
// ------------------------------------------------------------------ output

if (process.argv.includes('--report')) report()
else process.stdout.write(sql())

function report() {
  const f = (x) => x.toFixed(4)
  console.log(
    'data mean: match ratings',
    f(full.cal.dataMean),
    '· Season 0',
    f(full.s0cal.dataMean),
  )
  console.log(
    'max move without generous',
    f(maxMove(withoutGenerous)),
    '· without harsh',
    f(maxMove(withoutHarsh)),
  )
  console.log('max move if match scores are rounded first', f(maxMove(rounded)))
  console.log('offsets', [...full.cal.offsets].map(([k, v]) => `${k} ${f(v)}`).join(', '))
  console.log('s0 offsets', [...full.s0cal.offsets].map(([k, v]) => `${k} ${f(v)}`).join(', '))
  for (const r of full.result) {
    console.log(
      r.player.padEnd(7),
      r.skill.padEnd(5),
      f(r.rating),
      'prior',
      f(r.prior),
      r.ratedMatches,
      r.season0Raters,
      r.provisional,
    )
  }
  const who = process.argv[process.argv.indexOf('--report') + 1]
  if (who && !who.startsWith('-')) {
    const [name, skill] = who.split(':')
    console.log(`\n${name} ${skill}`)
    for (const r of season0.filter(
      (x) => x.ratee === name && x.skill === skill && x.tier !== null,
    )) {
      console.log(
        '  s0',
        r.rater,
        r.tier,
        TIER_VALUE[r.tier],
        'offset',
        f(full.s0cal.offsets.get(r.rater)),
      )
    }
    for (const r of full.surviving.filter((x) => x.ratee === name && x.skill === skill)) {
      console.log('  m' + r.match, r.rater, r.score, 'offset', f(full.cal.offsets.get(r.rater)))
    }
    for (const s of full.matchScores.filter((x) => x.player === name && x.skill === skill)) {
      console.log('  match', s.match, f(s.score), 'raters', s.raters)
    }
  }
}

function sql() {
  const W = 4
  const cell = (s) => String(s).padStart(W)
  const abbr = (name) => player(name)[1]
  const lines = []
  const out = (s = '') => lines.push(s)
  const fixed = (x) => round2(x).toFixed(2)

  out(`-- Task 9: ranking fixtures. GENERATED by ratings.gen.mjs in this folder; edit that, not this.
--
-- What it loads, on top of the 12 players from supabase/fixtures.sql (looked up by name):
--   * A Season 0 round: every player tiers the others per skill (1–4 → 2.0 / 5.0 / 7.5 / 9.5;
--     n = "not sure", stored as NULL; . = never answered). Isha is new: only ${NEWCOMER.knownBy.length} people tier her.
--   * ${MATCHES.length} closed matches, one week apart, with every participant rating the others 1–10 per skill
--     (. = skipped). Rows are raters, columns are ratees in roster order.
--   * private.expected_ratings and private.expected_match_scores: what recompute_ratings()
--     must produce (Task 10, RANK-19), within 0.01.
--
-- Cases built in on purpose:
--   * ${GENEROUS} is the generous rater (varied 8–10, mean ≈ 9) and ${HARSH} the harsh one (varied 3–5,
--     mean ≈ 4). Each plays 2 matches. Removing either one's match ratings moves no rating by more
--     than 0.07 (RANK-13 and RANK-14 allow 0.1). Offsets are measured from league_mean,
--     frozen at the reveal, so neither rater shifts the players they never rated.
--   * ${STRAIGHT_LINE.rater} straight-lines batting in match ${STRAIGHT_LINE.match} (all ${STRAIGHT_LINE.score}s): those scores are dropped before calibration.
--   * ${THIN.ratee}'s bowling in match ${THIN.match} has only ${THIN.raters.length} raters: discarded, so it is not a rated match for
--     bowling and does not count towards k for his earlier bowling scores.
--   * Isha plays matches 3 and 5 and has ${NEWCOMER.knownBy.length} Season 0 raters, so she is the one provisional player.
--   * Every player has at least 3 Season 0 tiers per skill, so no prior falls back to the league mean.
--
-- Settings: league_mean = the Season 0 average (${CONFIG.leagueMean.toFixed(4)}), set below the way reveal_season0()
-- sets it; prior_weight ${CONFIG.priorWeight}, decay ${CONFIG.decay}, season0_decay ${CONFIG.season0Decay}, offset_shrink ${CONFIG.shrink}.
--
-- Ordering: "later match" means a later started_at (matches 1 → ${MATCHES.length}).

${workedExample('Isha', 'bat')}
--
-- Use from a pgTAP test, inside its transaction:
--   \\set ratings_fixture_included 1
--   \\ir fixtures/ratings.sql
-- Run on its own (pg_prove picks it up), it checks that the fixture loads and rolls back.

\\if :{?ratings_fixture_included}
\\else
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);
\\endif
`)

  out(`-- ---------------------------------------------------------------- matches and rosters`)
  out(`create temp table fx_roster (match_no int, pos int, player text) on commit drop;`)
  out(`insert into fx_roster (match_no, pos, player)`)
  out(`select v.match_no, u.pos, u.player`)
  out(`  from (values`)
  MATCHES.forEach((m, i) =>
    out(`    (${m.no}, '${m.roster.join(' ')}')${i < MATCHES.length - 1 ? ',' : ''}`),
  )
  out(`  ) as v(match_no, players)`)
  out(
    `  cross join lateral unnest(string_to_array(v.players, ' ')) with ordinality as u(player, pos);`,
  )
  out()
  out(`-- Match n has id f9000000-0000-4000-8000-00000000000n. Sundays 7:30 am IST, a week apart.`)
  out(`insert into public.matches`)
  out(`  (id, proposed_by, starts_at, venue, status, captain_a, captain_b, a_start_at, b_start_at,`)
  out(`   started_at, over_at, closed_at, created_at)`)
  out(
    `select ('f9000000-0000-4000-8000-00000000000' || r.match_no)::uuid, a.id, t.at, 'Office ground',`,
  )
  out(
    `       'closed'::public.match_status, a.id, b.id, t.at, t.at, t.at, t.at + interval '2 hours',`,
  )
  out(`       t.at + interval '50 hours', t.at - interval '3 days'`)
  out(`  from (select distinct match_no from fx_roster) r`)
  out(
    `  cross join lateral (select timestamptz '2026-09-06 07:30+05:30' + (r.match_no - 1) * interval '7 days') t(at)`,
  )
  out(`  join fx_roster ra on ra.match_no = r.match_no and ra.pos = 1`)
  out(`  join fx_roster rb on rb.match_no = r.match_no and rb.pos = 2`)
  out(`  join public.players a on a.display_name = ra.player`)
  out(`  join public.players b on b.display_name = rb.player;`)
  out()
  out(`insert into public.match_participants (match_id, player_id, team, joined_at)`)
  out(`select m.id, p.id, case when ro.pos % 2 = 1 then 'A' else 'B' end, m.created_at`)
  out(`  from fx_roster ro`)
  out(
    `  join public.matches m on m.id = ('f9000000-0000-4000-8000-00000000000' || ro.match_no)::uuid`,
  )
  out(`  join public.players p on p.display_name = ro.player;`)
  out()
  out(`update public.players p set captain_count = p.captain_count + c.n`)
  out(`  from (select player, count(*) as n from fx_roster where pos <= 2 group by player) c`)
  out(` where p.display_name = c.player;`)
  out()

  out(`-- ---------------------------------------------------------------- Season 0 tiers`)
  out(`-- (league_mean is set from these right after; see "reveal" below.)`)
  out(`insert into public.season0_ratings (rater_id, ratee_id, skill, tier)`)
  out(`select r.id, e.id, g.skill::public.skill, nullif(c.cell, 'n')::smallint`)
  out(`  from (values`)
  const s0rows = []
  for (const skill of SKILLS) {
    s0rows.push(`    -- ${skill}`.padEnd(25) + `${NAMES.map((n) => cell(abbr(n))).join('')}`)
    for (const rater of NAMES) {
      const cells = NAMES.map((ratee) => {
        if (ratee === rater) return cell('-')
        const row = season0.find((x) => x.rater === rater && x.ratee === ratee && x.skill === skill)
        return cell(!row ? '.' : row.tier === null ? 'n' : row.tier)
      })
      s0rows.push(`    (${`'${skill}',`.padEnd(9)}${`'${rater}',`.padEnd(10)}'${cells.join('')}'),`)
    }
  }
  s0rows[s0rows.length - 1] = s0rows[s0rows.length - 1].replace(/,$/, '')
  s0rows.forEach((l) => out(l))
  out(`  ) as g(skill, rater, cells)`)
  out(
    `  cross join lateral unnest(regexp_split_to_array(btrim(g.cells), '\\s+')) with ordinality as c(cell, pos)`,
  )
  out(`  join public.players r on r.display_name = g.rater`)
  out(`  join public.players e on e.display_name = (array['${NAMES.join("', '")}'])[c.pos]`)
  out(` where c.cell not in ('-', '.');`)
  out()
  out(
    `-- The reveal: league_mean becomes the Season 0 average, as private.reveal_season0() sets it.`,
  )
  out(`insert into public.app_config (key, value)
select 'league_mean', avg(case tier when 1 then 2.0 when 2 then 5.0 when 3 then 7.5 when 4 then 9.5 end)::text
  from public.season0_ratings where tier is not null
on conflict (key) do update set value = excluded.value;`)
  out()

  out(`-- ---------------------------------------------------------------- match ratings`)
  out(`insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)`)
  out(`select ('f9000000-0000-4000-8000-00000000000' || g.match_no)::uuid, r.id, e.id,`)
  out(`       g.skill::public.skill, c.cell::smallint`)
  out(`  from (values`)
  const mrows = []
  for (const m of MATCHES) {
    for (const skill of SKILLS) {
      mrows.push(
        `    -- match ${m.no} ${skill}`.padEnd(28) +
          `${m.roster.map((n) => cell(abbr(n))).join('')}`,
      )
      for (const rater of m.roster) {
        const cells = m.roster.map((ratee) => {
          if (ratee === rater) return cell('-')
          const row = matchRatings.find(
            (x) => x.match === m.no && x.rater === rater && x.ratee === ratee && x.skill === skill,
          )
          return cell(row ? row.score : '.')
        })
        mrows.push(
          `    (${m.no}, ${`'${skill}',`.padEnd(9)}${`'${rater}',`.padEnd(10)}'${cells.join('')}'),`,
        )
      }
    }
  }
  mrows[mrows.length - 1] = mrows[mrows.length - 1].replace(/,$/, '')
  mrows.forEach((l) => out(l))
  out(`  ) as g(match_no, skill, rater, cells)`)
  out(
    `  cross join lateral unnest(regexp_split_to_array(btrim(g.cells), '\\s+')) with ordinality as c(cell, pos)`,
  )
  out(`  join fx_roster ro on ro.match_no = g.match_no and ro.pos = c.pos`)
  out(`  join public.players r on r.display_name = g.rater`)
  out(`  join public.players e on e.display_name = ro.player`)
  out(` where c.cell ~ '^[0-9]+$';`)
  out()

  out(`-- ---------------------------------------------------------------- expected results`)
  out(`create table private.expected_ratings (
  player_id      uuid not null references public.players (id),
  display_name   text not null,
  skill          public.skill not null,
  rating         numeric(4, 2) not null,
  rated_matches  integer not null,
  season0_raters integer not null,
  provisional    boolean not null,
  primary key (player_id, skill)
);
comment on table private.expected_ratings is
  'Task 9 fixture: skill_ratings that recompute_ratings() must produce, within 0.01 (RANK-19). '
  'Computed by supabase/tests/fixtures/ratings.gen.mjs from the pipeline in docs/PLAN.md.';
insert into private.expected_ratings
  (player_id, display_name, skill, rating, rated_matches, season0_raters, provisional)
select p.id, v.name, v.skill::public.skill, v.rating, v.rated_matches, v.season0_raters, v.provisional
  from (values`)
  full.result.forEach((r, i) =>
    out(
      `    (${`'${r.player}',`.padEnd(10)}${`'${r.skill}',`.padEnd(9)}${fixed(r.rating)}, ${r.ratedMatches}, ${String(r.season0Raters).padStart(2)}, ${r.provisional})${i < full.result.length - 1 ? ',' : ''}`,
    ),
  )
  out(`  ) as v(name, skill, rating, rated_matches, season0_raters, provisional)`)
  out(`  join public.players p on p.display_name = v.name;`)
  out()
  out(`create table private.expected_match_scores (
  match_id     uuid not null references public.matches (id),
  player_id    uuid not null references public.players (id),
  display_name text not null,
  skill        public.skill not null,
  score        numeric(4, 2) not null,
  raters       integer not null,
  primary key (match_id, player_id, skill)
);
comment on table private.expected_match_scores is
  'Task 9 fixture: match_skill_scores that recompute_ratings() must produce, within 0.01. '
  'raters = calibrated scores before trimming. Computed by ratings.gen.mjs.';
insert into private.expected_match_scores (match_id, player_id, display_name, skill, score, raters)
select ('f9000000-0000-4000-8000-00000000000' || v.match_no)::uuid, p.id, v.name,
       v.skill::public.skill, v.score, v.raters
  from (values`)
  const ms = [...full.matchScores].sort(
    (a, b) =>
      a.match - b.match ||
      NAMES.indexOf(a.player) - NAMES.indexOf(b.player) ||
      SKILLS.indexOf(a.skill) - SKILLS.indexOf(b.skill),
  )
  ms.forEach((s, i) =>
    out(
      `    (${s.match}, ${`'${s.player}',`.padEnd(10)}${`'${s.skill}',`.padEnd(9)}${fixed(s.score)}, ${String(s.raters).padStart(2)})${i < ms.length - 1 ? ',' : ''}`,
    ),
  )
  out(`  ) as v(match_no, name, skill, score, raters)`)
  out(`  join public.players p on p.display_name = v.name;`)
  out()

  const gen = matchRatings.filter((r) => r.rater === GENEROUS)
  const harsh = matchRatings.filter((r) => r.rater === HARSH)
  out(`-- ---------------------------------------------------------------- standalone check
\\if :{?ratings_fixture_included}
\\else
select is((select count(*) from public.matches where id::text like 'f9000000-%' and status = 'closed'),
  ${MATCHES.length}::bigint, 'RANK-19 fixture loads: ${MATCHES.length} closed matches');
select is((select count(*) from public.match_participants where match_id::text like 'f9000000-%'),
  ${MATCHES.reduce((a, m) => a + m.roster.length, 0)}::bigint, 'RANK-19 fixture loads: ${MATCHES.reduce((a, m) => a + m.roster.length, 0)} participants across the matches');
select is((select count(*) from public.match_ratings), ${matchRatings.length}::bigint,
  'RANK-19 fixture loads: ${matchRatings.length} match ratings');
select is((select count(*) from public.season0_ratings), ${season0.length}::bigint,
  'RANK-19 fixture loads: ${season0.length} Season 0 answers');
select ok(not exists (
    select 1 from public.match_ratings mr
     where not exists (select 1 from public.match_participants mp
                        where mp.match_id = mr.match_id and mp.player_id = mr.rater_id)
        or not exists (select 1 from public.match_participants mp
                        where mp.match_id = mr.match_id and mp.player_id = mr.ratee_id)),
  'RANK-19 fixture loads: every rater and ratee played in that match');
select is((select count(*) from private.expected_ratings), 36::bigint,
  'RANK-19 fixture loads: expected ratings for 12 players x 3 skills');
select is((select count(*) from private.expected_match_scores), ${full.matchScores.length}::bigint,
  'RANK-19 fixture loads: ${full.matchScores.length} expected match scores');
select is(
  (select array[min(score), max(score), round(avg(score), 1)]::numeric[] from public.match_ratings mr
     join public.players p on p.id = mr.rater_id where p.display_name = '${GENEROUS}'),
  array[${Math.min(...gen.map((r) => r.score))}, ${Math.max(...gen.map((r) => r.score))}, ${mean(gen.map((r) => r.score)).toFixed(1)}]::numeric[],
  'RANK-13 fixture: ${GENEROUS} rates 8-10, mean about 9');
select is(
  (select array[min(score), max(score), round(avg(score), 1)]::numeric[] from public.match_ratings mr
     join public.players p on p.id = mr.rater_id where p.display_name = '${HARSH}'),
  array[${Math.min(...harsh.map((r) => r.score))}, ${Math.max(...harsh.map((r) => r.score))}, ${mean(harsh.map((r) => r.score)).toFixed(1)}]::numeric[],
  'RANK-14 fixture: ${HARSH} rates 3-5, mean about 4');
${[GENEROUS, HARSH].map(offsetCheck).join('\n')}
select is(
  (select count(*) from (
     select 1 from public.match_ratings
      group by match_id, rater_id, skill
     having count(*) >= 4 and min(score) = max(score)) s),
  1::bigint, 'RANK-15 fixture: exactly one straight-lined set (${STRAIGHT_LINE.rater}, match ${STRAIGHT_LINE.match} batting)');
select is(
  (select count(*) from public.match_ratings mr join public.players p on p.id = mr.ratee_id
    where p.display_name = '${THIN.ratee}' and mr.skill = '${THIN.skill}'
      and mr.match_id = 'f9000000-0000-4000-8000-00000000000${THIN.match}'),
  ${THIN.raters.length}::bigint, 'RANK-07 fixture: ${THIN.ratee} has ${THIN.raters.length} bowling raters in match ${THIN.match}');
select is(
  (select array_agg(e.display_name order by e.display_name) from private.expected_ratings e
    where e.provisional and e.skill = 'bat'),
  array['Isha'], 'RANK-18 fixture: Isha (2 matches, ${NEWCOMER.knownBy.length} Season 0 raters) is the only provisional player');
select is((select round(value::numeric, 4) from public.app_config where key = 'league_mean'),
  ${CONFIG.leagueMean.toFixed(4)}, 'RANK-21 fixture: league_mean is the Season 0 average, ${CONFIG.leagueMean.toFixed(4)}');
select * from finish();
rollback;
\\endif
`)
  return lines.join('\n')
}

// Recomputes one rater's offset in SQL from the loaded rows (none of theirs are straight-lined),
// so a typo in the generated grids would show up here rather than as a mystery in Task 10.
function offsetCheck(who) {
  return `select is(
  (select round((avg(score) - (select value::numeric from public.app_config where key = 'league_mean'))
                * count(*) / (count(*) + ${CONFIG.shrink}), 4)
     from public.match_ratings mr
     join public.players p on p.id = mr.rater_id where p.display_name = '${who}'),
  ${full.cal.offsets.get(who).toFixed(4)}, 'RANK-19 fixture: ${who}''s calibration offset is ${full.cal.offsets.get(who).toFixed(4)}');`
}

// The comment block that walks one expected rating through every step, so a reader can check it.
function workedExample(name, skill) {
  const f = (x) => x.toFixed(2)
  const s0 = season0.filter((r) => r.ratee === name && r.skill === skill && r.tier !== null)
  const s0vals = s0.map((r) => TIER_VALUE[r.tier] - full.s0cal.offsets.get(r.rater))
  const res = full.result.find((r) => r.player === name && r.skill === skill)
  const scores = full.matchScores
    .filter((s) => s.player === name && s.skill === skill)
    .sort((a, b) => a.match - b.match)
  const lines = [
    `-- Worked example, ${name}'s ${skill} rating (offsets: rater mean minus league_mean ${CONFIG.leagueMean.toFixed(2)}, times n / (n + 10)):`,
    `--   Season 0: ${s0.map((r, i) => `${r.rater} tier ${r.tier} → ${TIER_VALUE[r.tier]} ${full.s0cal.offsets.get(r.rater) < 0 ? '+' : '−'} ${f(Math.abs(full.s0cal.offsets.get(r.rater)))} = ${f(s0vals[i])}`).join('; ')}.`,
    `--     prior = ${s0vals.length >= 5 ? 'trimmed ' : ''}mean ${f(res.prior)}`,
  ]
  for (const s of scores) {
    const rs = full.surviving.filter(
      (r) => r.ratee === name && r.skill === skill && r.match === s.match,
    )
    const vals = rs.map((r) => r.score - full.cal.offsets.get(r.rater)).sort((a, b) => a - b)
    lines.push(
      `--   Match ${s.match}: calibrated ${vals.map(f).join(' ')}; ${vals.length >= 5 ? 'drop the lowest and highest, ' : ''}mean ${f(s.score)}`,
    )
  }
  const terms = scores.map(
    (s, i) => `${f(CONFIG.decay ** (scores.length - 1 - i))} × ${f(s.score)}`,
  )
  const w0 = CONFIG.priorWeight * CONFIG.season0Decay ** scores.length
  const den = w0 + scores.reduce((a, _, i) => a + CONFIG.decay ** (scores.length - 1 - i), 0)
  lines.push(
    `--   Blend: Season 0 weight ${CONFIG.priorWeight} × ${CONFIG.season0Decay}^${scores.length} = ${f(w0)}.`,
    `--     (${f(w0)} × ${f(res.prior)} + ${terms.join(' + ')}) / ${f(den)} = ${f(res.rating)}`,
  )
  return lines.join('\n')
}
