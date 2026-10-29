import { expect, test } from '@playwright/test'
import { enterPin, expectHome, FIXTURE_PLAYERS, playerButton, signIn, sql } from './helpers.ts'

test('AUTH-01 first open creates a session and lists every active player', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
  for (const name of FIXTURE_PLAYERS) await expect(playerButton(page, name)).toBeVisible()
})

test('AUTH-02 an unclaimed name chooses a PIN and lands on Home', async ({ page }) => {
  // Every fixture player already has a PIN, so this test adds an unclaimed one to the CI database.
  await sql(`insert into public.players (display_name) values ('Newbie') on conflict do nothing`)
  await page.goto('/sign-in')
  await playerButton(page, 'Newbie').click()
  await expect(page.getByText('First time? Choose a PIN')).toBeVisible()
  await enterPin(page, '4821')
  await expect(page.getByText('Confirm your PIN')).toBeVisible()
  await enterPin(page, '4821')
  await expectHome(page, 'Newbie')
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

test('AUTH-10 sign out returns to Sign in for good', async ({ page }) => {
  await signIn(page, 'Meera')
  await expectHome(page, 'Meera')
  await page.getByRole('button', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()

  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
})
