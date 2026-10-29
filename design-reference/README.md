# Design reference

Eight phone mockups (390 × 844) exported from the design canvas. They are **reference, not source code**.

- Markup uses a canvas template syntax (`<x-dc>`, `<sc-for>`, `<sc-if>`, `{{ }}` holes) and a runtime (`support.js`) that is not included. Do not copy that syntax or try to run these files.
- Do read them for: layout and spacing, exact colours and font sizes in the inline styles, microcopy, and the interaction logic in each file's `<script>` block (e.g. how the Teams screen computes the trade preview).
- Rebuild each screen in React + CSS Modules using the tokens in `docs/PLAN.md` → "UI / UX direction".
- Where a mockup disagrees with `docs/PLAN.md`, the plan wins. Known gaps in the mockups: the soft rating-gate banners, the "Didn't see enough of this player" skip on Rate, the stale-rankings banner, and the Sign in screen (not drawn).

| File | Screen |
|---|---|
| Main.dc.html | Home |
| Rate.dc.html | Rate a player |
| Leaderboard.dc.html | Rankings |
| Teams.dc.html | Teams (captains, trades, press start) |
| Profile.dc.html | Player profile |
| Season0.dc.html | Season 0 rating |
| MatchRequest.dc.html | Match request |
| Captains.dc.html | Captain matchup vote |
