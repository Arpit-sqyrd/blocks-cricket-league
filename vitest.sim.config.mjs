import { defineConfig } from 'vitest/config'

// SIM-* simulated seasons (docs/TEST_CASES.md). Kept out of `pnpm test`: sim.yml runs them only
// when the rating logic changes.
export default defineConfig({
  test: {
    include: ['supabase/tests/fixtures/sim.test.mjs'],
    environment: 'node',
    testTimeout: 120_000,
  },
})
