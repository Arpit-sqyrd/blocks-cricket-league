import { expect, test } from '@playwright/test'

const ROUTES = [
  '/',
  '/sign-in',
  '/season0',
  '/matches/new',
  '/matches/demo',
  '/matches/demo/captains',
  '/teams',
  '/rate',
  '/rankings',
  '/me',
  '/players/demo',
]

// UX-03 asks for 320px and 430px; 375px is Task 4's acceptance width.
for (const width of [320, 375, 430]) {
  test.describe(`UX-03 widths at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } })

    for (const route of ROUTES) {
      test(`UX-03 no horizontal scroll and 44px tap targets on ${route}`, async ({ page }) => {
        await page.goto(route)
        await expect(page.locator('main')).toBeVisible()

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(overflow).toBeLessThanOrEqual(0)

        const small = await page.evaluate(() =>
          [...document.querySelectorAll('a, button, [role="button"]')]
            .map((el) => ({ el, box: el.getBoundingClientRect() }))
            .filter(({ box }) => box.width > 0 && (box.width < 44 || box.height < 44))
            .map(({ el }) => el.textContent?.trim() || el.outerHTML.slice(0, 60)),
        )
        expect(small).toEqual([])
      })
    }
  })
}
