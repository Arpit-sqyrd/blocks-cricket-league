// SIM-* in docs/TEST_CASES.md: simulated box cricket seasons judged against the pass marks there.
// Runs with `pnpm test:sim` (sim.yml), only when the rating logic changes. 40 seasons per scenario;
// every draw is keyed, so a run is repeatable and a changed result means the logic changed.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EXPORTS, fixturePath, seasonSql } from './sim-export.mjs'
import { buildReport } from './sim-report.mjs'
import { NAMES, SCENARIOS, playSeason, rate, runScenario, summarise } from './simulate.mjs'

const SEEDS = 40
const cache = new Map()
function result(id) {
  if (!cache.has(id)) {
    const def = SCENARIOS.find((d) => d.id === id)
    const seeds = def.trajectory ? SEEDS / 2 : SEEDS
    cache.set(id, summarise(def, runScenario(def, seeds)))
  }
  return cache.get(id)
}
const at = (id, day) => result(id).path[day]

describe('SIM rating simulation', () => {
  it('SIM-01 normal season ranks players close to their true order', () => {
    const r = result('baseline')
    expect(r.rankCorrelation.mean).toBeGreaterThanOrEqual(0.97)
    expect(r.top3Found.mean).toBeGreaterThanOrEqual(2.9)
    expect(r.meanError.mean).toBeLessThanOrEqual(0.3)
    expect(r.gapKept.mean).toBeGreaterThanOrEqual(0.9)
  })

  it('SIM-02 one rating per day is as accurate as one per game', () => {
    const perGame = result('baseline')
    const perDay = result('perday')
    expect(perDay.rankCorrelation.mean).toBeGreaterThanOrEqual(perGame.rankCorrelation.mean - 0.01)
    expect(perDay.meanError.mean).toBeLessThanOrEqual(perGame.meanError.mean + 0.02)
  })

  for (const [id, caseId, name] of [
    ['generous', 'SIM-03', 'generous rater'],
    ['harsh', 'SIM-04', 'harsh rater'],
    ['fence', 'SIM-05', 'fence-sitter'],
  ]) {
    it(`${caseId} one ${name} barely moves anyone`, () => {
      const r = result(id)
      expect(r.maxMove.mean).toBeLessThanOrEqual(0.2)
      expect(r.rankCorrelation.mean).toBeGreaterThanOrEqual(r.honestRankCorrelation.mean - 0.01)
    })
  }

  it('SIM-06 two friends gain little from boosting each other', () => {
    const r = result('friends')
    expect(r.focusGain.mean).toBeLessThanOrEqual(0.2)
    expect(r.focusRankChange.mean).toBeLessThanOrEqual(0.5)
  })

  it('SIM-07 a clique of three climbs at most 1.5 places', () => {
    const r = result('clique')
    expect(r.focusRankChange.mean).toBeLessThanOrEqual(1.5)
    expect(r.focusGain.mean).toBeLessThanOrEqual(0.2)
    expect(r.rankCorrelation.mean).toBeGreaterThanOrEqual(0.92)
  })

  it('SIM-08 a grudge costs its target little', () => {
    const r = result('grudge')
    expect(r.focusGain.mean).toBeGreaterThanOrEqual(-0.2)
    expect(r.focusRankChange.mean).toBeGreaterThanOrEqual(-0.5)
  })

  for (const [id, caseId, name] of [
    ['teammates', 'SIM-09', 'favouring your own side'],
    ['lazy', 'SIM-10', 'lazy all-7 raters'],
  ]) {
    it(`${caseId} ${name} leaves the order intact`, () => {
      const r = result(id)
      expect(r.maxMove.mean).toBeLessThanOrEqual(0.3)
      expect(r.rankCorrelation.mean).toBeGreaterThanOrEqual(r.honestRankCorrelation.mean - 0.01)
    })
  }

  it('SIM-11 half the players rating still ranks well', () => {
    expect(result('lowturnout').rankCorrelation.mean).toBeGreaterThanOrEqual(0.97)
  })

  it('SIM-20 small match days of 6–8 players still rank well', () => {
    const r = result('smalldays')
    expect(r.rankCorrelation.mean).toBeGreaterThanOrEqual(0.97)
    expect(r.top3Found.mean).toBeGreaterThanOrEqual(2.9)
    expect(r.meanError.mean).toBeLessThanOrEqual(0.3)
    expect(r.gapKept.mean).toBeGreaterThanOrEqual(0.9)
  })

  it('SIM-12 an improver climbs every day and ends within 0.8 of his level', () => {
    const path = result('improver').path
    for (let d = 1; d < path.length; d++) expect(path[d].mean).toBeGreaterThan(path[d - 1].mean)
    expect(path.at(-1).truth - path.at(-1).mean).toBeLessThanOrEqual(0.8)
  })

  it('SIM-13 an injured star falls to within 0.9 of his new level by day 10', () => {
    const last = result('decliner').path.at(-1)
    expect(last.mean - last.truth).toBeLessThanOrEqual(0.9)
  })

  it('SIM-14 one bad day costs at most 0.8 and is mostly recovered by day 10', () => {
    const before = at('badday', 4).mean
    expect(before - at('badday', 5).mean).toBeLessThanOrEqual(0.8)
    expect(before - at('badday', 10).mean).toBeLessThanOrEqual(0.15)
  })

  it('SIM-15 a newcomer has no rating until rated, then tracks match scores alone', () => {
    const path = result('newcomer').path
    for (const d of [0, 1, 2, 3]) expect(path[d].rated).toBe(0)
    expect(Math.abs(path[6].mean - path[6].truth)).toBeLessThanOrEqual(0.3)
    // No Season 0 means no prior: one season's ratings for Isha equal her match-score blend.
    const def = SCENARIOS.find((d) => d.id === 'newcomer')
    const r = rate(playSeason(def.scenario, 'newcomer-0'))
    for (const s of ['bat', 'bowl', 'field']) {
      expect(r.by[`Isha|${s}`].prior).toBeNull()
      expect(r.by[`Isha|${s}`].season0Raters).toBe(0)
    }
  })

  it('SIM-16 a Season 0 mistake is mostly corrected by day 10', () => {
    const last = result('underrated').path.at(-1)
    expect(last.truth - last.mean).toBeLessThanOrEqual(0.6)
  })

  it('SIM-17 a part-timer is rated accurately on average', () => {
    expect(Math.abs(result('parttimer').error.mean)).toBeLessThanOrEqual(0.2)
  })

  it('SIM-18 a specialist keeps the gap between her skills', () => {
    expect(result('specialist').gap.mean).toBeGreaterThanOrEqual(2.4)
  })

  it('SIM-19 the match report covers every game of every scenario', () => {
    const html = buildReport({ seed: 0 })
    const data = JSON.parse(html.match(/const DATA = (.*);\n/)[1])
    expect(data.scenarios.map((s) => s.id)).toEqual(SCENARIOS.map((d) => d.id))
    for (const s of data.scenarios) {
      expect(s.days).toHaveLength(10)
      for (const day of s.days) {
        expect(day.units.length).toBeGreaterThan(0)
        expect(Object.keys(day.after)).toEqual(NAMES)
      }
    }
    const out = process.env.SIM_REPORT ?? path.join(os.tmpdir(), 'sim-report', 'index.html')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, html)
  })

  // The SQL that CI checks recompute_ratings() against must be today's simulator output.
  it('RANK-25 the simulated-season SQL fixtures are up to date (run sim-export.mjs)', () => {
    for (const e of EXPORTS) {
      expect(fs.readFileSync(fixturePath(e), 'utf8').replace(/\r\n/g, '\n')).toBe(seasonSql(e))
    }
  })
})
