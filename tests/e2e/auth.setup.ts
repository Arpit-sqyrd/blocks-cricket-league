import { test as setup } from '@playwright/test'
import { expectHome, signIn, SIGNED_IN_STATE } from './helpers.ts'

// Sign in once and reuse the session for every screen check (shell.spec.ts).
setup('sign in as Dev for the screen checks', async ({ page }) => {
  await signIn(page, 'Dev')
  await expectHome(page, 'Dev')
  await page.context().storageState({ path: SIGNED_IN_STATE })
})
