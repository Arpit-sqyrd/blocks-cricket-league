import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// UX-08: the rating jargon is gone from every screen (docs/PLAN.md → UI / UX direction); the
// How ratings work sheet carries the plain explanation instead.

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return sources(p)
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [p] : []
  })
}

describe('UX-08 no rating jargon', () => {
  it('no screen says Provisional, Rated by, Calibrated or "Recent matches count more"', () => {
    // The sheet is where the plain explanation lives.
    const screens = sources('src').filter((f) => !f.endsWith('HowRatingsWork.tsx'))
    const hits = screens.filter((file) =>
      /Provisional|Rated by|Calibrated|Recent matches count more|Switch player/.test(
        fs.readFileSync(file, 'utf8'),
      ),
    )
    expect(hits).toEqual([])
  })
})
