import { defineConfig } from 'vitest/config'

// STRESS-01..11 (docs/TEST_CASES.md → STRESS). Kept out of `pnpm test`: they need the local
// Supabase stack, so stress.yml runs them in CI. Files run one at a time so their load doesn't
// overlap; tests inside a file run in order.
export default defineConfig({
  test: {
    include: ['tests/stress/**/*.test.mjs'],
    environment: 'node',
    globalSetup: ['tests/stress/setup.mjs'],
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
})
