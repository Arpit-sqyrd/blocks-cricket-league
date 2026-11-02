// Match-by-match report of simulated box cricket seasons (SIM-19).
//
//   node supabase/tests/fixtures/sim-report.mjs [--out sim-report/index.html] [--seed 0] [--label text]
//
// Plays one season per scenario in simulate.mjs and writes a self-contained HTML page: who played
// each game and on which side, every player's score per skill in every game (the calibrated scores
// behind it and which ones were trimmed), and each rating after every match day with its change.
// sim.yml uploads it as a CI artifact whenever the rating logic changes.

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { MIN_MATCH_RATERS, SKILLS, trimCount } from './pipeline.mjs'
import { NAMES, SCENARIOS, rate, seasonOf, trueOverall } from './simulate.mjs'

const r2 = (x) => (x === null || x === undefined ? null : Math.round(x * 100) / 100)

function standings(r) {
  const order = NAMES.filter((n) => r.overall[n] !== null).sort(
    (a, b) => r.overall[b] - r.overall[a],
  )
  return Object.fromEntries(
    NAMES.map((n) => [
      n,
      {
        ...Object.fromEntries(SKILLS.map((s) => [s, r2(r.by[`${n}|${s}`].rating)])),
        overall: r2(r.overall[n]),
        rank: order.includes(n) ? order.indexOf(n) + 1 : null,
        prov: r.by[`${n}|bat`].provisional,
      },
    ]),
  )
}

export function seasonReport(def, k = 0) {
  const season = seasonOf(def, k)
  const truthAt = (d) =>
    Object.fromEntries(
      NAMES.map((n) => [
        n,
        [...SKILLS.map((s) => r2(season.truth(n, s, d))), r2(trueOverall(season, n, d))],
      ]),
    )
  const reveal = rate(season, 0)
  const days = []
  for (let d = 1; d <= season.nDays; d++) {
    const r = rate(season, d)
    const games = season.games.filter((g) => g.day === d)
    // A unit is what gets rated: each game, or the whole day when ratings are per day.
    const units = season.perDay
      ? [{ label: `Day ${d}`, match: d, roster: [...new Set(games.flatMap((g) => g.roster))] }]
      : games.map((g) => ({
          label: `Game ${g.match}`,
          match: g.match,
          roster: g.roster,
          team: g.team,
        }))
    const scored = new Map(
      r.out.matchScores.map((s) => [`${s.match}|${s.player}|${s.skill}`, s.score]),
    )
    days.push({
      day: d,
      games: games.length,
      units: units.map((u) => {
        const raw = season.matchRatings.filter((x) => x.day === d && x.match === u.match)
        const kept = r.out.surviving.filter((x) => x.day === d && x.match === u.match)
        const rows = {}
        for (const n of u.roster) {
          rows[n] = { side: u.team?.[n] ?? null }
          for (const s of SKILLS) {
            const mine = kept.filter((x) => x.ratee === n && x.skill === s)
            const vals = mine
              .map((x) => x.score - r.out.cal.offsets.get(x.rater))
              .sort((a, b) => a - b)
            rows[n][s] = {
              s: r2(scored.get(`${u.match}|${n}|${s}`) ?? null),
              v: vals.map(r2),
              raw: mine.map((x) => x.score).sort((a, b) => a - b),
              t: vals.length >= MIN_MATCH_RATERS ? trimCount(vals.length) : 0,
              sl: raw.filter((x) => x.ratee === n && x.skill === s).length - mine.length,
            }
          }
        }
        return { label: u.label, rows }
      }),
      after: standings(r),
      truth: truthAt(d),
    })
  }
  return {
    id: def.id,
    title: def.title,
    story: def.story,
    perDay: season.perDay,
    leagueMean: r2(reveal.config.leagueMean),
    reveal: standings(reveal),
    truth0: truthAt(1),
    days,
  }
}

export function buildReport({ seed = 0, label = '' } = {}) {
  const data = {
    label,
    seed,
    players: NAMES,
    config: rate(seasonOf(SCENARIOS[0], seed), 0).config,
    scenarios: SCENARIOS.map((def) => seasonReport(def, seed)),
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  return PAGE.replace('/*DATA*/null', json)
}

const PAGE = `<title>Season Match Report</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,600&family=Montserrat:wght@600;700&display=swap">
<style>
/* Layout: one reading column of scorecard tables, day by day, in the app's navy and gold. */
:root {
  --ground: #0b1e3d; --panel: #0f2550; --raised: #143063; --deep: #060e1f;
  --gold: #c9a84c; --gold-light: #e2cc96; --up: #99e5ef; --down: #f0997b;
  --text: #ffffff; --muted: rgba(255,255,255,0.68); --line: rgba(255,255,255,0.12);
  --font-head: 'Montserrat', 'Helvetica Neue', Arial, sans-serif;
  --font-body: 'DM Sans', 'Helvetica Neue', Arial, sans-serif;
  color-scheme: dark;
}
body { background: var(--ground); color: var(--text); font: 15px/1.5 var(--font-body); }
main { max-width: 980px; margin: 0 auto; padding-block: 28px 64px;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px));
  display: grid; gap: 28px; }
h1, h2, h3 { font-family: var(--font-head); margin: 0; text-wrap: balance; }
h1 { font-size: 1.7rem; color: var(--gold-light); }
h2 { font-size: 1.15rem; }
h3 { font-size: 0.95rem; color: var(--gold-light); }
p { margin: 0; max-width: 68ch; }
.muted { color: var(--muted); }
.eyebrow { font: 600 0.72rem var(--font-head); letter-spacing: 0.08em; text-transform: uppercase; color: var(--gold); }
header { display: grid; gap: 8px; }
.controls { display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: end; }
.controls label { display: grid; gap: 4px; font-size: 0.8rem; color: var(--muted); }
select { font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--line);
  border-radius: 10px; padding: 8px 10px; min-height: 40px; max-width: 100%; }
select:focus-visible, button:focus-visible, summary:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
section { display: grid; gap: 12px; min-width: 0; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { padding: 6px 8px; text-align: right; white-space: nowrap; border-bottom: 1px solid var(--line); }
th { font: 600 0.72rem var(--font-head); letter-spacing: 0.05em; text-transform: uppercase; color: var(--muted); }
th:first-child, td:first-child { text-align: left; }
td.name { font-weight: 600; }
tr.focus td { background: var(--raised); }
.d { font-size: 0.78rem; margin-left: 4px; }
.up { color: var(--up); } .down { color: var(--down); }
.n { font-size: 0.72rem; color: var(--muted); margin-left: 3px; }
.tag { font-size: 0.7rem; border: 1px solid var(--line); border-radius: 6px; padding: 0 5px; color: var(--muted); margin-left: 6px; }
.side { display: inline-block; min-width: 1.6em; text-align: center; border-radius: 6px; font-size: 0.75rem; font-weight: 600; }
.side.A { background: var(--gold); color: var(--deep); } .side.B { background: var(--up); color: var(--deep); }
button.cell { font: inherit; color: inherit; background: none; border: 0; padding: 2px 4px; border-radius: 6px; cursor: pointer; }
button.cell:hover { background: var(--raised); }
.why { background: var(--deep); border-radius: 10px; padding: 10px 12px; font-size: 0.85rem; }
.why s { color: var(--muted); }
details { background: var(--panel); border-radius: 12px; }
summary { cursor: pointer; padding: 12px 14px; display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; }
summary h2 { font-size: 1rem; }
.day-body { padding: 4px 14px 16px; display: grid; gap: 16px; min-width: 0; }
.rules { font-size: 0.85rem; }
@media (prefers-reduced-motion: no-preference) { details[open] .day-body { animation: show 160ms ease-out; } }
@keyframes show { from { opacity: 0.4; } to { opacity: 1; } }
</style>
<main>
  <header>
    <span class="eyebrow">Office Cricket League · rating simulation</span>
    <h1>Season match report</h1>
    <p class="muted" id="meta"></p>
    <p class="muted rules" id="rules"></p>
  </header>
  <div class="controls">
    <label for="scenario">Scenario<select id="scenario"></select></label>
    <label for="follow">Follow a player<select id="follow"><option value="">Everyone</option></select></label>
  </div>
  <p id="story"></p>
  <section id="final"></section>
  <section id="player" hidden></section>
  <section id="days"></section>
</main>
<script>
const DATA = /*DATA*/null;
const SK = ['bat', 'bowl', 'field'];
const SKN = { bat: 'batting', bowl: 'bowling', field: 'fielding' };
const $ = (id) => document.getElementById(id);
const f = (x) => (x === null || x === undefined ? '—' : x.toFixed(2));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function delta(now, before) {
  if (now === null || before === null || before === undefined) return '';
  const d = now - before;
  if (Math.abs(d) < 0.005) return '';
  return '<span class="d ' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '+' : '−') + Math.abs(d).toFixed(2) + '</span>';
}
function move(now, before) {
  if (!now || !before || now === before) return '';
  return '<span class="d ' + (now < before ? 'up' : 'down') + '">' + (now < before ? '▲' : '▼') + Math.abs(before - now) + '</span>';
}
let sc = null;
let open = null; // the score whose breakdown is showing: "day|unit|player|skill"

function init() {
  const c = DATA.config;
  $('meta').textContent = 'One simulated season per scenario (seed ' + DATA.seed + ')' + (DATA.label ? ' · ' + DATA.label : '') +
    '. True levels are known only because this is a simulation.';
  $('rules').textContent = 'Rules: rater offsets shrink by n / (n + ' + c.shrink + '); per game and skill, fewer than 4 raters is discarded, 5–7 drop the lowest and highest, 8 or more drop two of each; Season 0 weight ' +
    c.priorWeight + ' fading ' + c.season0Decay + ' per rated game; games decay ' + c.decay + '; no Season 0 means match scores alone.';
  for (const s of DATA.scenarios) $('scenario').add(new Option(s.title, s.id));
  for (const n of DATA.players) $('follow').add(new Option(n, n));
  const pick = DATA.scenarios.find((s) => s.id === location.hash.slice(1));
  if (pick) $('scenario').value = pick.id;
  $('scenario').addEventListener('change', () => { open = null; render(); });
  $('follow').addEventListener('change', render);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button.cell');
    if (!b) return;
    open = open === b.dataset.k ? null : b.dataset.k;
    renderDays();
  });
  render();
}

function render() {
  sc = DATA.scenarios.find((s) => s.id === $('scenario').value);
  $('story').textContent = sc.story + ' League mean (Season 0 average): ' + f(sc.leagueMean) + '.';
  renderFinal();
  renderPlayer();
  renderDays();
}

function standingsTable(after, before, truth, caption) {
  const focus = $('follow').value;
  const rows = DATA.players.slice().sort((a, b) => (after[a].rank ?? 99) - (after[b].rank ?? 99));
  let h = '<div class="scroll"><table><caption hidden>' + esc(caption) + '</caption><thead><tr><th>Rank</th><th>Player</th>';
  for (const s of SK) h += '<th>' + s + '</th>';
  h += '<th>Overall</th><th>True level</th></tr></thead><tbody>';
  for (const n of rows) {
    const a = after[n], b = before[n];
    h += '<tr' + (n === focus ? ' class="focus"' : '') + '><td>' + (a.rank ?? '—') + move(a.rank, b.rank) + '</td><td class="name">' + esc(n) +
      (a.prov ? '<span class="tag">Provisional</span>' : '') + '</td>';
    for (const s of SK) h += '<td>' + f(a[s]) + delta(a[s], b[s]) + '</td>';
    h += '<td><b>' + f(a.overall) + '</b>' + delta(a.overall, b.overall) + '</td><td class="muted">' + f(truth[n][3]) + '</td></tr>';
  }
  return h + '</tbody></table></div>';
}

function renderFinal() {
  const last = sc.days[sc.days.length - 1];
  $('final').innerHTML = '<h2>Final standings</h2><p class="muted">Changes are since the Season 0 reveal.</p>' +
    standingsTable(last.after, sc.reveal, last.truth, 'Final standings');
}

function renderPlayer() {
  const n = $('follow').value;
  const el = $('player');
  el.hidden = !n;
  if (!n) return;
  let h = '<h2>' + esc(n) + '’s season</h2><p class="muted">At the reveal: ' + SK.map((s) => s + ' ' + f(sc.reveal[n][s])).join(', ') +
    ', overall ' + f(sc.reveal[n].overall) + (sc.reveal[n].rank ? ', rank ' + sc.reveal[n].rank : '') + '.</p>';
  h += '<div class="scroll"><table><thead><tr><th>Day</th><th>Scores this day (bat / bowl / field)</th>';
  for (const s of SK) h += '<th>' + s + ' after</th>';
  h += '<th>Overall</th><th>Rank</th></tr></thead><tbody>';
  let before = sc.reveal[n];
  for (const day of sc.days) {
    const games = day.units.filter((u) => u.rows[n]).map((u) => u.label.replace('Game ', 'G') + ': ' + SK.map((s) => f(u.rows[n][s].s)).join(' / '));
    const a = day.after[n];
    h += '<tr><td>' + day.day + '</td><td style="text-align:left">' + (games.length ? esc(games.join(' · ')) : '<span class="muted">Didn’t play</span>') + '</td>';
    for (const s of SK) h += '<td>' + f(a[s]) + delta(a[s], before[s]) + '</td>';
    h += '<td><b>' + f(a.overall) + '</b>' + delta(a.overall, before.overall) + '</td><td>' + (a.rank ?? '—') + move(a.rank, before.rank) + '</td></tr>';
    before = a;
  }
  el.innerHTML = h + '</tbody></table></div>';
}

function scoreCell(day, ui, n, s, c) {
  const k = day + '|' + ui + '|' + n + '|' + s;
  const label = c.s === null ? (c.v.length ? c.v.length + ' raters' : '—') : f(c.s) + '<span class="n">' + c.v.length + '</span>';
  if (!c.v.length && !c.sl) return '<td class="muted">—</td>';
  return '<td><button class="cell" data-k="' + esc(k) + '" aria-expanded="' + (open === k) + '" aria-label="' + esc(n + ' ' + SKN[s] + ' breakdown') + '">' + label + '</button></td>';
}

function breakdown(n, s, c, unitLabel) {
  const t = c.t;
  const v = c.v.map((x, i) => (i < t || i >= c.v.length - t ? '<s>' + x.toFixed(1) + '</s>' : x.toFixed(1)));
  let h = '<div class="why"><b>' + esc(n) + ', ' + SKN[s] + ', ' + esc(unitLabel) + '.</b> Scores given: ' + c.raw.join(', ') + '. After each rater’s offset: ' + v.join('  ') + '. ';
  if (c.s === null) h += 'Fewer than 3 raters, so this ' + (sc.perDay ? 'day' : 'game') + ' doesn’t count for ' + SKN[s] + '.';
  else h += (t ? 'Dropped ' + (t === 1 ? 'the lowest and highest' : 'the two lowest and two highest') + ', ' : '') + 'mean <b>' + f(c.s) + '</b>.';
  if (c.sl) h += ' ' + c.sl + ' score' + (c.sl > 1 ? 's' : '') + ' removed as a straight line (one rater giving every player the same score).';
  return h + '</div>';
}

function renderDays() {
  const focus = $('follow').value;
  const wasOpen = new Set([...document.querySelectorAll('#days details[open]')].map((d) => d.dataset.day));
  let h = '<h2>Match days</h2><p class="muted">Each day’s ratings are given after its last game. Tap a score to see the scores behind it. The small number is how many raters counted.</p>';
  let before = sc.reveal;
  for (const day of sc.days) {
    const movers = DATA.players.filter((n) => day.after[n].overall !== null && before[n].overall !== null)
      .map((n) => [n, day.after[n].overall - before[n].overall]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const top = movers[0];
    const isOpen = wasOpen.has(String(day.day)) || (open && open.startsWith(day.day + '|'));
    h += '<details data-day="' + day.day + '"' + (isOpen ? ' open' : '') + '><summary><h2>Day ' + day.day + '</h2><span class="muted">' + day.games + ' game' + (day.games > 1 ? 's' : '') +
      '</span>' + (top ? '<span class="muted">Biggest move: ' + esc(top[0]) + ' ' + delta(top[1] + 1, 1) + '</span>' : '') + '</summary><div class="day-body">';
    day.units.forEach((u, ui) => {
      const names = Object.keys(u.rows).sort((a, b) => (u.rows[a].side ?? '').localeCompare(u.rows[b].side ?? '') || a.localeCompare(b));
      h += '<div><h3>' + esc(u.label) + '</h3><div class="scroll"><table><thead><tr><th>Player</th>' + (sc.perDay ? '' : '<th>Side</th>');
      for (const s of SK) h += '<th>' + s + '</th>';
      h += '</tr></thead><tbody>';
      let why = '';
      for (const n of names) {
        const row = u.rows[n];
        h += '<tr' + (n === focus ? ' class="focus"' : '') + '><td class="name">' + esc(n) + '</td>' + (sc.perDay ? '' : '<td><span class="side ' + row.side + '">' + row.side + '</span></td>');
        for (const s of SK) {
          h += scoreCell(day.day, ui, n, s, row[s]);
          if (open === day.day + '|' + ui + '|' + n + '|' + s) why = breakdown(n, s, row[s], u.label);
        }
        h += '</tr>';
      }
      h += '</tbody></table></div>' + why + '</div>';
    });
    h += '<div><h3>Ratings after day ' + day.day + '</h3>' + standingsTable(day.after, before, day.truth, 'Ratings after day ' + day.day) + '</div></div></details>';
    before = day.after;
  }
  $('days').innerHTML = h;
}
init();
</script>
`

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name)
    return i > 0 ? process.argv[i + 1] : dflt
  }
  const out = arg('--out', 'sim-report/index.html')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, buildReport({ seed: Number(arg('--seed', 0)), label: arg('--label', '') }))
  console.log(`wrote ${out}`)
}
