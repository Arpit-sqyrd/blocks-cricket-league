import { defineConfig, devices } from '@playwright/test'

// E2E runs only in CI: the app is the production build (`pnpm preview`) pointed at the
// throwaway local Supabase stack, and tests may use SQL against it (helpers.ts → sql).
// Never point these tests at production; they sign in, fail PINs and flip test_mode.
const isCI = !!process.env.CI
const phone = devices['Pixel 7'] // Chromium-based: CI installs only Chromium. Real iPhones: Task 23.

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: isCI,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // Reduced motion: sheets and confirms appear at once, so axe and assertions never see a frame
  // of a fade-in (half-transparent text fails contrast).
  use: { baseURL: 'http://localhost:5173', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/, use: phone },
    { name: 'mobile', use: phone, dependencies: ['setup'], testIgnore: /full-match\.spec\.ts/ },
    // The full match day (Task 24) leaves most fixture players owing ratings, so it runs alone,
    // after every other spec has finished.
    { name: 'journey', use: phone, testMatch: /full-match\.spec\.ts/, dependencies: ['mobile'] },
  ],
  webServer: {
    command: isCI ? 'pnpm preview --port 5173 --strictPort' : 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !isCI,
  },
})
