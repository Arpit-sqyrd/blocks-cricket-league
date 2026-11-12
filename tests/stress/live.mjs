// STRESS-12: a short, read-only check of the LIVE app (`pnpm stress:live`, run by hand).
//
// What it does, and nothing more:
// - times a first load: the page plus every script and stylesheet it references;
// - 25 virtual phones for 2 minutes re-loading the page and its files, and calling
//   get_my_access (it only reads; it never raises) through ONE shared anonymous session;
// - with --lighthouse, a Lighthouse mobile run (simulated slow 4G) on the installed Chrome.
// It never writes data, never signs in as a player, and makes exactly one anonymous sign-in, so
// the free tier's 200-an-hour limit is untouched. URL and key come from .env.local and are never
// printed. Options: --seconds=N (default 120), --users=N (default 25), --url=https://…
import { createClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const arg = (name, fallback) =>
  process.argv
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=') ?? fallback
const SECONDS = Number(arg('seconds', 120))
const USERS = Number(arg('users', 25))
const APP_URL = arg(
  'url',
  process.env.STRESS_LIVE_URL ?? 'https://office-cricket-league-ten.vercel.app',
).replace(/\/$/, '')
const LIGHTHOUSE = process.argv.includes('--lighthouse')
const FIRST_LOAD_LIMIT_MS = 2500

function env() {
  const file = path.resolve('.env.local')
  if (!fs.existsSync(file))
    throw new Error('.env.local not found (needs VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY)')
  const vars = Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  )
  if (!vars.VITE_SUPABASE_URL || !vars.VITE_SUPABASE_ANON_KEY)
    throw new Error('.env.local lacks the Supabase URL or anon key')
  return { url: vars.VITE_SUPABASE_URL, key: vars.VITE_SUPABASE_ANON_KEY }
}

const samples = {}
const errors = []
const note = (label, ms) => (samples[label] ??= []).push(ms)
const pct = (v, p) => {
  const s = [...v].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(label, url) {
  const t0 = performance.now()
  try {
    const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } })
    const body = await res.text()
    if (!res.ok) errors.push(`${label}: HTTP ${res.status}`)
    else note(label, performance.now() - t0)
    return body
  } catch (e) {
    errors.push(`${label}: ${e.message}`)
    return ''
  }
}

async function firstLoad() {
  const t0 = performance.now()
  const html = await get('page', `${APP_URL}/`)
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(
    (m) => m[1],
  )
  await Promise.all(
    assets.map((a) => get(a.endsWith('.css') ? 'stylesheet' : 'script', `${APP_URL}${a}`)),
  )
  return { ms: performance.now() - t0, assets }
}

async function main() {
  const { url, key } = env()
  console.log(
    `STRESS-12 live read-only check: ${USERS} virtual phones for ${SECONDS}s on ${APP_URL}`,
  )

  const cold = await firstLoad()
  console.log(
    `First load (page + ${cold.assets.length} files, no throttling): ${Math.round(cold.ms)} ms`,
  )

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { error } = await supabase.auth.signInAnonymously() // the one anonymous sign-in
  if (error) throw new Error(`anonymous sign-in: ${error.message}`)

  const until = Date.now() + SECONDS * 1000
  const phone = async (i) => {
    while (Date.now() < until) {
      if (i % 2 === 0) await get('page', `${APP_URL}/`)
      else await get('script', `${APP_URL}${cold.assets[i % Math.max(1, cold.assets.length)]}`)
      const t0 = performance.now()
      const { error: e } = await supabase.rpc('get_my_access')
      if (e) errors.push(`get_my_access: ${e.message}`)
      else note('get_my_access', performance.now() - t0)
      await sleep(1000 + Math.random() * 1000)
    }
  }
  await Promise.all(Array.from({ length: USERS }, (_, i) => phone(i)))
  await supabase.auth.signOut().catch(() => {})

  let lighthouse = null
  if (LIGHTHOUSE) {
    const out = path.resolve('stress-report', 'lighthouse.json')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    try {
      execFileSync(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['dlx', 'lighthouse', `${APP_URL}/`, '--only-categories=performance', '--form-factor=mobile',
         // Relative path: on Windows the call goes through a shell, and the repo path has spaces.
         '--output=json', '--output-path=stress-report/lighthouse.json', '--chrome-flags=--headless=new', '--quiet'], // prettier-ignore
        { stdio: 'inherit', shell: process.platform === 'win32' },
      )
      const audits = JSON.parse(fs.readFileSync(out, 'utf8')).audits
      lighthouse = {
        fcp: audits['first-contentful-paint'].numericValue,
        lcp: audits['largest-contentful-paint'].numericValue,
        tti: audits.interactive.numericValue,
      }
    } catch (e) {
      console.log(`Lighthouse didn't run (${e.message}); skipped.`)
    }
  }

  const rows = Object.entries(samples).map(([label, v]) => ({
    what: label,
    calls: v.length,
    p50: Math.round(pct(v, 50)),
    p95: Math.round(pct(v, 95)),
    max: Math.round(Math.max(...v)),
  }))
  console.table(rows)
  const lines = [
    '# STRESS-12 live read-only check',
    '',
    `${new Date().toISOString()} · ${USERS} virtual phones · ${SECONDS}s · ${APP_URL}`,
    '',
    `First load, no throttling: ${Math.round(cold.ms)} ms (page + ${cold.assets.length} files).`,
    lighthouse
      ? `Lighthouse mobile (simulated slow 4G): first paint ${Math.round(lighthouse.fcp)} ms, largest paint ${Math.round(lighthouse.lcp)} ms, interactive ${Math.round(lighthouse.tti)} ms.`
      : 'Lighthouse not run (add --lighthouse).',
    '',
    '| What | Calls | p50 ms | p95 ms | Max ms |',
    '|---|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.what} | ${r.calls} | ${r.p50} | ${r.p95} | ${r.max} |`),
    '',
    errors.length
      ? `Errors (${errors.length}):\n${[...new Set(errors)].map((e) => `- ${e}`).join('\n')}`
      : 'No errors.',
    '',
  ]
  fs.mkdirSync('stress-report', { recursive: true })
  fs.writeFileSync(path.join('stress-report', 'live.md'), lines.join('\n'))
  console.log(lines.slice(4, 6).join('\n'))
  console.log(errors.length ? `${errors.length} errors (see stress-report/live.md)` : 'No errors.')

  const slow = lighthouse && lighthouse.lcp > FIRST_LOAD_LIMIT_MS
  if (slow)
    console.log(`Largest paint ${Math.round(lighthouse.lcp)} ms is over ${FIRST_LOAD_LIMIT_MS} ms.`)
  process.exit(errors.length || slow ? 1 : 0)
}

main().catch((e) => {
  console.error(`STRESS-12 failed: ${e.message}`)
  process.exit(1)
})
