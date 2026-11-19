import { expect, test } from '@playwright/test'
import { expectHome, FIXTURE_PLAYERS, SIGN_IN_CHOICE, SIGN_UP_CHOICE, signIn } from './helpers.ts'

const WELCOME = 'Our box cricket, sorted'

test('AUTH-01 AUTH-29 first open shows a welcome with two choices and lists nobody', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
  await expect(page.getByRole('heading', { level: 1, name: WELCOME })).toBeVisible()
  await expect(page.getByRole('button', { name: SIGN_UP_CHOICE })).toBeVisible()
  await expect(page.getByRole('button', { name: SIGN_IN_CHOICE })).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  for (const name of FIXTURE_PLAYERS)
    await expect(page.getByText(name, { exact: true })).toHaveCount(0)
})

test('AUTH-03 a claimed name signs in with its PIN', async ({ page }) => {
  await signIn(page, 'Rohan')
  await expectHome(page, 'Rohan')
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
})

test('AUTH-04 AUTH-26 AUTH-30 a wrong PIN or an unknown name says only that they don’t match', async ({
  page,
}) => {
  await signIn(page, 'Kabir', '1111')
  await expect(page.getByRole('alert')).toHaveText('That name and PIN don’t match. Try again.')
  await expect(page).toHaveURL(/\/sign-in$/)
  await signIn(page, 'Nobody Here', '1111')
  await expect(page.getByRole('alert')).toHaveText('That name and PIN don’t match. Try again.')
  await expect(page).toHaveURL(/\/sign-in$/)
  // AUTH-30: maybe they're new.
  await page.getByRole('button', { name: 'New here? Sign up' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign up' })).toBeVisible()
})

test('AUTH-10 UX-07 the Me tab opens Me; sign out returns to Sign in for good', async ({
  page,
}) => {
  await signIn(page, 'Meera')
  await expectHome(page, 'Meera')
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Me', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { level: 1, name: WELCOME })).toBeVisible()

  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
})
