import { expect, type Page } from '@playwright/test'
import pg from 'pg'

/** Browser storage of a session signed in as Dev, saved once by auth.setup.ts. */
export const SIGNED_IN_STATE = 'playwright/.auth/player.json'

export const FIXTURE_PLAYERS = [
  'Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
  'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir',
] // prettier-ignore

/** Sign in: type the name and go on to the PIN pad (Task 34: no list of names). */
export async function typeName(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Your name' }).fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('Enter your PIN')).toBeVisible()
}

export async function enterPin(page: Page, pin: string) {
  for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click()
}

/** Sign in through the UI. Fixture players all have PIN 0000. */
export async function signIn(page: Page, name: string, pin = '0000') {
  await page.goto('/sign-in')
  await typeName(page, name)
  await enterPin(page, pin)
}

export async function expectHome(page: Page, name: string) {
  await expect(page.getByRole('heading', { level: 1, name: `Hi, ${name}` })).toBeVisible()
}

/**
 * Test-only SQL against the CI database (docs/PLAN.md allows this for e2e). CI exports
 * SUPABASE_DB_URL from the throwaway local stack; it is never set against production.
 */
export async function sql(text: string, values: unknown[] = []) {
  const connectionString = process.env.SUPABASE_DB_URL
  if (!connectionString) throw new Error('SUPABASE_DB_URL is not set (CI only)')
  const client = new pg.Client({ connectionString })
  await client.connect()
  try {
    return await client.query(text, values)
  } finally {
    await client.end()
  }
}
