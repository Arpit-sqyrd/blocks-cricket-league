import { expect, test } from '@playwright/test'
import { expectHome, FIXTURE_PLAYERS, signIn } from './helpers.ts'

test('AUTH-01 first open shows Sign in and Sign up and lists nobody', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign up' })).toBeVisible()
  for (const name of FIXTURE_PLAYERS)
    await expect(page.getByText(name, { exact: true })).toHaveCount(0)
})

test('AUTH-03 a claimed name signs in with its PIN', async ({ page }) => {
  await signIn(page, 'Rohan')
  await expectHome(page, 'Rohan')
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
})

test('AUTH-04 AUTH-26 a wrong PIN or an unknown name says only that they don’t match', async ({
  page,
}) => {
  await signIn(page, 'Kabir', '1111')
  await expect(page.getByRole('alert')).toHaveText('That name and PIN don’t match. Try again.')
  await expect(page).toHaveURL(/\/sign-in$/)
  await signIn(page, 'Nobody Here', '1111')
  await expect(page.getByRole('alert')).toHaveText('That name and PIN don’t match. Try again.')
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
