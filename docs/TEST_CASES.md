# Office Cricket League — Test cases

Companion to `PLAN.md`. Every automated case becomes one test whose name starts with its ID (e.g. `RATE-07 joining with a pending rating fails`).

**Type:** DB = pgTAP (`supabase test db`) · Unit = Vitest · Sim = Vitest simulation (`pnpm test:sim`, run by `sim.yml` only when the rating logic changes) · E2E = Playwright · Stress = `tests/stress/` (`stress.yml`) · Manual = a person on a real device.
**Priority:** P0 = blocks launch · P1 = must pass before real players use it · P2 = polish.

**Shared fixtures** (from `supabase/fixtures.sql`): 12 players (Aman, Priya, Isha, Sachin, Neha, Karan, Rohan, Meera, Vikram, Arjun, Dev, Kabir), PIN `0000`, `test_mode = 'true'`, `min_players = 6` (10 before Phase 6b).

**Retired in Phase 6b** (simpler match flow, 2026-11-03): CAP-* (captain vote and nominations), TRD-* (captain trades), TM-01 and TM-02 (Switch player), PWA-05 ("N more needed" push). Their IDs are not reused. MR-*, LIFE-*, PWA-04 and E2E-01 were rewritten for the new flow; TEAM-* is new. "League mean" in the RANK cases is 6.5 unless stated. Time-based cases set timestamps in the past and call `tick()` rather than waiting. DB and E2E cases run in GitHub Actions (`ci.yml`), not on the dev PC.

---

## SET — Account setup (browser and CLI)

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| SET-01 | Repo is private | Open the GitHub repo settings | Visibility private; default branch `main` | Manual | P0 |
| SET-02 | Only anonymous sign-in on | Supabase → Authentication → Sign In / Providers | Anonymous sign-ins on; email, phone and all OAuth providers off | Manual | P0 |
| SET-03 | Env vars scoped to Production | Vercel → Project → Settings → Environment Variables | All three `VITE_` vars set for Production only | Manual | P0 |
| SET-04 | No secrets leaked | Search the repo, `SETUP_LOG.md` and git history for `service_role`, `VAPID_PRIVATE`, `password` | No secret values found; `.env.local` is git-ignored | Unit (CI grep) | P0 |
| SET-05 | Edge Function secrets set | Supabase → Edge Functions → Secrets | `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and `PUSH_HOOK_SECRET` present (names only) | Manual | P1 |
| SET-06 | Production smoke test | Open the Vercel production URL on a phone | Sign in screen loads and lists players | Manual | P0 |
| SET-07 | Project matches the plan | Supabase → Project Settings | Plan Free; region Mumbai (`ap-south-1`) | Manual | P0 |
| SET-08 | Anonymous rate limit raised | Supabase → Authentication → Rate Limits | Anonymous sign-ins 200/hour (not unlimited) | Manual | P1 |
| SET-09 | CI and deploy wired | Push to `dev`, then fast-forward `main` | `ci.yml` green on `dev`; `deploy.yml` runs only after `ci.yml` is green on `main`, and the migrations appear in Supabase | Manual | P0 |
| SET-10 | GitHub Actions secrets present | Repo → Settings → Secrets and variables → Actions | `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` listed (names only) | Manual | P0 |

## AUTH — Name + PIN sign-in

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| AUTH-01 | First open creates a session | Open the app with no stored session; an unclaimed session calls `list_players` | Anonymous session exists; Sign in shows Sign in and Sign up and no player names; `list_players` raises `NOT_SIGNED_IN` | DB + E2E | P0 |
| AUTH-02 | A name without a PIN can't be claimed | A legacy player row with no PIN; a session calls `claim_player` with any PIN | `BAD_PIN`; nothing maps (newcomers use I'm new, AUTH-11) | DB | P0 |
| AUTH-03 | Sign in to a claimed name | New session, pick the same player, enter 4821 | Signed in as that player | E2E | P0 |
| AUTH-04 | Wrong PIN | Enter 1111 for a claimed player | `BAD_PIN`; screen shows tries remaining | DB + E2E | P0 |
| AUTH-05 | Lockout | 5 wrong PINs within an hour, then the correct one | 6th attempt returns `PIN_LOCKED` even with the right PIN; succeeds once the oldest failure is over an hour old | DB | P1 |
| AUTH-06 | Unclaimed session is powerless | Unclaimed session calls `join_match`, `submit_match_ratings`, `get_leaderboard` | Each raises `NOT_SIGNED_IN`; only `list_players` and `claim_player` work | DB | P0 |
| AUTH-07 | Inactive player blocked | Set a player `active = false`, then call any RPC as them | `NOT_ON_ROSTER`; player missing from `list_players` | DB | P1 |
| AUTH-08 | Two devices, one player | Claim the same player from two sessions | Both sessions act as the same player | DB | P2 |
| AUTH-09 | PIN is hashed | Inspect `players.pin_hash` after a claim | Starts with `$2` (bcrypt); never equals the PIN | DB | P0 |
| AUTH-10 | Sign out | Tap Sign out | Returns to Sign in; old session no longer maps to the player | E2E | P1 |
| AUTH-11 | Join request is not a player | New session calls `request_join('Rahul','4821')`, then `join_match`, `get_leaderboard`, `list_players` | Request is pending; the RPCs raise `NOT_SIGNED_IN`; Rahul is not listed; `get_my_access().state = 'pending'` | DB | P0 |
| AUTH-12 | Names are unique ignoring case | Player Sachin exists; request 'sachin'. A pending request for 'Tej' exists; request ' tej ' | `NAME_TAKEN` both times; 'A', a 21-character name and 'R2D2' raise `NAME_INVALID` | DB | P0 |
| AUTH-13 | One pending request per session | Same session calls `request_join` twice | Second raises `REQUEST_PENDING`; after `cancel_join_request` the name is free | DB | P1 |
| AUTH-14 | Approval makes a player and signs them in | Admin approves Rahul's request | `players` row with the request's PIN hash and `approved_by` set; the asking session maps to it; Rahul can also sign in elsewhere with 4821 | DB | P0 |
| AUTH-15 | Rejection frees the name, shown once | Admin rejects Rahul | `get_my_access().state = 'rejected'` until `acknowledge_access`, then `'none'`; another session can request 'Rahul' | DB | P1 |
| AUTH-16 | Admin RPCs refuse non-admins | A non-admin player calls every `admin_*` RPC; a newcomer session calls them too | Each raises `NOT_ADMIN` (`NOT_SIGNED_IN` for the newcomer); nothing changes | DB | P0 |
| AUTH-17 | Admins make admins; the last one stays | Admin A makes B admin; B removes A's role; B tries to remove their own role and to remove themselves | Roles change; the last two raise `LAST_ADMIN` | DB | P0 |
| AUTH-18 | Bootstrap only once | `private.bootstrap_admin('Arpit')` with a pending request, then again for another name | First approves and sets `is_admin`; second refuses because an admin exists; `authenticated` cannot call it | DB | P0 |
| AUTH-19 | PIN reset bound to asker or code | Session X requests a reset for Sachin and gets a code; admin approves; session Y calls `set_new_pin` without the code, with a wrong code, then with the code | `BAD_CODE` twice, then success; X could finish without a code; 5 wrong codes cancel the request | DB | P0 |
| AUTH-20 | Reset needs approval and expires | `set_new_pin` before approval; after rejection; 25 h after approval | `RESET_NOT_APPROVED` each time; `get_my_access().reset.state` reports rejected / expired | DB | P0 |
| AUTH-21 | New PIN signs out other devices | Sachin signed in on two sessions; a third finishes a reset | Only the third session maps to Sachin; the old PIN fails and the new one works | DB | P0 |
| AUTH-22 | Remove and bring back | Admin removes Kabir (in no open match), then a player on a `teams_set` roster | Kabir unlisted, sessions unmapped, his given ratings still count, name still taken; the second raises `PLAYER_IN_MATCH`; Bring back relists Kabir | DB | P1 |
| AUTH-23 | I'm new end to end | Fresh browser: I'm new → Rahul, PIN 4821 twice → waiting screen; an admin approves in another context; reload | Home greets Rahul | E2E | P0 |
| AUTH-24 | Admin screen | Admin opens Me → Admin | Sees the pending request and the players list; a non-admin has no Admin entry and `/admin` redirects home | E2E | P0 |
| AUTH-25 | Forgot PIN end to end | Sign in → type Kabir → Forgot PIN → code shown; admin approves; the same browser sets 5555 | Signed in as Kabir; 0000 no longer works | E2E | P1 |
| AUTH-26 | Sign in by name | Unclaimed session: `sign_in(' t7 new ', '4821')`; then a wrong PIN; then a name nobody has | Signed in (name matched ignoring case and spaces); `BAD_PIN` with no tries count both times, so a name's existence isn't revealed | DB + Unit | P0 |
| AUTH-27 | Lockout through Sign in | 5 wrong PINs for a real name via `sign_in`, then the right one | `PIN_LOCKED`, the same lockout as `claim_player` | DB | P0 |
| AUTH-28 | Forgot PIN by name | `request_pin_reset_by_name('kabir')`; then 'Nobody' | A 6-digit code and Kabir's id; `NOT_ON_ROSTER` | DB | P1 |
| AUTH-29 | Welcome with two choices | Open the app on a new device | A welcome view: what the app is, then I’m new here – Sign up and I’ve played before – Sign in; no form until one is chosen; Back returns to it | Unit + E2E | P0 |
| AUTH-30 | Wrong sign-in suggests Sign up | Sign in with an unknown name or a wrong PIN | The don’t-match message, plus New here? Sign up, which opens Sign up | Unit + E2E | P1 |
| AUTH-31 | Admin list groups and hides removed | Admin opens /admin with players, spectators and a removed player | A "Players" list then a "Spectators" list, each A–Z; only Admin is tagged; the removed person isn't shown anywhere | Unit | P1 |

## TM — Test mode and reset

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| TM-03 | Reset is guarded | Run `reset_test_data.sql` with `test_mode = 'false'` | Raises an exception; zero rows deleted | DB | P0 |
| TM-04 | Reset clears play data only | Run with `test_mode = 'true'` after a full match | Matches, ratings, votes, trades, snapshots gone; players and PINs kept | DB | P0 |
| TM-05 | Clear-all is guarded | Run `clear_all_data.sql` once with `test_mode = 'false'` and once with `'true'` | Refuses and deletes nothing when false; when true, no players, sessions, join or reset requests, PIN attempts or play data remain, and `app_config` is unchanged | DB | P0 |

## S0 — Season 0

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| S0-01 | Queue contents and order | `get_season0_queue('bat')` as Sachin, twice; then as Priya | 11 players (no self); same order both times for Sachin; Priya's order differs | DB | P1 |
| S0-02 | Save a tier and "not sure" | Submit tier 3 for Aman, NULL for Kabir | Both stored; NULL is not converted to a number | DB | P0 |
| S0-03 | Self-rating rejected | Sachin submits for Sachin | `SELF_RATING` | DB | P0 |
| S0-04 | Locked after reveal | Set `season0_reveal_at` in the past, submit | Rejected; existing tiers unchanged | DB | P1 |
| S0-05 | Hidden before reveal | `get_leaderboard()` before reveal | Empty list; Rankings screen shows the countdown | DB + E2E | P0 |
| S0-06 | Reveal computes once | Reveal time passes; call `private.reveal_season0()` twice (`tick()` calls it from Task 17) | `recompute_ratings()` runs once; `season0_computed_at` set | DB | P0 |
| S0-07 | Thin Season 0 gives no prior | A player with only 2 Season 0 raters in a skill | No prior: no rating until a rated match, then the match scores alone; never the league mean or their 2-rater average | DB | P1 |
| S0-08 | Card flow | Open Season 0; answer bat, bowl and field for the first teammate (one "Not sure"); Next; reload | One teammate per card with all three skills; Next enabled only once all three are answered; the progress bar moves to 2 of 11; reload keeps the answers; 11 cards take 33 taps plus 11 Next | E2E | P1 |

## MR — Match requests and joining

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| MR-01 | Propose joins the proposer | Propose for tomorrow 7 AM, venue " Ground 2 " | Match `proposed`, venue trimmed; the proposer is in; a blank venue is rejected | DB | P0 |
| MR-02 | Start time grace | Propose for 29 minutes ago, then 31 minutes ago | First accepted ("Now" at the ground); second `START_IN_PAST` | DB | P1 |
| MR-03 | Join and leave | Join, then leave; "Can't make it" without having joined | Participant row added, then `left_at` set; the no is recorded | DB | P0 |
| MR-04 | Double join | Join the same match twice | One participant row | DB | P1 |
| MR-05 | No quorum gate | 10 players join a proposed match | Still `proposed`; no matchup options or votes are created | DB | P0 |
| MR-06 | Joining at teams_set | Join a `teams_set` match | Allowed; the joiner is backfilled onto a side (see BAL-05), nobody else moves | DB | P0 |
| MR-07 | Closed after live | Join a `live` match | `MATCH_NOT_JOINABLE` | DB | P0 |
| MR-08 | Drop below 6 after teams | 6 in at `teams_set`, 1 leaves | Status and teams kept; `start_match` refuses with `NOT_ENOUGH_PLAYERS`; the Match screen shows "1 more to start" | DB + Unit | P1 |
| MR-09 | Cancel | Proposer cancels in `proposed` and in `teams_set`; another player tries; proposer tries on a `live` match | Proposer succeeds twice; `NOT_PROPOSER`; `INVALID_TRANSITION` | DB | P1 |
| MR-10 | Counter copy | Match screen with 4 in, then 6 | "2 more to make teams" with Make teams disabled → Make teams enabled | Unit | P2 |
| MR-11 | Venue default | Open Propose, also after a match at "Ground 2" | Venue reads "Box cricket, M3M Urbana" and can be edited | Unit | P1 |
| MR-12 | Propose now | Open Propose (Now is the default), then "Propose and join" | No date or time fields; `propose_match` gets the current time; lands on the new Match screen | Unit | P2 |
| MR-13 | Pick a time | Open Propose | Now and Pick a time are two separate choices with Now selected (decision 2026-11-17); date and time fields show only after choosing Pick a time | Unit | P2 |

## TEAM — Make teams, captains and moves

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| TEAM-01 | Make teams from 6 | 5 in: any participant calls `make_teams`; a 6th joins; a non-captain participant calls it with no captains | `NOT_ENOUGH_PLAYERS`, then `teams_set` with the top `suggest_captains` pair as captains (A and B) and every participant on a side | DB | P0 |
| TEAM-02 | Only players in the match | A player not in the match calls `make_teams`, `move_player`, `start_match`, `undo_start`, `mark_over`, `play_again` | Each raises `NOT_A_PARTICIPANT`; nothing changes | DB | P0 |
| TEAM-03 | Suggestions | Fixture ratings; Aman vs Priya captained 2 days ago; Karan 7.1 and Kabir 5.6 | ≤ 3 pairs, no player in two; Aman vs Priya and Karan vs Kabir not suggested; same answer twice; nothing stored | DB | P1 |
| TEAM-04 | Pending players aren't suggested | Isha owes ratings from an earlier day; Kabir only from a game earlier the same day | Isha in no suggested pair; Kabir can be; "Pick any 2" with Isha works | DB | P0 |
| TEAM-05 | Pick any 2 | `make_teams(m, Rohan, Neha)`; then with a non-participant; then the same player twice; then only one captain | Rohan A, Neha B, fresh split; `NOT_A_PARTICIPANT`; `INVALID_TRANSITION`; `INVALID_TRANSITION` | DB | P1 |
| TEAM-06 | Re-making resets moves | After a move, call `make_teams` again | Fresh balanced split; the moved player is wherever the balancer puts them | DB | P1 |
| TEAM-07 | Move a player | Move a non-captain; move a captain; move someone not in the match | Player on the other side and the new balance returned (sides may be uneven); `INVALID_TRANSITION`; `NOT_A_PARTICIPANT` | DB | P0 |
| TEAM-08 | Match day only | `make_teams` and `start_match` on a match whose start is tomorrow in league time | `NOT_MATCH_DAY` both times | DB | P1 |
| TEAM-09 | Captain leaves | Captain A taps Can't make it at `teams_set` | The next suggestion without them becomes captains; fresh split; status stays `teams_set` | DB | P1 |
| TEAM-10 | Teams-out push | First `make_teams`; then `make_teams` again | Every participant gets one `teams_made`; the second call sends nothing | DB | P1 |
| TEAM-11 | Teams UI | Match screen at `teams_set` | Two plain team columns, captains marked (C); "Change captains" in the ⋯ sheet calls `make_teams` with the new pair; "Swap Players" then one non-captain on each side calls `swap_players` (captains not tappable; tap-to-move gone since Task 47); the balance meter only when ratings are on, never individual ratings | Unit | P1 |

## BAL — Team balancing and backfill

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| BAL-01 | Basic split | 10 participants, captains Sachin and Isha | 5 vs 5; captains on opposite teams | DB | P0 |
| BAL-02 | Quality across sizes | 22 synthetic rated players inserted inside the test transaction; run with 10 through 22 participants | Every skill's average differs by ≤ 0.5 between teams | DB | P0 |
| BAL-03 | Speed | 22 synthetic participants (as BAL-02) | `balance_teams` completes in < 500 ms | DB | P1 |
| BAL-04 | Uneven teams | 11 participants | 6 vs 5; smaller team's average is 0.3 ± 0.15 higher | DB | P1 |
| BAL-05 | Backfill | Join a 13th player at `teams_set` | Placed on the side that minimises the gap; no existing player changes team | DB | P0 |
| BAL-06 | Unrated joiner | Player with no ratings joins | Treated at league mean per skill | DB | P1 |
| BAL-07 | Leaver | Non-captain leaves at `teams_set` | Removed; no one else moves | DB | P1 |
| BAL-10 | Small games | 6, 7, 8 and 9 players rated 9.0 down to 5.0 with uneven skills; captains a close pair, then the two best | The balancer's split is the best one there is (every split tried); every skill within 0.5 of its target (equal sides: equal; uneven: the short side 0.3 stronger, as BAL-04) | DB | P0 |
| BAL-11 | Specialists | 10 players: 3 bowlers (bowl 9, bat 4), 3 batters (bat 9, bowl 4), 4 all-rounders | The best split there is; both sides get a specialist bowler and a specialist batter; every skill within 0.5 | DB | P1 |
| BAL-12 | Nobody rated yet | 10 players with no ratings (before the Season 0 reveal) | Everyone counts as the league mean; 5 v 5; reproducible; every split looks equally even, so until ratings exist the teams are effectively a fixed shuffle | DB | P1 |
| BAL-13 | Two strong captains | 10 players; "Pick any 2" chooses the two highest-rated | Captains on opposite sides; the best split there is; every skill still within 0.5 | DB | P1 |
| BAL-09 | Balance meter | Unit test the meter with team averages | % even from `get_team_balance`; per-skill bars lean to the stronger side; uneven counts shown as "6 v 5" | Unit | P1 |
| BAL-08 | Evenness formula | Unit test the display helper | gap 0.38 → 94%; gap 0 → 100%; gap 7 → 0% (never negative) | Unit | P1 |

## LIFE — Start, undo, over, and the tick job

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| LIFE-01 | Anyone in the match starts | A non-captain participant calls `start_match` at `teams_set` | `live`; `started_at` set | DB | P0 |
| LIFE-02 | Roster locks; start needs 6 | Join a `live` match; `start_match` with 5 in | `MATCH_NOT_JOINABLE`; `NOT_ENOUGH_PLAYERS` | DB | P0 |
| LIFE-03 | Undo within 5 minutes | `undo_start` 4 minutes after the start | Back to `teams_set` with the same captains and teams; `started_at` cleared | DB | P0 |
| LIFE-04 | Undo window closes | `undo_start` 5 min 1 s after the start | `UNDO_EXPIRED`; still `live` | DB | P0 |
| LIFE-05 | Anyone in the match ends it | A non-captain participant calls `mark_over` | `over`; rating opens; no push yet (RATE-23) | DB | P0 |
| LIFE-06 | 3-hour auto over | `started_at` 3h 1m ago; `tick()` | `over` | DB | P0 |
| LIFE-07 | Not before 3 hours | `started_at` 2h 59m ago; `tick()` | Still `live` | DB | P0 |
| LIFE-08 | Close at 48 hours | `over_at` 48h 1m ago; `tick()` | `closed`; `recompute_ratings()` ran; new leaderboard snapshot | DB | P0 |
| LIFE-09 | Unstarted matches expire | `proposed` 2h 1m and 1h 59m after `starts_at`; `teams_set` 3h 1m and 2h 59m after; `tick()` | The first of each pair `cancelled`; the others unchanged | DB | P1 |
| LIFE-10 | Tick is idempotent | Call `tick()` twice in a row in each scenario above | Second call changes nothing | DB | P0 |
| LIFE-11 | Invalid transition | `mark_over` on `teams_set`; `start_match` on `proposed`; `undo_start` on `teams_set`; `move_player` on `live` | `INVALID_TRANSITION` each time | DB | P1 |
| LIFE-12 | Captain counts | Start a match; undo; start again; play again same sides and start; play again new sides and start | +1 each for the captains; undo takes it back; restart +1; same sides adds none; new sides +1 for its captains | DB | P1 |
| LIFE-13 | Play again, same sides | A non-captain participant calls `play_again(m, false)` after `over` | New match `teams_set`, same match day and venue, same captains and teams | DB | P0 |
| LIFE-14 | Play again, new sides | A participant calls `play_again(m, true)` | New match `teams_set` with the top suggested captains (fresh pair) and a balanced split; no vote | DB | P0 |
| LIFE-15 | Play again limits | Non-participant calls it; a participant 2h 1m after `over_at`; a participant on a `live` match | `NOT_A_PARTICIPANT`; `INVALID_TRANSITION`; `INVALID_TRANSITION` | DB | P1 |
| LIFE-16 | Leaving and arriving between games | After play again, two players tap Can't make it and one new player joins | Leavers removed without a rebalance; joiner backfilled; `start_match` refused with `NOT_ENOUGH_PLAYERS` below 6 | DB | P1 |
| LIFE-17 | Match day uses league time | Games at 05:00 and 07:00 IST on the same date (the first is the previous UTC day) | Same match day | DB | P1 |
| LIFE-18 | Play again UI | A player opens the Match screen after End match | Same teams / New teams shown to players in the match; the new match shows "Match 2 today" | E2E | P1 |
| LIFE-19 | Start and undo UI | Tap Start match; confirm; within 5 minutes tap Undo start | A "Start the match?" sheet reads "8 players, 4 v 4. Teams can’t change after this." with Start / Not yet; Live shows End match and Undo start with the time left; Undo returns to Teams | Unit | P1 |

## RATE — Post-match rating and the rating gate

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| RATE-01 | Queue | `get_rating_queue` after `over` | Every locked-roster participant except the caller | DB | P0 |
| RATE-02 | Full rating | Submit bat 7, bowl 6, field 8 | 3 rows stored; player marked answered | DB | P0 |
| RATE-03 | Resubmit updates | Submit the same player again with bat 8 | Still 3 rows; bat now 8 | DB | P0 |
| RATE-04 | Skill skip | Submit bowl null ("didn't bowl") | No bowl row; player still marked answered | DB | P0 |
| RATE-05 | Fielding required | Submit with field missing and not unseen | Rejected | DB | P1 |
| RATE-06 | Whole-player skip | Submit `{"unseen": true}` | No rating rows; `rating_progress.unseen = true`; counts as answered | DB | P0 |
| RATE-07 | Soft gate allows join | `rating_gate = 'soft'`; 1 player unanswered; `join_match` | Join succeeds; player still pending | DB | P0 |
| RATE-08 | Hard gate blocks, then lifts | `rating_gate = 'hard'`; `join_match` with 1 unanswered; answer it; join again | First call `RATING_PENDING`; second succeeds | DB | P0 |
| RATE-09 | Only the last match day gates | Player played on days 1 and 2, finished day 2, never rated day 1 | Not gated | DB | P1 |
| RATE-10 | Cancelled or removed doesn't gate | Last match cancelled, or player left before start | Not gated | DB | P0 |
| RATE-11 | Non-player not gated | Player not on the last match's locked roster | Not gated | DB | P0 |
| RATE-12 | Late ratings count | Rate match 1 after its 48h close, then match 2 closes | Late rating included in match 2's recompute | DB | P1 |
| RATE-13 | Window ends at the next match day | Caller's next match on a later day is `live`; try rating the earlier one | `RATING_WINDOW_CLOSED` | DB | P1 |
| RATE-14 | Invalid targets | Rate self; rate a non-participant; rate during `live` | `SELF_RATING`; rejected; rejected | DB | P0 |
| RATE-15 | Score bounds | Submit 0 and 11 | Rejected by the CHECK constraint | DB | P1 |
| RATE-16 | Soft gate UI | Pending player taps I'm in | Rate screen opens with "Join now, rate later" at the bottom; finishing returns to the Match screen and joins automatically; tapping the link joins immediately | E2E | P0 |
| RATE-16b | Hard gate UI | Same with `rating_gate = 'hard'` | "Join now, rate later" is not shown | E2E | P1 |
| RATE-17 | Rate screen UI | Open the Rate screen | No score preselected; Next disabled until all three skills are scored or skipped | E2E | P1 |
| RATE-18 | Late banner | Open Rate after 48h | Banner explains late ratings still count and unlock the latest rankings | E2E | P2 |
| RATE-19 | Stale rankings while pending | Pending player calls `get_leaderboard` and `get_profile` after a newer recompute | `stale = true`; values match the pre-pending snapshot | DB | P0 |
| RATE-20 | Unlock on last answer | Same player answers their final teammate | Next `get_leaderboard` call returns current data, `stale = false` | DB | P0 |
| RATE-21 | Stale is consistent | Pending player opens Home, Rankings and Profile | All three show the locked banner; none shows fresh numbers | E2E | P0 |
| RATE-22 | Completion counter | 8 of 11 participants finish | `get_rating_completion` returns 8 / 11 with no names; Rate header shows "8 of 11 have rated" | DB + E2E | P1 |
| RATE-23 | One push per day | 3-game day: a player marks each game over and plays again twice; `tick()` after each | No rating push while a later game that day is before `over`; each player gets one push 10 min after their last game, covering all their games; a player who left after game 1 gets theirs then | DB + Manual | P1 |
| RATE-24 | Health query | Run `rating_health.sql` on fixture matches | Per match: share finished within 48h and share of unseen skips, matching hand counts | DB | P1 |
| RATE-25 | Same-day game never gates | Game 1 `over` with answers missing; on game 2 the same day: `join_match` with `rating_gate = 'hard'`, be a suggested captain | Both succeed | DB | P0 |
| RATE-26 | Rate after the last game | Game 2 the same day is `live`; submit ratings for game 1 | Accepted | DB | P0 |
| RATE-27 | The whole day gates the next day | Day 1 has 3 games; player finished game 3 only; next day, `rating_gate = 'hard'` and `join_match` | `RATING_PENDING`; `get_pending_rating` returns game 1 with `games = 2` | DB | P0 |
| RATE-28 | Day queue order | Open Rate after a 3-game day | Match 1's queue first with "Match 1 of 3 · player 1 of 11"; finishing it moves to match 2 | E2E | P1 |
| RATE-29 | No banner before a recompute | Pending player calls `get_leaderboard` before any newer snapshot exists | `stale = false` | DB | P1 |

## RANK — Ranking engine (pure helpers, then full recompute)

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| RANK-01 | Generous offset | `rater_offset(9.0, 40, 6.5, 10)` | 2.00 | DB | P0 |
| RANK-02 | Harsh offset | `rater_offset(4.5, 40, 6.5, 10)` | −1.60 | DB | P0 |
| RANK-03 | Few ratings shrink | `rater_offset(9.0, 2, 6.5, 10)` | 0.42 | DB | P0 |
| RANK-04 | Trim two at n ≥ 8 | `trimmed_mean([10,10,8,7,7,6,6,2])`: drops 2, 6 and 10, 10 | 7.00 (dropping one of each would give 7.33) | DB | P0 |
| RANK-05 | Trim at exactly 5 | `trimmed_mean([9,8,7,6,1])` | 7.00 | DB | P1 |
| RANK-06 | Plain mean at n = 4 | `trimmed_mean([9,7,6,4])` | 6.50 | DB | P0 |
| RANK-07 | Too few raters | `trimmed_mean([8,7])`; for a match score `trimmed_mean([9,8,7], 4)` | NULL (discarded); NULL (a match score needs 4 raters) | DB | P0 |
| RANK-08 | Prior blend | `blend(7.0, [8.5, 8.0], [0, 1], 3, 0.85, 0.93)`: prior weight 3 × 0.93² | 7.53 | DB | P0 |
| RANK-09 | No matches yet | `blend(7.0, [], [], 3, 0.85, 0.93)` | 7.00 | DB | P1 |
| RANK-10 | No prior | `blend(NULL, [8.0, 6.0], [0, 1], 3, 0.85, 0.93)`; then `blend(NULL, [], [], 3, 0.85, 0.93)` | 7.08 (match scores alone, no league mean); then NULL | DB | P0 |
| RANK-11 | Straight-line detection | `is_straight_line` on [7,7,7,7], [7,7,7], [7,7,7,8] | true, false (n < 4), false | DB | P0 |
| RANK-12 | Season 0 tier map | Tiers [4, 3, 3, NULL], zero offsets | 9.5, 7.5, 7.5 used; NULL excluded; mean 8.17 | DB | P0 |
| RANK-13 | Generous rater cancels out | Fixture + a rater giving varied 8–10 scores (mean ≈ 9), never identical across 4+ ratees in a skill and match, so the straight-line filter doesn't remove them | No player's skill rating moves by more than 0.1 (a rater squeezed into a 3-point band still nudges the strongest and weakest players by up to about 0.06) | DB | P0 |
| RANK-14 | Harsh rater cancels out | Fixture + a rater giving varied 3–5 scores (mean ≈ 4), not straight-lined | No player's skill rating moves by more than 0.1 (a rater squeezed into a 3-point band still nudges the strongest and weakest players by up to about 0.06) | DB | P0 |
| RANK-15 | Straight-liner excluded | A rater gives all 7s for batting across 6 ratees | Their batting scores for that match are ignored; their bowling and fielding still count | DB | P1 |
| RANK-16 | Skips excluded, not zero | Player skipped on bowling by 4 of 9 raters | Bowling uses the 5 real scores; no zeros | DB | P0 |
| RANK-17 | Overall | Bat 7.8, bowl 6.9, field 7.5 | Overall 7.40 | DB | P1 |
| RANK-18 | Provisional rule | (rated matches, S0 raters) = (2, 4), (3, 0), (0, 5) | true, false, false | DB | P1 |
| RANK-19 | Full fixture | Load `tests/fixtures/ratings.sql`; recompute | Every `skill_ratings` value within 0.01 of `private.expected_ratings` | DB | P0 |
| RANK-20 | Deterministic | Recompute twice | Identical results | DB | P0 |
| RANK-21 | Anchor from Season 0 | Season 0 tiers [4, 3, 3, 2] only; reveal; then add match ratings averaging 9 and recompute | `league_mean` = 7.375 after the reveal and still 7.375 after the match ratings | DB | P0 |
| RANK-23 | Trim one at n = 7 | `trimmed_mean([10,10,8,7,6,5,2])` | 7.20 | DB | P1 |
| RANK-24 | Overall with an unrated skill | Bat 7.8, bowl NULL (no prior, never bowled), field 7.5 | Overall 7.65; bowling shows "—"; the player is left out of the Bowl tab | DB | P1 |
| RANK-25 | Simulated seasons | Load the two `simulate.mjs` seasons exported as SQL fixtures (Task 10); recompute | Every `skill_ratings` value within 0.01 of the oracle's | DB | P0 |
| RANK-22 | Season 0 fades | `blend(7.0, ten scores of 9.0 at k = 0..9, 3, 0.85, 0.93)` | 8.57 (Season 0 weight 1.45 of 6.81) | DB | P1 |

## SIM — Simulated box cricket seasons

`supabase/tests/fixtures/sim.test.mjs` plays 40 seasons per situation (20 for the day-by-day ones) among the 12 fixture players: 10 match days of 1–3 games, 10–12 players a day, sides kept or reshuffled between games, ratings for all of a day's games given after the last one, 85% of players rating. Each behaviour is played against an honest twin season with identical games, so the difference is that behaviour alone. Marks are means over the seasons; "accuracy" is the rank correlation between final overall ratings and true levels (1.00 = identical order).

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| SIM-01 | Normal season | Honest raters with everyday leniency | Accuracy ≥ 0.97; true top 3 found ≥ 2.9 of 3; mean error ≤ 0.3; skill gaps kept (slope ≥ 0.9) | Sim | P0 |
| SIM-02 | One rating per day | The SIM-01 seasons, one score per player per day | Accuracy no more than 0.01 lower and mean error no more than 0.02 higher than SIM-01 | Sim | P2 |
| SIM-03 | Generous rater | One rater scores everyone 8–10 | Largest move ≤ 0.2; accuracy within 0.01 of the honest twin | Sim | P1 |
| SIM-04 | Harsh rater | One rater scores everyone 3–5 | Largest move ≤ 0.2; accuracy within 0.01 of the honest twin | Sim | P1 |
| SIM-05 | Fence-sitter | One rater only gives 6, 7 or 8 | Largest move ≤ 0.2; accuracy within 0.01 of the honest twin | Sim | P1 |
| SIM-06 | Two friends | Two players give each other +2 every game | Their gain ≤ 0.2; they climb ≤ 0.5 places | Sim | P1 |
| SIM-07 | Clique of three | Three give each other 10 (tier 4 in Season 0) and everyone else 2 points (one tier) low | They climb ≤ 1.5 places; gain ≤ 0.2; accuracy ≥ 0.92 | Sim | P0 |
| SIM-08 | Grudge | One rater gives one star 3 points low every game | The star loses ≤ 0.2 and ≤ 0.5 places | Sim | P1 |
| SIM-09 | Own-side favouritism | Everyone gives teammates +1 and opponents −0.5 | Largest move ≤ 0.3; accuracy within 0.01 of the honest twin | Sim | P1 |
| SIM-10 | Lazy raters | Three in ten rating sets are all 7s | Largest move ≤ 0.3; accuracy within 0.01 of the honest twin | Sim | P1 |
| SIM-11 | Low turnout | Only half the players rate | Accuracy ≥ 0.97 | Sim | P1 |
| SIM-12 | Improver | A 5.5 player improves to 8.0 by day 4 | Rating rises every day; within 0.8 of 8.0 after day 10 | Sim | P1 |
| SIM-13 | Injury | A 9.0 star drops to 6.5 from day 4 | Within 0.9 of 6.5 after day 10 | Sim | P1 |
| SIM-14 | One bad day | A 9.0 star plays 2.5 below his level for one day | Drops ≤ 0.8 that day; back within 0.15 of his earlier rating by day 10 | Sim | P1 |
| SIM-15 | Newcomer | An 8.5 player joins on day 4 with no Season 0 | No rating before her first rated game; no prior in any skill; within 0.3 of 8.5 after day 6 | Sim | P0 |
| SIM-16 | Season 0 mistake | Season 0 tiers a 7.0 bowler about 2 points low | Within 0.6 of 7.0 after day 10 | Sim | P1 |
| SIM-17 | Part-timer | An 8.5 player plays 3 of 10 days | Mean error within ±0.2 | Sim | P1 |
| SIM-18 | Specialist | A 9.5 bowler who bats at 6.5 | Bowling minus batting ≥ 2.4 | Sim | P1 |
| SIM-20 | Small match days | The normal season, but only 6–8 turn up each day (about 80% of match scores reach 4 raters, against 91%) | As SIM-01: accuracy ≥ 0.97, top 3 found ≥ 2.9, mean error ≤ 0.3, slope ≥ 0.9 (first run: 0.987, 2.98, 0.23, 0.97) | Sim | P1 |
| SIM-19 | Match report | Build the report for one season per situation | Every situation has 10 days, every day has its games and all 12 players' ratings; the page is saved to `sim-report/` and uploaded by `sim.yml` | Sim | P1 |

## LB — Leaderboard and profile

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| LB-01 | Sorting | Fixture after reveal; each tab | Order matches the fixture's expected ranking in every tab | DB + E2E | P0 |
| LB-02 | Player cards, no jargon | Rankings after the reveal | Rows are mini player cards with rank, avatar, name and score in the tier colour; your row highlighted; no "Provisional" label; "How ratings work" opens the sheet | E2E | P1 |
| LB-03 | Movement | Two snapshots with a rank change | Arrow and amount on the Overall tab only | DB + E2E | P1 |
| LB-04 | Profile trend | Player with 5 rated matches | Chart plots 5 points; skill toggle switches series | E2E | P2 |
| LB-05 | Empty states | No matches played after reveal | Profile history shows an empty state, not an error | E2E | P2 |

## ANON — Anonymity (run on every build)

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| ANON-01 | Raw tables unreadable | As `authenticated`, select from `match_ratings`, `season0_ratings`, `matchup_votes` | Zero rows / permission denied | DB | P0 |
| ANON-02 | Identity tables unreadable | Same for `players` (pin_hash), `player_sessions`, `pin_attempts`, `rating_progress`, `app_config` | Zero rows / permission denied | DB | P0 |
| ANON-03 | RLS everywhere | Query `pg_class` for every `public` table | `relrowsecurity = true` for all | DB | P0 |
| ANON-04 | No leaky views | List views in `public` | None reference raw rating or vote tables | DB | P0 |
| ANON-05 | Internal functions locked | As `authenticated`, call `tick()` and `recompute_ratings()` | Permission denied | DB | P0 |
| ANON-06 | Small-n hiding | Match where only 3 people rated Neha | No match score is stored for it, so it never reaches her rating; `get_profile(Neha)` shows "—" for that match | DB | P0 |
| ANON-07 | No rater identities in outputs | Inspect the return type of every `public` RPC | No column contains another player's rater id or individual score | DB | P0 |
| ANON-08 | Network check | Open Rate, Profile and Rankings with devtools open | No response contains another player's individual ratings | Manual | P0 |
| ANON-09 | Admin outputs carry no ratings | Inspect the return types of every `admin_*` RPC and `get_my_access`; as `authenticated`, select from `join_requests` and `pin_reset_requests` | No rating, vote, score, PIN or code hash field; both tables return no rows | DB | P0 |

## PWA — Install and notifications

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| PWA-01 | Installable | Lighthouse on production | PWA installable check passes | Manual | P1 |
| PWA-02 | Update prompt | Deploy a change with the app open | "Update available · Reload" toast; reload shows the new version | Manual | P1 |
| PWA-03 | iOS install sheet | Open in iPhone Safari (not installed) | One-time Add to Home Screen sheet | Manual | P1 |
| PWA-04 | Teams-out push | A player makes teams for a match with an installed participant | That participant gets "Teams are out" and the tap opens the Match screen | Manual | P1 |
| PWA-06 | Dead subscription | Push endpoint returns 410 | Subscription row deleted | Unit | P2 |
| PWA-07 | Deep link | Tap a "Rate your match" push | Opens the Rate screen for that match | Manual | P2 |

## UX — Accessibility and responsiveness

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| UX-01 | Automated a11y | axe-core on every route | Zero moderate or worse violations | E2E | P1 |
| UX-02 | Keyboard only | Complete Rate and make, move and start teams on the Match screen with the keyboard | Possible, with visible focus rings | Manual | P2 |
| UX-03 | Widths | 320px and 430px on every route | No horizontal scroll; all tap targets ≥ 44px | E2E | P1 |
| UX-04 | Offline | Cut the network on Home and Rate | Error states with retry; unsaved rating shows "Not saved · retry" | E2E | P1 |
| UX-05 | Sunlight check | Rankings and the Match teams board outdoors at the ground | Readable at arm's length | Manual | P2 |
| UX-06 | First-join alerts prompt | Join a match for the first time on a device; join another | One sheet "Turn on match alerts?" with Turn on / Not now after the first; never again; Match alerts lives under Me | Unit | P1 |
| UX-07 | Three-tab bar | Open each route | Bottom bar shows Home, Rankings, Me; no Teams tab; `/matches/:id/teams` and `/matches/:id/captains` land on the Match screen; each tab has an icon over its label, and the Me tab opens Me (v3: no avatar on Home) | Unit + E2E | P1 |
| UX-08 | No jargon | Search `src/` and open Rankings, Profile, Rate | No "Provisional", "Rated by", "Calibrated" or "Recent matches count more"; the How ratings work sheet carries the plain explanation | Unit | P2 |
| UX-09 | What's next priority | Home with a pending rating, a `teams_set` match, an upcoming match and Season 0 open, removing one at a time | Hero card shows, in order: rate, "Teams are out ›", the next match with I'm in, Season 0, "Propose a match" | Unit | P1 |
| UX-10 | Reduced motion | `prefers-reduced-motion: reduce` | Stage slides and pops don't animate | Manual | P2 |
| UX-11 | How it works, once | First sign-in on a fresh device | A full-screen intro over Home: steps with dots, Back/Next, Skip and Escape; the last button opens Season 0 when teammates are left to rate, else Let’s go; it never shows again on that device; axe-clean on every step | Unit + E2E | P0 |
| UX-12 | Intro after the reveal | Season 0 closed | No "Rate everyone once" step: Play, then Rate after you play, ending on Let’s go | Unit | P1 |
| UX-13 | The Ground on every route | Open every route at 320, 375 and 430px | Bench-green page, grass courts with text on board labels, Bebas titles, white primary buttons; no horizontal scroll, 44px tap targets, axe clean | E2E | P1 |
| UX-14 | No layout shift while loading | Open Home, Propose and Me signed in; also switch fonts to their fallbacks and back | Cumulative Layout Shift under 0.02; the self-hosted fonts' size-matched fallbacks move nothing (decision 2026-11-17, Jerry) | E2E | P1 |

## SCORE — Live score (Phase 6d)

A live match of 8 (4 a side), scored as in `docs/superpowers/specs/2026-11-10-live-score-design.md`.

| ID | Case | Setup / steps | Expected | Type | P |
|----|------|---------------|----------|------|---|
| SCORE-01 | Start scoring | A participant calls `start_innings` with 2 overs, two openers from the batting side and a bowler from the other | Innings 1 exists; the caller is scorer; `get_score` shows 0/0, striker and bowler | DB | P0 |
| SCORE-02 | Who can start and read | A non-participant starts; a match that isn't live; an opener from the wrong side; anyone signed in reads | NOT_A_PARTICIPANT; INVALID_TRANSITION; BAD_BALL; the read works for any signed-in player and NOT_SIGNED_IN without a player | DB | P0 |
| SCORE-03 | Runs and strike | Record 1, 4, 3, 0 | Total 8 after 4 legal balls; batter runs and balls credited; strike swaps after the 1 and the 3 | DB | P0 |
| SCORE-04 | Over end | Six legal balls | Bowler cleared and strike swapped; the next ball raises BOWLER_NEEDED; the same bowler raises SAME_BOWLER; a new bowler works | DB | P0 |
| SCORE-05 | Wide | A wide with 1 run | +2 for the team, no legal ball, no ball faced, the batters cross, the bowler concedes 2 | DB | P0 |
| SCORE-06 | No ball, no free hit | A no ball with 4 off the bat, then a 1 | +5, the batter gets 4 and a ball faced, not legal; the next ball is not a free hit (app_config free_hit = false, Jerry 2026-11-19) | DB | P0 |
| SCORE-07 | Wickets | Bowled, caught (catcher), stumped, run out of the non-striker with 1 run completed | Wicket count, bowler credited except the run out, the new batter replaces the out batter, how-out stored; caught on a no ball raises BAD_BALL | DB | P0 |
| SCORE-08 | All out | A 4-a-side innings loses its 3rd wicket | The innings ends with no next batter needed; a further ball raises INNINGS_OVER | DB | P0 |
| SCORE-09 | Overs done and innings 2 | Innings 1 ends on overs; start innings 2 | Innings 2 must be the other side with the same overs; the target is innings 1 + 1 | DB | P0 |
| SCORE-10 | Chase and result | Innings 2 passes the target; separately a tie and a defended total | The innings ends at once; result "won by N wickets", "Tie", "won by N runs" | DB | P0 |
| SCORE-11 | Undo | Undo after a wicket, after an over end, after the innings-ending ball, and with no balls | Each restores the exact state before; with no balls the innings setup goes | DB | P0 |
| SCORE-12 | One scorer | Another participant records; then takes over and records | NOT_SCORER; after take over they record and the old scorer gets NOT_SCORER | DB | P0 |
| SCORE-13 | Undo start clears the score | Score two balls, then `undo_start` within 5 minutes | No innings or balls left for the match | DB | P1 |
| SCORE-14 | Anonymity unchanged | `get_score` output | Contains no rating, vote or rater field; the ANON-* suite passes | DB | P0 |
| SCORE-15 | Score helpers | `lib/score.ts`: over labels, ball labels, need text, result text | "3.4", "Wd+1", "Nb4", "W", "Need 22 from 14 balls", "Team Aman won by 12 runs" | Unit | P1 |
| SCORE-16 | Scoring pad | Score screen as scorer with a fake api | The runs buttons call record_ball; Wide and No ball open their sheet; Wicket lists only allowed kinds (run out only on a no ball, or on a free hit if the switch is ever turned back on); Undo calls undo_ball | Unit | P0 |
| SCORE-17 | Over end and innings break | Fake score with no bowler; then innings 1 ended | "Who bowls next?" with last over's bowler disabled; the innings break shows the target and the second innings setup | Unit | P1 |
| SCORE-18 | Live view | Score screen as a non-scorer | Read-only totals, target, this over, scorecard; Take over scoring for participants only | Unit | P1 |
| SCORE-20 | Match history shows the score | A scored match is closed | Each player's history row shows Won / Lost / Tied and "runs/wickets v runs/wickets" from their team's side; an unscored match shows "No score kept"; no per-match ratings in the list | DB + Unit | P1 |
| SCORE-21 | Scorecard extras | A live or finished score | The scorecard shows yet to bat, who's out (name and runs, not fall-of-wicket scores), run rate or target and required rate, SR and economy; match over shows top performers; all worked out on the phone from `get_score` | Unit | P1 |
| SCORE-19 | Score a match end to end | Two phones: one starts scoring a 1-over game and scores both innings; the other watches | The watcher sees the score update and the result; the Match screen shows the final score after Match over | E2E | P0 |

## STRESS — Stress test (Phase 6e)

Run by `stress.yml` against the CI stack, except STRESS-12 (live, read-only, by hand). "At once" = all calls released together from separate database sessions.

| ID | Case | Setup / steps | Expected | Type | P |
|----|------|---------------|----------|------|---|
| STRESS-01 | Everyone joins at once | 20 players tap I'm in on the same proposed match at the same instant, 3 of them twice | 20 participants, no duplicates, no errors | Stress | P0 |
| STRESS-02 | Make teams together | 5 participants tap Make teams at once | One consistent split: everyone on A or B, captains on opposite sides, sides within one, `teams_set` | Stress | P0 |
| STRESS-03 | Start and end together | 4 tap Start at once; later 4 tap End match at once, and one taps Undo start at the same moment | One start wins, the rest get INVALID_TRANSITION; captain counts rise once; final status is consistent | Stress | P0 |
| STRESS-04 | Moves crossing | 3 people move players at once, 30 moves in all | Every participant on exactly one side; captains never moved; balance still computes | Stress | P1 |
| STRESS-05 | Double-tapped ball | The scorer sends 2 balls at the same instant, 20 times; plus a take-over racing a ball | Ball numbers unique and gap-free; totals equal the sum of balls; strike and over state match a replay; one scorer at a time | Stress | P0 |
| STRESS-06 | Everyone rates at once | 16 players submit all their ratings for the same match at once | Every rating stored once; queues complete; nothing pending that shouldn't be | Stress | P0 |
| STRESS-07 | Join while teams are made | Joins, leaves and Make teams interleaved at once | No player lost or on two sides; the roster matches the participants | Stress | P1 |
| STRESS-08 | 25 phones on a match day | 25 signed-in sessions for 2 minutes: Home, Match, Rankings, Profile, join/leave, through the API | No unexpected errors; p95 per RPC under 300 ms | Stress | P0 |
| STRESS-09 | Live score watched by 24 | A scorer records a ball every second while 24 phones poll `get_score` every 3 s | Every watcher sees a consistent score; `get_score` p95 under 300 ms | Stress | P0 |
| STRESS-10 | A season of history | 30 players, 60 closed matches with ratings | `tick()` and `recompute_ratings()` under 5 s; leaderboard and profile p95 under 300 ms | Stress | P0 |
| STRESS-11 | A full 20-over match | Both innings scored ball by ball with extras and wickets | Totals, wickets and result match an independent tally; `get_score` with 240+ balls under 300 ms | Stress | P0 |
| STRESS-12 | Live read-only check | `pnpm stress:live`: 25 virtual phones load the app and the public config for 2 minutes; Lighthouse on throttled 4G | No errors; first load under 2.5 s | Stress | P0 |

## PLAY — Play first (Phase 6g)

Ratings off unless a case says otherwise. The RATE-*, S0-*, LB-*, BAL-09 and ANON-* cases above describe behaviour **with ratings on** and keep running that way in CI (a step after the reset sets `ratings_enabled = 'true'`).

| ID | Case | Setup / steps | Expected | Type | P |
|----|------|---------------|----------|------|---|
| OFF-01 | Config says off | `get_public_config()` | `ratings_enabled` false | DB | P0 |
| OFF-02 | Nobody pending | A player who hasn't rated yesterday's match | `get_pending_rating` is null; turning ratings on makes it non-null | DB | P0 |
| OFF-03 | Rating refused | `submit_match_ratings`, `submit_season0` | RATINGS_OFF | DB | P0 |
| OFF-04 | Tick without ratings | An over match 49h old; the reveal time passed | The match closes; no reveal, no recompute, no rating pushes | DB | P0 |
| OFF-05 | No gate | rating_gate = 'hard' and a pending player joins | Joins | DB | P1 |
| OFF-06 | Stale rankings off | A pending player with ratings off | Not pending anywhere (`is_pending` false) | DB | P1 |
| OFF-07 | Bottom bar | Ratings off | Home · Me; /rankings, /rate and /season0 go Home | Unit | P0 |
| OFF-08 | Home without ratings | Ratings off, a pending rating in the data | No player card, no rate or Season 0 card; no match history on Home | Unit | P0 |
| OFF-09 | Match without ratings | Teams screen and the Over stage | No balance meter, no overall numbers, no Rate card | Unit | P1 |
| PICK-01 | Captains and toss | `make_teams` with two captains | teams_set; captains on A and B; everyone else unpicked; `first_pick` set; no teams_made push yet | DB | P0 |
| PICK-02 | Turns | Pick, pick, pick | The first pick goes to `first_pick`'s side, then the smaller side each time | DB | P0 |
| PICK-03 | Start waits for picks | Start with players unpicked | PICKS_LEFT | DB | P0 |
| PICK-04 | No moves while picking | Move a picked player while others are unpicked | PICKS_LEFT; allowed once all are picked | DB | P1 |
| PICK-05 | Undo pick | Undo, then pick again | The latest pick goes back to the pool | DB | P0 |
| PICK-06 | Who may pick | Pick an already picked player; a non-participant picks | INVALID_TRANSITION; NOT_A_PARTICIPANT | DB | P0 |
| PICK-07 | Late joiner | Someone joins while picking | Joins the pool, unpicked | DB | P1 |
| PICK-08 | Odd numbers and the push | 7 players picked out | 4 v 3; teams_made to everyone once, even after an undo and a re-pick | DB | P0 |
| PICK-09 | Captain leaves | A captain leaves mid-pick | New captains, picks cleared, new toss | DB | P1 |
| PICK-10 | Play again | New teams; same teams | New teams picks again; same teams has nobody to pick | DB | P1 |
| PICK-11 | Only while off | `pick_player` with ratings on | INVALID_TRANSITION | DB | P1 |
| PICK-12 | Picking screen | A fake match mid-pick | "Aman’s pick", the pool, both sides, Undo pick; tapping calls pick_player; no Start | Unit | P0 |
| PICK-13 | Picks done | A fake match fully picked | The normal board with moves and Start | Unit | P1 |
| PICK-14 | Play-first journey | Ratings off: propose, 6 join, make teams, pick everyone, start, end (plain confirm, no score), stats | Teams picked in turns; the match shows "No score kept" and no result; stats show it | E2E | P0 |
| RES-01 | No score, no result | `mark_over(m, 'B')` with no live score | No winner stored; no result for either team; "No score kept" | DB + E2E | P0 |
| RES-02 | The score decides | `mark_over(m, 'B')` on a scored match A won | No winner stored; history says A won | DB | P0 |
| RES-03 | Unscored, plain end | `mark_over(m)` | No result; "No score kept" | DB | P1 |
| RES-04 | Older app sends a winner | `mark_over(m, 'C')` | Match ends; nothing stored | DB | P2 |
| STAT-01 | Batting | A 1-over-a-side scored match | Runs, balls, 4s, 6s, outs, highest, average and strike rate match a hand count | DB | P0 |
| STAT-02 | Bowling | Same | Legal balls, runs (extras included), wickets (not run outs), economy, best | DB | P0 |
| STAT-03 | Fielding | Same | Catches, run outs, stumpings | DB | P1 |
| STAT-04 | Results | Scored and unscored matches | played / won / lost / tied | DB | P0 |
| STAT-05 | Who can read | Unclaimed session; unknown player | NOT_SIGNED_IN; null | DB | P0 |
| STAT-06 | No ratings in stats | `get_player_stats` keys | No rating, rater, vote or overall field | DB | P0 |
| STAT-07 | Stats page | Fake stats | Header, Batting, Bowling, Fielding, history with results | Unit | P0 |
| STAT-08 | End match is a plain confirm | An unscored live match, then over | End match only confirms (no Team / Tie / Skip) and sends no winner; the over match shows "No score kept" and no result | Unit | P0 |

## DAY — Match day, simplified (Phase 6i)

| ID | Case | Setup / steps | Expected | Type | P |
|----|------|---------------|----------|------|---|
| SWAP-01 | Swap two players | All picked; a participant swaps one from each side | They change sides; the sides keep their sizes | DB | P0 |
| SWAP-02 | Who and what can be swapped | A captain; two on the same side; a non-participant | INVALID_TRANSITION; INVALID_TRANSITION; NOT_A_PARTICIPANT | DB | P0 |
| SWAP-03 | When | While picking; after the start | PICKS_LEFT; INVALID_TRANSITION | DB | P1 |
| DAY-01 | One switch, one button | A proposed match with 5 in | I'm in / Can't make it as one switch; six balls, 5 lit; "Need 1 more"; "Make teams" disabled; Cancel match only in ⋯ | Unit | P0 |
| DAY-02 | Captains step | 6 in, Make teams | Step 1 of 3 (a tip) shows the suggested pair; Change captains greys out others at 2; Toss for first pick calls make_teams with the pair | Unit | P0 |
| DAY-03 | Toss step | Teams made, nobody picked yet | The coin says who picks first; Start picking opens picking | Unit | P1 |
| DAY-04 | Teams are set | All picked | Two columns; Swap Players then one on each side calls swap_players; Start match asks in a sheet | Unit | P0 |
| DAY-05 | Ball message | Score a ball | "2 runs to Aman" shows with no Undo button; Undo is the top-right icon | Unit | P1 |
| DAY-06 | Result | A scored match over | The result line, both totals, each team's top scorer and top bowler | Unit | P0 |
| DAY-07 | Home match card | A proposed match with you and 4 others in | One card that opens the match; "You’re in" as a word; six balls, 5 lit; "1 more to play"; no answer buttons on Home | Unit | P1 |
| DAY-08 | First-visit tips | Matches played 0–1, then 2+ | The 7 tips show while played < 2 ("Make teams once 6 are in", "Anyone who’s in can make teams.", "Step 1 of 3" / "Step 2 of 3", "Suggested from who’s captained least lately.", "on strike", the No ball rule, "Undoing also clears the score.") and hide from the 2nd match; "on strike" stays for screen readers | Unit | P1 |
| DAY-09 | Smoke-test fixes (2026-11-20) | Score a ball; open Home and a match at 320 px | The ball message reads only its words; Home keeps "3:55 PM" on one line; a match past its start that never started says "Not started"; team columns show no "(you)"; the live view names the batting side once | Unit | P1 |

## PROF — Photo, name, player or spectator (Phase 6j)

| ID | Case | Setup / steps | Expected | Type | P |
|----|------|---------------|----------|------|---|
| PROF-01 | Your name | `set_display_name`: padded name; another player's or a waiting request's name in other case; blank; 41 characters; your own name in other case; 40 characters | Trimmed, inner spaces collapsed; NAME_TAKEN; NAME_INVALID; works | DB | P0 |
| PROF-02 | Kind at sign-up | `request_join` as a spectator, the admin approves; the old two-argument call; a kind that isn't player or spectator | The request and the admin's list show spectator and the player is one; the old call asks as a player; BAD_KIND | DB | P0 |
| PROF-03 | Becoming a spectator | In a proposed, a teams_set and a live match, `set_my_kind('spectator')` | Returns `{"left": 2}`; the two upcoming matches are left as Can't make it would; the live one is untouched | DB | P0 |
| PROF-04 | Spectators watch only | A spectator joins, proposes; switches back to player and joins | SPECTATOR; SPECTATOR; `{"left": 0}` and the join works | DB | P0 |
| PROF-05 | Photo versions | `bump_avatar` twice, `remove_avatar`, `bump_avatar`; look for `admin_remove_avatar`; Admin screen for someone with a photo | 1, 2 (also in `list_players`), null, 1; the function doesn't exist; no Remove photo button (admins can't change anyone's photo, Jerry 2026-12-02) | DB, Unit | P0 |
| PROF-06 | What the app shell knows | `get_my_access` for a player in over, closed, left, cancelled and proposed matches; for a spectator | `played` counts only over and closed matches not left; `kind` is player or spectator | DB | P0 |
| PROF-07 | Photo storage | Catalogue: `storage.buckets`, `pg_policies` on `storage.objects` | `avatars` is public (skipped where the stack runs with storage off); read, insert, update and delete policies for signed-in sessions only, each matching only the caller's `<player_id>.webp`. The upload itself is checked by hand | DB | P0 |
| PROF-08 | No rating data | `list_players`, `get_my_access`, `admin_list_players` | Names, kind, photo version, played; no rating, rater, vote or overall field | DB | P0 |
| PROF-09 | Your profile: name and role | Me → the player card → Your profile; rename, then a taken name; switch to spectator (confirm in the sheet), then back | Saves and shows everywhere; the NAME_TAKEN line; `set_my_kind` called, "Spectator" tag on Me and the stats page, gone again as a player | Unit | P0 |
| PROF-10 | Your profile: photo | Pick a photo, drag and zoom, save; Remove photo | A square 256 px WebP is uploaded and the disc shows it; removing falls back to the initial | Unit | P0 |
| PROF-11 | Sign-up choice | Sign up and pick Spectator | "How will you take part?" with Player / Spectator; `request_join` sends the kind | Unit | P0 |
| PROF-12 | Spectator Match screen | A spectator opens a proposed match | No I'm in, no make teams, pick or score; the match and live score still show | Unit | P0 |
| PROF-13 | Alerts after approval | First Home after approval | "Turn on alerts?" opens once, after the How it works intro; Not now never asks again on that device | Unit | P0 |
| PROF-14 | Screen stays awake while scoring | Start scoring, hide and show the app, finish | Wake lock taken, taken again on return, released at the end; nothing breaks where the browser has none | Unit | P1 |
| PROF-15 | Spectator to player | Sign up as a spectator → admin approves → alerts sheet → switch to player → join a match | Each step works; the join counts them in | E2E | P0 |

## ROOM — Match room (Phase 6k)
| ID | Case | Steps | Expected | Type | Priority |
|---|---|---|---|---|---|
| ROOM-01 | Make teams sets the runner | A participant calls make_teams on a proposed match | runner_id = caller; a made_teams event names them | DB | P0 |
| ROOM-02 | Only the runner drives teams | Another participant calls make_teams again, pick_player, undo_pick, swap_players | NOT_RUNNER each time; nothing changes | DB | P0 |
| ROOM-03 | Hand over and take over running | The runner hands over to a participant; then a third participant takes over; a spectator and a non-participant try | runner_id follows; runner_changed events; SPECTATOR; NOT_A_PARTICIPANT | DB | P0 |
| ROOM-04 | The runner names the scorer | start_innings by the runner with a spectator as scorer; by a non-runner | innings.scorer_id = the spectator; NOT_RUNNER | DB | P0 |
| ROOM-05 | Scoring handover | The scorer hands to a participant; a spectator calls take_over_scoring; a participant does | scorer follows; SPECTATOR; the participant becomes scorer; events written | DB | P0 |
| ROOM-06 | Who ends the match | mark_over by a participant who is neither; by the scorer; by the runner (fresh match) | NOT_RUNNER; over; over | DB | P0 |
| ROOM-07 | Late joiner, ratings off | Join while picking; join after every pick (3 v 2, then 3 v 3) | Waits unpicked; goes to the smaller side, then to Team A when level | DB | P0 |
| ROOM-08 | Play again keeps the day together | play_again twice | previous_match_id chains; get_match_day lists 3 games oldest first with results | DB | P1 |
| ROOM-09 | Events carry no ratings | Run a full match with ratings on | No event payload has a rating, score or rater; get_match_events refuses an unsigned session (AUTH-06) | DB | P0 |
| ROOM-10 | Events in order | Several actions | get_match_events(after) returns only newer ones, oldest first | DB | P1 |
| ROOM-11 | Tabs don't move | A runner action on another phone | Your selected tab stays; the changed tab gets a dot; opening it clears the dot | Unit | P0 |
| ROOM-12 | Status line | Each state: proposed <6, ≥6, captains, picking, set, setup, live, end of over, innings break, over | The line names who's doing what; gold for your own | Unit | P0 |
| ROOM-13 | Runner-only controls | As runner and as a player at captains, picking, set | Only the runner sees Change captains, tiles as buttons, Undo, Swap, Set up | Unit | P0 |
| ROOM-14 | Setup with a scorer | Runner sets up with an opener as scorer | The warning shows; Start scoring still works; the pad opens on the scorer's phone only | Unit | P0 |
| ROOM-15 | Scorer is next in to bat | Wicket with next batter = scorer | The notice with Hand scoring to… / Keep scoring | Unit | P0 |
| ROOM-16 | ⋯ shows the right handovers | Runner, scorer, player, spectator, before and during live | Only the allowed items | Unit | P0 |
| ROOM-17 | What happened | Open the sheet | Events newest first, in words ("Arpit swapped Isha and Karan") | Unit | P1 |
| ROOM-18 | Make teams explains itself | 5 in; 6 in but you're out | Disabled with "Need 1 more" / "Say you're in to make teams" | Unit | P1 |
| ROOM-19 | Two phones, one match | e2e, runner + player | As Task 50's acceptance | E2E | P0 |

## ROLE — Playing role (Phase 6k)
| ID | Case | Steps | Expected | Type | Priority |
|---|---|---|---|---|---|
| ROLE-01 | Role at sign-up | request_join as a player with a role; without; as a spectator with one | Stored and carried on approval; ROLE_NEEDED; spectator stored with no role | DB | P0 |
| ROLE-02 | Change your role | set_my_role with each value; a bad value; as a spectator | Saved; BAD_ROLE; SPECTATOR | DB | P0 |
| ROLE-03 | Role is public, ratings aren't | list_players | Returns playing_role; still no rating fields (ANON) | DB | P0 |
| ROLE-04 | AUTH-06 | Unsigned session calls set_my_role | NOT_SIGNED_IN | DB | P0 |
| ROLE-05 | Sign-up step | Choose Player | "What do you play?" with 5 choices; Continue disabled until one is chosen; Spectator skips it | Unit | P0 |
| ROLE-06 | Your profile | Change Plays as | Saved; the tag on the card updates | Unit | P1 |
| ROLE-07 | Codes on tiles | Picking with roles set | BAT, BWL, AR, BAT-AR, BWL-AR beside names; nothing when unset | Unit | P1 |
| ROLE-08 | Ask players without a role | Open the app as a player with no role; pick Bowler; reopen. Then a second player picks "I'll just watch" and confirms; a third taps Later and reopens the same day and the next day | The sheet shows after the intro and before the alerts popup; saved and never asked again; the second becomes a spectator and leaves upcoming matches; Later hides it until the next day | Unit | P0 |
| ROLE-09 | Never in the way | A spectator; a player with a role; the scorer on the Score tab | No sheet | Unit | P1 |

## GUEST — Guest players (Phase 6k)
| ID | Case | Steps | Expected | Type | Priority |
|---|---|---|---|---|---|
| GUEST-01 | Add a guest | add_guest "Rohit" while proposed by a participant | A guest player joined to the match; guest_added event | DB | P0 |
| GUEST-02 | Reuse by name | add_guest "ROHIT" to a later match | The same guest, not a new one | DB | P0 |
| GUEST-03 | Who can add | A non-participant; a participant after teams are made; the runner after | NOT_A_PARTICIPANT; NOT_RUNNER; works | DB | P0 |
| GUEST-04 | Name rules | Blank, 21 letters, a player's name | NAME_INVALID; NAME_INVALID; allowed (shown as "(guest)") | DB | P1 |
| GUEST-05 | Guests never sign in | sign_in with a guest's name | BAD_PIN (as an unknown name) | DB | P0 |
| GUEST-06 | Guests stay out of ratings | Ratings on, a guest played | Not in any rating queue, captain suggestions' first pair, leaderboard or stats | DB | P0 |
| GUEST-07 | Remove a guest | remove_guest while proposed; when live | Gone from the match; INVALID_TRANSITION | DB | P1 |
| GUEST-08 | Add guest sheet | Tap "+ Add guest" | Name field and recent guests as chips; adding shows "Rohit (guest)" in Players | Unit | P0 |
| GUEST-09 | Guests in teams and score | Picking and scoring with a guest | Pickable, can bat and bowl, on the scorecard; no profile link | Unit | P0 |
| GUEST-10 | Admin guests | Admin → Guests | Rename and Remove | Unit | P1 |
| GUEST-11 | Guest end to end | e2e | As Task 52's acceptance | E2E | P0 |

## E2E — Full journeys

| ID | Case | Steps | Expected | Type | P |
|---|---|---|---|---|---|
| E2E-01 | Full match | 12 fixture players: propose (proposer in) → 7 more join → make teams → move one player → start (confirm) → undo → start → a non-captain marks over → Play again (same sides) → start → over → all rate both games (one unseen skip) → a player with an unfinished queue joins the next match via "Join now, rate later", is not a suggested captain, and sees stale rankings → close via `tick()` | Leaderboard reflects the new ratings; the pending player sees them only after finishing | E2E | P0 |
| E2E-02 | Season 0 | All players rate 3 skills → reveal time passes → `tick()` | Leaderboard appears with Provisional labels where expected | E2E | P0 |
| E2E-03 | Field rehearsal | 10+ colleagues run one real match on their own phones | No blockers; note confusing moments for a fix list | Manual | P0 |
