# PROGRESS

Task list from `docs/PLAN.md`. Tick each task with a one-line note when its acceptance check passes.

## Phase 1 — Setup

- [x] 1. Scaffold the app — Vite 5 + React 18 + TS 5.8 strict, ESLint 9 + Prettier, Vitest smoke test, Supabase CLI 2.122 via `pnpm supabase`. Build/test/lint green. Committed in `ee82096`.
- [x] 2. Connect GitHub repo, create Supabase project (browser) — repo private, `main` + `dev` pushed; new Mumbai project `ymsehisxrqhlsisrhoys` (old Sydney one deleted); anon sign-ins, Site URL, 200/h limit; `.env.local` written; both Actions secrets verified. Email provider still on, awaiting Jerry.
- [ ] 3. Initialize Supabase config and CI
- [ ] 4. Build the design tokens and app shell

## Phase 2 — Identity and data

- [ ] 5. Write the schema migration
- [ ] 6. Write the RLS policies and the anonymity test
- [ ] 7. Implement name + PIN sign-in and test mode
- [ ] 8. Load players and the reset script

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

- `create-vite` 9 now ships React 19 / Vite 8 / TS 7 / oxlint; pinned back to the plan's React 18 / Vite 5 / TS 5 / ESLint.
- `pnpm-workspace.yaml` `allowBuilds` permits install scripts for `esbuild` and `supabase` only (pnpm blocks them by default).
- `C:\Arpit Agarwal\Workspace` is itself a git repo. Task 2's `git init -b main` in this folder makes a separate nested repo, so never run git commands from the parent.
- Next: Task 3 (Supabase config + CI). Open questions for Jerry: turn off the Email provider? switch to the publishable key (plan edit)?
