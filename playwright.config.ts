import { defineConfig, devices } from '@playwright/test'

// E2E specs land in Task 24. In CI the app is the production build (`pnpm preview`) pointed at
// the throwaway local Supabase stack; locally it is the dev server.
const isCI = !!process.env.CI

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: isCI,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:5173' },
  // Chromium-based phone profile: CI installs only Chromium. Real iPhone checks are Task 23.
  projects: [{ name: 'mobile', use: { ...devices['Pixel 7'] } }],
  webServer: {
    command: isCI ? 'pnpm preview --port 5173 --strictPort' : 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !isCI,
  },
})
