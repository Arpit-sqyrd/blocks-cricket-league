# PROGRESS

Task list from `docs/PLAN.md`. Tick each task with a one-line note when its acceptance check passes.

## Phase 1 — Setup

- [x] 1. Scaffold the app — Vite + React + TS strict, ESLint + Prettier, Vitest smoke test, Supabase CLI via `pnpm supabase` (versions upgraded after Task 3, see Notes). Build/test/lint green. Committed in `ee82096`.
- [x] 2. Connect GitHub repo, create Supabase project (browser) — repo private, `main` + `dev` pushed; new Mumbai project `ymsehisxrqhlsisrhoys` (old Sydney one deleted); anon sign-ins, Site URL, 200/h limit; `.env.local` written; both Actions secrets verified. Email provider off (only anonymous enabled).
- [x] 3. Initialize Supabase config and CI — first migration (pgcrypto, pg_cron, pg_net, `private`), pgTAP smoke 6/6, ci #1 (dev) + ci #2 (main) green, deploy #1 green, migration visible in Supabase. Plan: Postgres 15 → 17.
- [x] 4. Build the design tokens and app shell — tokens.css + global.css, 9 placeholder routes, BottomNav (hidden on sign-in, Season 0, Rate, Captains); Vitest 10/10, Playwright UX-03 33/33 at 320/375/430px. Phase 1 P0: SET-01/02/07/10 manual, SET-04 automated, SET-09 via CI + deploy; SET-03/06 wait for Vercel (Task 25).

## Phase 2 — Identity and data

- [x] 5. Write the schema migration — 4 migrations (identity+config, matches, ratings, notifications), RLS on every table, app_config defaults; pgTAP 12/12 incl. RATE-14, RATE-15, S0-03 (ci #7).
- [x] 6. Write the RLS policies and the anonymity test — 6 policies; `private.current_player_id()` + `public.my_player_id()` (approved 2026-10-30); tick/recompute stubs revoked; ANON-01..05 + AUTH-06 24/24 (ci #7).
- [x] 7. Implement name + PIN sign-in and test mode — `list_players`, `claim_player` (bcrypt; BAD_PIN/PIN_LOCKED returned so failures persist, plan edit approved), `sign_out` (AUTH-10), `get_public_config` (+test_mode); Sign in screen + PIN pad, sign-in gate, Home greeting + account sheet (Switch player in test mode). pgTAP AUTH-01..10 + TM-01 28/28; Vitest Sign in screen vs fake backend; Playwright AUTH-01/02/03/04/10, TM-01/02, UX-03 on the gated app (ci #14).
- [x] 8. Load players and the reset script — 12 fixture players (PIN 0000) + placeholder `season0_reveal_at` in seed.sql; `players.prod.sql` (git-ignored) has 14 placeholder names + placeholder reveal, both TBD by Jerry before launch; `reset_test_data.sql` → `private.reset_test_data()`, refuses unless test_mode = 'true'. pgTAP TM-03, TM-04 + seed checks 16/16 (ci #10).

## Phase 3 — Ranking engine

- [ ] 9. Write the ranking fixtures first
- [ ] 10. Implement `recompute_ratings()`
- [ ] 11. Build Season 0
- [ ] 12. Build the leaderboard and profile

## Phase 4 — Match lifecycle

- [ ] 13. Build match requests
- [ ] 14. Implement the balancer
- [ ] 15. Implement matchup suggestion and voting
- [ ] 16. Implement trades and the Teams screen
- [ ] 17. Implement the ready check, match over, and `tick()`
- [ ] 18. Build post-match rating and the soft rating gate

## Phase 5 — PWA and notifications

- [ ] 19. Make it installable
- [ ] 20. Add web push

## Phase 6 — Polish

- [ ] 21. Empty, error, and loading states for every screen
- [ ] 22. Accessibility pass
- [ ] 23. Mobile QA

## Phase 7 — Ship

- [ ] 24. End-to-end test
- [ ] 25. Deploy to Vercel (browser)
- [ ] 26. Launch Season 0

## Notes

- Versions policy (Jerry, 2026-10-29): latest of everything. Now React 19.3, Vite 8.3, React Router 8.5 (`react-router`), Vitest 5, ESLint 10, Node 26 LTS, GitHub Actions checkout/setup-node/upload-artifact v7, pnpm/action-setup v6. Exception: TypeScript 6.0.3, because typescript-eslint 8.72 refuses TS 7 ("does not support TS 7.0"); revisit when it does.
- `pnpm-workspace.yaml` `allowBuilds` permits install scripts for `supabase` only (pnpm blocks them by default; esbuild left with Vite 5).
- `C:\Arpit Agarwal\Workspace` is itself a git repo. Task 2's `git init -b main` in this folder makes a separate nested repo, so never run git commands from the parent.
- Phase 1 done 2026-10-29; `main` fast-forwarded to the Phase 1 tip (deploy #2 green).
- Dummy data (Jerry, 2026-10-30): fixture players and other test records may live in production during testing; Task 26 removes them (`remove_fixtures.sql`, TM-05) and drops `--include-seed` from deploy.yml before launch.
- E2E runs only in CI (it signs in, fails PINs and flips test_mode via test-only SQL); never point Playwright at production. New RPCs must add an AUTH-06 check (unclaimed session → NOT_SIGNED_IN).
- Phase 2 done 2026-10-30; `main` fast-forwarded, deploy #3 applied all 9 migrations. The seed did NOT run in production: the CLI saw `seed.sql` as already applied (Phase 1 version) and only updated its hash, so production has no players yet. Fix (Jerry, 2026-10-30): renamed `seed.sql` → `fixtures.sql` so the next deploy (end of Phase 3) runs it as a new seed path; until then production has no players. Check the deploy log shows `Seeding data from supabase/fixtures.sql`.
- Next: Phase 3, Task 9. Task 8 done with placeholders; real names and reveal time are due before Task 26. Open question for Jerry: switch to the publishable key (plan edit, before launch)?
