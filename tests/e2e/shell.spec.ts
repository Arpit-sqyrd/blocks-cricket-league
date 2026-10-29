import { expect, test, type Page } from '@playwright/test'
import { playerButton, SIGNED_IN_STATE } from './helpers.ts'

const APP_ROUTES = [
  '/',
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

async function expectFits(page: Page) {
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
}

// UX-03 asks for 320px and 430px; 375px is Task 4's acceptance width.
for (const width of [320, 375, 430]) {
  test.describe(`UX-03 widths at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } })

    test.describe('signed in', () => {
      test.use({ storageState: SIGNED_IN_STATE })

      for (const route of APP_ROUTES) {
        test(`UX-03 no horizontal scroll and 44px tap targets on ${route}`, async ({ page }) => {
          await page.goto(route)
          await expect(page.locator('main h1').first()).toBeVisible()
          await expectFits(page)
        })
      }
    })

    test('UX-03 no horizontal scroll and 44px tap targets on /sign-in', async ({ page }) => {
      await page.goto('/sign-in')
      await expect(playerButton(page, 'Aman')).toBeVisible()
      await expectFits(page)

      await playerButton(page, 'Aman').click()
      await expect(page.getByText('Enter your PIN')).toBeVisible()
      await expectFits(page)
    })
  })
}
