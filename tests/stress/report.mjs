// Merges stress-report/*.json (written by each stress test file) into stress-report/index.md
// and prints the summary table. stress.yml runs it after the tests, pass or fail.
import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve('stress-report')
if (!fs.existsSync(dir)) {
  console.log('No stress-report/ yet: the stress tests did not get far enough to write timings.')
  process.exit(0)
}
const rows = []
const unexpected = []
for (const file of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
  rows.push(...data.rows)
  unexpected.push(...(data.unexpected ?? []))
}
rows.sort(
  (a, b) => a.case.localeCompare(b.case, 'en', { numeric: true }) || a.label.localeCompare(b.label),
)

const ms = (v) => (Number.isFinite(v) ? Math.round(v).toString() : '—')
const lines = [
  '# Stress test timings',
  '',
  `Run ${new Date().toISOString()}${process.env.GITHUB_SHA ? ` · commit ${process.env.GITHUB_SHA.slice(0, 7)}` : ''}.`,
  'Limits: every request p95 under 300 ms; the nightly job under 5000 ms. CI database, not the live project.',
  '',
  '| Case | What | Calls | p50 ms | p95 ms | Max ms |',
  '|---|---|---:|---:|---:|---:|',
  ...rows.map(
    (r) => `| ${r.case} | ${r.label} | ${r.n} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} |`,
  ),
  '',
  unexpected.length
    ? `## Unexpected errors (${unexpected.length})\n\n${unexpected.map((u) => `- ${u}`).join('\n')}`
    : 'No unexpected errors.',
  '',
]
fs.writeFileSync(path.join(dir, 'index.md'), lines.join('\n'))
console.table(
  rows.map((r) => ({
    case: r.case,
    what: r.label,
    calls: r.n,
    p50: ms(r.p50),
    p95: ms(r.p95),
    max: ms(r.max),
  })),
)
if (unexpected.length) console.log(`Unexpected errors: ${unexpected.length}`)
if (process.env.GITHUB_STEP_SUMMARY)
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'))
