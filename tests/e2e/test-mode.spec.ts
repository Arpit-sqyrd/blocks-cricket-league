import { expect, test } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// TM-01 flips app_config.test_mode, so these run one at a time.
test.describe.configure({ mode: 'serial' })

test('TM-02 switching players acts as the chosen player', async ({ page }) => {
  await signIn(page, 'Aman')
  await expectHome(page, 'Aman')
  await page.getByRole('button', { name: 'Account' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Rohan', exact: true }).click()
  await expectHome(page, 'Rohan')
})

test('TM-01 the Switch player sheet appears only in test mode', async ({ page }) => {
  await signIn(page, 'Neha')
  await expectHome(page, 'Neha')
  await page.getByRole('button', { name: 'Account' }).click()
  await expect(page.getByRole('heading', { name: 'Switch player' })).toBeVisible()

  try {
    await sql(`update public.app_config set value = 'false' where key = 'test_mode'`)
    await page.reload()
    await expectHome(page, 'Neha')
    await page.getByRole('button', { name: 'Account' }).click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Switch player' })).toHaveCount(0)
  } finally {
    await sql(`update public.app_config set value = 'true' where key = 'test_mode'`)
  }
})
