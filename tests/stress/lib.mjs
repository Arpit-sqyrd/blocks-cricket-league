// Shared helpers for the stress suite (Task 39, docs/TEST_CASES.md → STRESS). CI only: every
// database helper here needs SUPABASE_DB_URL / VITE_SUPABASE_* from the throwaway local stack
// that stress.yml starts. Nothing here may ever point at production.
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

export const FIXTURE_PLAYERS = [
  'Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
  'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir',
] // prettier-ignore
/** 18 extra players so a match day can have 30 people. Same PIN as the fixtures (0000). */
export const STRESS_PLAYERS = Array.from(
  { length: 18 },
  (_, i) => `Stress ${String(i + 1).padStart(2, '0')}`,
)
export const ALL_PLAYERS = [...FIXTURE_PLAYERS, ...STRESS_PLAYERS]
/** Every match the suite creates starts with this, so teardown can find them all. */
export const VENUE = 'Stress'
export const P95_LIMIT_MS = 300

export function dbUrl() {
  const url = process.env.SUPABASE_DB_URL
  if (!url)
    throw new Error('SUPABASE_DB_URL is not set: the stress suite runs only in stress.yml (CI)')
  return url
}

/** One-off admin SQL (as postgres), like tests/e2e/helpers.ts → sql. */
export async function sql(text, values = []) {
  const client = new pg.Client({ connectionString: dbUrl() })
  await client.connect()
  try {
    return await client.query(text, values)
  } finally {
    await client.end()
  }
}

export const authUid = (name) => `md5('stress-' || ${pgLit(name)})::uuid`
const pgLit = (s) => `'${String(s).replaceAll("'", "''")}'`

// ---------------------------------------------------------------- phones over pg (concurrency)

/**
 * A simulated phone: its own database connection, acting as one player exactly as PostgREST
 * would (JWT claims + role authenticated, one transaction per call). Separate connections make
 * calls truly overlap in Postgres.
 */
export class Phone {
  constructor(name) {
    this.name = name
    this.client = new pg.Client({ connectionString: dbUrl() })
  }
  async open() {
    await this.client.connect()
    const { rows } = await this.client.query(`select ${authUid(this.name)} as uid`)
    this.claims = JSON.stringify({ sub: rows[0].uid, role: 'authenticated' })
    return this
  }
  async close() {
    await this.client.end().catch(() => {})
  }
  /**
   * Calls public.<fn>(args...) as this player. Resolves to { ok, value, error, ms }: a refusal
   * (P0001 code) is a result, not a throw, so a test can count expected refusals.
   */
  async call(fn, args = [], { rows = false } = {}) {
    const params = args.map((_, i) => `$${i + 1}`).join(', ')
    const text = rows
      ? `select * from public.${fn}(${params})`
      : `select public.${fn}(${params}) as r`
    const c = this.client
    await c.query('begin')
    try {
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [this.claims])
      await c.query('set local role authenticated')
      const t0 = performance.now()
      const res = await c.query(text, args)
      const ms = performance.now() - t0
      await c.query('commit')
      return { ok: true, value: rows ? res.rows : res.rows[0]?.r, error: null, ms }
    } catch (e) {
      await c.query('rollback').catch(() => {})
      return {
        ok: false,
        value: null,
        error: e.code === 'P0001' ? e.message : `${e.code}: ${e.message}`,
        ms: 0,
      }
    }
  }
}

export async function phones(names) {
  return Promise.all(names.map((n) => new Phone(n).open()))
}
export async function closeAll(list) {
  await Promise.all(list.map((p) => p.close()))
}

/**
 * Fires every job at the same instant. Connections are already open and each job only sends its
 * call, so Postgres receives them together (the "barrier").
 */
export async function atOnce(jobs) {
  return Promise.all(jobs.map((job) => job()))
}

// ---------------------------------------------------------------- phones over the API (load)

export function apiEnv() {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set (CI only)')
  return { url, key }
}

/** A phone through the real API layer (PostgREST + GoTrue): anonymous session, then sign in by name. */
export async function apiPhone(name, pin = '0000') {
  const { url, key } = apiEnv()
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { error } = await client.auth.signInAnonymously()
  if (error) throw new Error(`anonymous sign-in for ${name}: ${error.message}`)
  const { data, error: e2 } = await client.rpc('sign_in', { p_display_name: name, p_pin: pin })
  if (e2 || !data?.ok) throw new Error(`sign_in ${name}: ${e2?.message ?? data?.error}`)
  return { name, client }
}

// ---------------------------------------------------------------- timings

const samples = new Map() // `${case}|${label}` → ms[]

export function record(caseId, label, ms) {
  const key = `${caseId}|${label}`
  if (!samples.has(key)) samples.set(key, [])
  samples.get(key).push(ms)
}

/** Times an async call, records it, returns its result. */
export async function timed(caseId, label, fn) {
  const t0 = performance.now()
  try {
    return await fn()
  } finally {
    record(caseId, label, performance.now() - t0)
  }
}

export function percentile(values, p) {
  if (!values.length) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil((p / 100) * sorted.length) - 1
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]
}

export function stats(values) {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: values.length ? Math.max(...values) : NaN,
  }
}

export function statsFor(caseId) {
  return [...samples.entries()]
    .filter(([k]) => k.startsWith(`${caseId}|`))
    .map(([k, v]) => ({ label: k.split('|')[1], ...stats(v) }))
}

/** Writes this file's timings to stress-report/<name>.json; report.mjs merges them. */
export function writeTimings(fileName, extra = {}) {
  const dir = path.resolve('stress-report')
  fs.mkdirSync(dir, { recursive: true })
  const rows = [...samples.entries()].map(([k, v]) => {
    const [caseId, label] = k.split('|')
    return { case: caseId, label, ...stats(v) }
  })
  fs.writeFileSync(path.join(dir, `${fileName}.json`), JSON.stringify({ rows, ...extra }, null, 2))
}

/** Deterministic random numbers, so a failing run can be replayed exactly. */
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------- data helpers

export async function playerIds() {
  const { rows } = await sql(
    'select display_name, id from public.players where display_name = any($1)',
    [ALL_PLAYERS],
  )
  return Object.fromEntries(rows.map((r) => [r.display_name, r.id]))
}

/**
 * A match made directly in the database (as postgres), today, with these players. teams: an
 * array of 'A' | 'B' | null per player (null for proposed). Returns the match id.
 */
export async function makeMatch(
  ids,
  names,
  { status = 'proposed', teams = null, label = '' } = {},
) {
  const captainA = teams ? names[teams.indexOf('A')] : null
  const captainB = teams ? names[teams.indexOf('B')] : null
  const { rows } = await sql(
    `insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at)
     values ($1, now(), $2, $3::public.match_status, $4, $5,
             case when $3 in ('live', 'over') then now() end,
             case when $3 = 'over' then now() end)
     returning id`,
    [
      ids[names[0]],
      `${VENUE} ${label}`.trim(),
      status,
      captainA && ids[captainA],
      captainB && ids[captainB],
    ],
  )
  const id = rows[0].id
  await sql(
    `insert into public.match_participants (match_id, player_id, team)
     select $1, x.pid, x.team from unnest($2::uuid[], $3::text[]) x(pid, team)`,
    [id, names.map((n) => ids[n]), names.map((_, i) => (teams ? teams[i] : null))],
  )
  return id
}

export const alternate = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? 'B' : 'A'))

// ---------------------------------------------------------------- cricket tally (independent)

/**
 * An independent tally of one innings from the balls sent, with the same rules as the design
 * (docs/superpowers/specs/2026-11-10-live-score-design.md) but none of the database code:
 * penalty 1 for a wide or no ball, wides and no balls aren't legal, all out at side size - 1.
 */
export class Tally {
  constructor({ overs, sideSize, target = null, penalty = 1, freeHitOn = false }) {
    // freeHitOn mirrors app_config free_hit (off since 2026-11-19).
    Object.assign(this, { overs, sideSize, target, penalty, freeHitOn })
    this.runs = 0
    this.wickets = 0
    this.legal = 0
    this.extras = 0
    this.freeHit = false
  }
  get ended() {
    return (
      this.legal >= this.overs * 6 ||
      this.wickets >= this.sideSize - 1 ||
      (this.target !== null && this.runs >= this.target)
    )
  }
  add({ runs = 0, extra = null, extraRuns = 0, wicket = null }) {
    const extraTotal = extra ? this.penalty + (extra === 'wide' ? extraRuns : 0) : 0
    this.runs += runs + extraTotal
    this.extras += extraTotal
    if (!extra) this.legal += 1
    if (wicket) this.wickets += 1
    this.freeHit = this.freeHitOn && (extra === 'no_ball' || (this.freeHit && !!extra))
  }
}

/** Who wins, from two tallies (A batted first if firstTeam = 'A'). */
export function tallyResult(first, second, firstTeam, sideSize) {
  const secondTeam = firstTeam === 'A' ? 'B' : 'A'
  if (second.runs > first.runs)
    return {
      winner: secondTeam,
      tie: false,
      by_runs: null,
      by_wickets: sideSize - 1 - second.wickets,
    }
  if (second.runs < first.runs)
    return { winner: firstTeam, tie: false, by_runs: first.runs - second.runs, by_wickets: null }
  return { winner: null, tie: true, by_runs: null, by_wickets: null }
}
