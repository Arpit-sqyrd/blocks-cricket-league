import { expect, test } from '@playwright/test'
import { expectHome, FIXTURE_PLAYERS, playerButton, signIn } from './helpers.ts'

test('AUTH-01 first open creates a session and lists every active player', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
  for (const name of FIXTURE_PLAYERS) await expect(playerButton(page, name)).toBeVisible()
})

test('AUTH-03 a claimed name signs in with its PIN', async ({ page }) => {
  await signIn(page, 'Rohan')
  await expectHome(page, 'Rohan')
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
})

test('AUTH-04 a wrong PIN shows tries remaining', async ({ page }) => {
  await signIn(page, 'Kabir', '1111')
  await expect(page.getByRole('alert')).toHaveText("That PIN doesn't match. 4 tries left.")
  await expect(page).toHaveURL(/\/sign-in$/)
})

test('AUTH-10 UX-07 the Home avatar opens Me; sign out returns to Sign in for good', async ({
  page,
}) => {
  await signIn(page, 'Meera')
  await expectHome(page, 'Meera')
  await page.locator('header').getByRole('link', { name: 'Me' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()

  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
})
