import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  enterPin,
  expectHome,
  SIGN_UP_CHOICE,
  signIn,
  skipIntro,
  sql,
  typeName,
} from './helpers.ts'

// Task 28: I'm new → admin approval, the Admin screen, and Forgot PIN. Aman is the CI admin;
// each run uses fresh names so retries never collide with an earlier request.
test.describe.configure({ mode: 'serial' })

const tag = () =>
  Date.now()
    .toString(36)
    .replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)])

test.beforeAll(async () => {
  await sql(`update public.players set is_admin = true where display_name = 'Aman'`)
})

async function adminPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await signIn(page, 'Aman')
  await expectHome(page, 'Aman')
  return page
}

test('AUTH-23 I’m new end to end: request, approval, Home', async ({ page, browser }) => {
  const name = `Rahul ${tag()}`
  await page.goto('/sign-in')
  await skipIntro(page)
  await page.getByRole('button', { name: SIGN_UP_CHOICE }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByRole('radio', { name: /^Player/ })).toBeChecked()
  await page.getByRole('button', { name: 'Choose a PIN' }).click()
  await enterPin(page, '4821')
  await expect(page.getByText('Confirm your PIN')).toBeVisible()
  await enterPin(page, '4821')
  await expect(page.getByRole('heading', { level: 1, name: 'Waiting for approval' })).toBeVisible()

  const admin = await adminPage(browser)
  await admin.goto('/admin')
  await admin.getByRole('button', { name: `Approve ${name}`, exact: true }).click()
  // The request row goes once the approval is saved; only then is the name in Players alone.
  await expect(admin.getByRole('button', { name: `Approve ${name}`, exact: true })).toHaveCount(0)
  await expect(admin.getByText(name)).toBeVisible() // now in the Players list

  await page.getByRole('button', { name: 'Check again' }).click()
  await expectHome(page, name)
})

test('AUTH-24 only admins reach the Admin screen', async ({ page, browser }) => {
  const admin = await adminPage(browser)
  await admin.goto('/me')
  await expect(admin.getByRole('heading', { level: 2, name: 'Admin' })).toBeVisible()
  await admin.getByRole('link', { name: /Requests and players/ }).click()
  await expect(admin.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible()
  await expect(admin.getByRole('heading', { name: 'Waiting to join' })).toBeVisible()
  await expect(admin.getByRole('heading', { name: 'Players' })).toBeVisible()

  await signIn(page, 'Rohan')
  await expectHome(page, 'Rohan')
  await page.goto('/me')
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Admin' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Requests and players/ })).toHaveCount(0)
  await page.goto('/admin')
  await expectHome(page, 'Rohan')
})

test('AUTH-25 Forgot PIN end to end', async ({ page, browser }) => {
  const name = `Reset ${tag()}`
  await sql(
    `insert into public.players (display_name, pin_hash)
     values ($1, extensions.crypt('0000', extensions.gen_salt('bf')))`,
    [name],
  )
  await page.goto('/sign-in')
  await typeName(page, name)
  await page.getByRole('button', { name: 'Forgot PIN?' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Request sent' })).toBeVisible()
  await expect(page.getByText(/Your code: \d{3} \d{3}/)).toBeVisible()
  await page.getByRole('button', { name: 'Back to sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'PIN reset requested' })).toBeVisible()

  const admin = await adminPage(browser)
  await admin.goto('/admin')
  await admin.getByRole('button', { name: `Approve PIN reset for ${name}`, exact: true }).click()
  await expect(
    admin.getByRole('region', { name: 'PIN resets' }).getByText('None waiting.'),
  ).toBeVisible()

  await page.getByRole('button', { name: 'Check again' }).click()
  await expect(page.getByText('Choose a new PIN')).toBeVisible()
  await enterPin(page, '5555')
  await enterPin(page, '5555')
  await expectHome(page, name)

  const other = await (await browser.newContext()).newPage()
  await signIn(other, name, '0000')
  await expect(other.getByRole('alert')).toHaveText('That name and PIN don’t match. Try again.')
})
