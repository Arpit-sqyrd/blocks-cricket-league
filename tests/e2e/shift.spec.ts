import { expect, test, type Page } from '@playwright/test'
import { SIGNED_IN_STATE } from './helpers.ts'

// UX-14: screens don't jump while they load (Jerry, 2026-11-17: "the UI takes a split second to
// load, making things shift upwards"). Cumulative Layout Shift from the browser's own
// layout-shift entries, collected from the very start of the page.

async function cls(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(500)
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            value: number
            hadRecentInput: boolean
          })[]) {
            if (!entry.hadRecentInput) total += entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
        setTimeout(() => resolve(total), 300)
      }),
  )
}

test.describe('UX-14 no layout shift while loading', () => {
  test.use({ storageState: SIGNED_IN_STATE })

  for (const route of ['/', '/matches/new', '/me']) {
    test(`UX-14 ${route} loads without shifting`, async ({ page }) => {
      await page.goto(route)
      await expect(page.locator('main h1').first()).toBeVisible()
      expect(await cls(page)).toBeLessThan(0.02)
    })
  }
})
