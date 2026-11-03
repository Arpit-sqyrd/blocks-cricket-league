# Office Cricket League — Test cases

Companion to `PLAN.md`. Every automated case becomes one test whose name starts with its ID (e.g. `RATE-07 joining with a pending rating fails`).

**Type:** DB = pgTAP (`supabase test db`) · Unit = Vitest · Sim = Vitest simulation (`pnpm test:sim`, run by `sim.yml` only when the rating logic changes) · E2E = Playwright · Manual = a person on a real device.
**Priority:** P0 = blocks launch · P1 = must pass before real players use it · P2 = polish.

**Shared fixtures** (from `supabase/fixtures.sql`): 12 players (Aman, Priya, Isha, Sachin, Neha, Karan, Rohan, Meera, Vikram, Arjun, Dev, Kabir), PIN `0000`, `test_mode = 'true'`, `min_players = 10`. "League mean" in the RANK cases is 6.5 unless stated. Time-based cases set timestamps in the past and call `tick()` rather than waiting. DB and E2E cases run in GitHub Actions (`ci.yml`), not on the dev PC.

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
| AUTH-01 | First open creates a session | Open the app with no stored session | Anonymous session exists; Sign in screen lists all active players | E2E | P0 |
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
| AUTH-24 | Admin screen | Admin opens the account sheet → Admin | Sees the pending request and the players list; a non-admin has no Admin entry and `/admin` redirects home | E2E | P0 |
| AUTH-25 | Forgot PIN end to end | Forgot PIN on Kabir → code shown; admin approves; the same browser sets 5555 | Signed in as Kabir; 0000 no longer works | E2E | P1 |

## TM — Test mode and reset

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| TM-01 | Switcher visibility | Toggle `test_mode` true / false and reload | Switch player sheet appears only when true | E2E | P0 |
| TM-02 | Switching players | Open the sheet, pick Rohan | App now acts as Rohan (Home greets Rohan) | E2E | P1 |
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
| S0-08 | Step flow | Answer all 11 on Batting | Next enabled only after the 11th answer; reload keeps answers | E2E | P1 |

## MR — Match requests and joining

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| MR-01 | Propose | Propose for tomorrow 7 AM, venue "Ground 2" | Match `proposed`; proposer not auto-joined | DB | P0 |
| MR-02 | Past time rejected | Propose for yesterday | Rejected | DB | P1 |
| MR-03 | Join and leave | Join, then leave | Participant row added, then `left_at` set | DB | P0 |
| MR-04 | Double join | Join the same match twice | One participant row | DB | P1 |
| MR-05 | Quorum transition | 9 joined; 10th joins; call join again for a 10th player in a retry | Exactly one transition to `matchup_vote`; exactly one set of suggested options | DB | P0 |
| MR-06 | Joining stays open | Join at `matchup_vote` and at `teams_set` | Both allowed; at `teams_set` the joiner is backfilled (see BAL-05) | DB | P0 |
| MR-07 | Closed after live | Join after both captains pressed start | `MATCH_NOT_JOINABLE` | DB | P0 |
| MR-08 | Drop below 10 after scheduling | 10 joined, 1 leaves | Status unchanged; `press_start` refuses with `NOT_ENOUGH_PLAYERS`; Home shows "1 more needed" | DB + E2E | P1 |
| MR-09 | Cancel | Proposer cancels in `proposed`; another player tries to cancel | Proposer succeeds; other player rejected | DB | P1 |
| MR-10 | Counter copy | View with 8 joined, then 9, then 10 | "2 more to lock it in" → "1 more…" → "Match scheduled · captain vote open" | E2E | P2 |

## CAP — Captain matchups

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| CAP-01 | Suggestions on quorum | 10th player joins | 3 suggested options; no player appears in two | DB | P0 |
| CAP-02 | Freshness | Fixture where Aman vs Priya captained 2 matches ago | Aman vs Priya not suggested if a comparable fresh pair exists | DB | P1 |
| CAP-03 | Rating closeness | Fixture with Karan 7.1 and Kabir 5.6 | Karan vs Kabir never suggested while closer pairs exist | DB | P1 |
| CAP-04 | Nominate | Participant nominates Rohan vs Neha | Option added with `source = 'nominated'` | DB | P1 |
| CAP-05 | Nomination limits | Nominate a 7th option; nominate a non-participant; nominate an existing pair reversed | All rejected | DB | P1 |
| CAP-06 | Vote and change vote | Vote option A, then option B | One vote row, pointing at B | DB | P0 |
| CAP-07b | Pending player can't vote | Player with a pending rating calls `vote_matchup` | `RATING_PENDING`; UI shows "Rate your last match to vote" | DB + E2E | P0 |
| CAP-07c | Pending player not a captain candidate | Pending player is the closest-rated participant; quorum reached; then try nominating them | Never in a suggested pair; nomination rejected | DB | P1 |
| CAP-07 | Own-pair vote blocked | Sachin votes for "Sachin vs Isha" | Rejected; UI shows the option disabled with "You're in this pair" | DB + E2E | P1 |
| CAP-08 | Counts hidden until voting | `get_matchup_state` before and after voting | `counts` null before, populated after; never shows who voted for what | DB | P0 |
| CAP-09 | Close at 60% of eligible voters | 11 participants, 1 pending (10 eligible); cast 5 votes, then a 6th | Still open after 5; closes on the 6th | DB | P0 |
| CAP-09b | No eligible voters | Every participant pending | Vote stays open until the time rule; top suggestion wins | DB | P2 |
| CAP-10 | Close by time | Votes below 60%; set `starts_at` 59 min ahead; `tick()` | Vote closes | DB | P0 |
| CAP-11 | Tie-break | Two options tied on votes | Lower combined `captain_count` wins; if also tied, the hash rule decides and repeats identically on rerun | DB | P1 |
| CAP-12 | No votes | Time close with zero votes | Top suggested option wins | DB | P1 |
| CAP-13 | Effects of closing | Any close | Captains set; both `captain_count` +1; teams split; status `teams_set` | DB | P0 |
| CAP-14 | Captain drops out | Captain A leaves at `teams_set` with a pending trade | Best remaining option without them wins; teams re-split; trade `void`; new captains notified | DB | P1 |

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
| BAL-08 | Evenness formula | Unit test the display helper | gap 0.38 → 94%; gap 0 → 100%; gap 7 → 0% (never negative) | Unit | P1 |

## TRD — Captain trades

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| TRD-01 | Propose | Captain A offers Rohan (A) for Karan (B) | Trade `pending` | DB | P0 |
| TRD-02 | Non-captain | Rohan proposes a trade | `NOT_CAPTAIN` | DB | P0 |
| TRD-03 | Captains untradable | Offer Priya (captain B) | Rejected | DB | P0 |
| TRD-04 | Wrong sides | Captain A offers a Team B player as `give` | Rejected | DB | P1 |
| TRD-05 | One pending at a time | Second proposal while one is pending | Rejected | DB | P1 |
| TRD-06 | Accept | Captain B accepts | Players swap teams; `get_team_balance` reflects it | DB | P0 |
| TRD-07 | Reject / withdraw | B rejects one trade; A withdraws another | Teams unchanged; statuses `rejected` / `withdrawn` | DB | P1 |
| TRD-08 | Wrong responder | Captain A tries to accept their own offer | Rejected | DB | P1 |
| TRD-09 | Preview has no side effects | `preview_trade` | Returns before and after evenness; teams and trades unchanged | DB | P1 |
| TRD-10 | Void on start | Pending trade when the match goes `live` | Trade `void` | DB | P1 |
| TRD-11 | Trade UI | Pick a bad trade on the Teams screen | Captains disabled; after-value shown in the negative colour; "Send to [captain]" sends | E2E | P2 |

## LIFE — Start, over, and the tick job

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| LIFE-01 | One captain presses | Captain A presses start | Still `teams_set`; UI shows "Waiting for [B]" | DB + E2E | P0 |
| LIFE-02 | Both press | Captain B also presses | `live`; roster locked | DB | P0 |
| LIFE-03 | 15-minute fallback | A pressed 16 min ago, B never; `tick()` | `live` | DB | P1 |
| LIFE-04 | Fallback not early | A pressed 14 min ago; `tick()` | Still `teams_set` | DB | P1 |
| LIFE-05 | Captain ends match | Either captain calls `mark_over` | `over`; rating opens; no push yet (RATE-23) | DB | P0 |
| LIFE-06 | 3-hour auto over | `started_at` 3h 1m ago; `tick()` | `over` | DB | P0 |
| LIFE-07 | Not before 3 hours | `started_at` 2h 59m ago; `tick()` | Still `live` | DB | P0 |
| LIFE-08 | Close at 48 hours | `over_at` 48h 1m ago; `tick()` | `closed`; `recompute_ratings()` ran; new leaderboard snapshot | DB | P0 |
| LIFE-09 | Unfilled request expires | `proposed` with 7 players, `starts_at` passed; `tick()` | `cancelled` | DB | P1 |
| LIFE-10 | Tick is idempotent | Call `tick()` twice in a row in each scenario above | Second call changes nothing | DB | P0 |
| LIFE-11 | Invalid transition | `mark_over` on a `teams_set` match | `INVALID_TRANSITION` | DB | P1 |
| LIFE-12 | Non-captain controls | Non-captain calls `press_start` / `mark_over` | `NOT_CAPTAIN` | DB | P0 |
| LIFE-13 | Play again, same sides | Captain calls `play_again(m, false)` after `over` | New match `teams_set`, same match day and venue, same captains and teams; `captain_count` unchanged | DB | P0 |
| LIFE-14 | Play again, new sides | Captain calls `play_again(m, true)` | New match `matchup_vote` with 3 suggestions and `vote_closes_at` = now + 5 min; `tick()` 6 min later closes it and splits teams | DB | P0 |
| LIFE-15 | Play again limits | Non-captain calls it; captain calls it 2h 1m after `over_at`; captain calls it on a `live` match | `NOT_CAPTAIN`; `INVALID_TRANSITION`; `INVALID_TRANSITION` | DB | P1 |
| LIFE-16 | Leaving and arriving between games | After play again, two players tap Can't make it and one new player joins | Leavers removed without a rebalance; joiner backfilled; `press_start` refused with `NOT_ENOUGH_PLAYERS` below 10 | DB | P1 |
| LIFE-17 | Match day uses league time | Games at 05:00 and 07:00 IST on the same date (the first is the previous UTC day) | Same match day | DB | P1 |
| LIFE-18 | Play again UI | Captain opens Teams after Match over | Same sides / New sides shown; others see "Game over · rate after your last game today"; the new match shows "Game 2 today" | E2E | P1 |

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
| RATE-16 | Soft gate UI | Pending player taps I'm in | Rate screen opens with "Join now, rate later" at the bottom; finishing returns to the request and joins automatically; tapping the link joins immediately | E2E | P0 |
| RATE-16b | Hard gate UI | Same with `rating_gate = 'hard'` | "Join now, rate later" is not shown | E2E | P1 |
| RATE-17 | Rate screen UI | Open the Rate screen | No score preselected; Next disabled until all three skills are scored or skipped | E2E | P1 |
| RATE-18 | Late banner | Open Rate after 48h | Banner explains late ratings still count and unlock the latest rankings | E2E | P2 |
| RATE-19 | Stale rankings while pending | Pending player calls `get_leaderboard` and `get_profile` after a newer recompute | `stale = true`; values match the pre-pending snapshot | DB | P0 |
| RATE-20 | Unlock on last answer | Same player answers their final teammate | Next `get_leaderboard` call returns current data, `stale = false` | DB | P0 |
| RATE-21 | Stale is consistent | Pending player opens Home, Rankings and Profile | All three show the locked banner; none shows fresh numbers | E2E | P0 |
| RATE-22 | Completion counter | 8 of 11 participants finish | `get_rating_completion` returns 8 / 11 with no names; Rate header shows "8 of 11 have rated" | DB + E2E | P1 |
| RATE-23 | One push per day | 3-game day: captain marks each game over and plays again twice; `tick()` after each | No rating push while a later game that day is before `over`; each player gets one push 10 min after their last game, covering all their games; a player who left after game 1 gets theirs then | DB + Manual | P1 |
| RATE-24 | Health query | Run `rating_health.sql` on fixture matches | Per match: share finished within 48h and share of unseen skips, matching hand counts | DB | P1 |
| RATE-25 | Same-day game never gates | Game 1 `over` with answers missing; on game 2 the same day: `join_match` with `rating_gate = 'hard'`, `vote_matchup`, be suggested and nominated | All succeed; the player counts in the 60% denominator | DB | P0 |
| RATE-26 | Rate after the last game | Game 2 the same day is `live`; submit ratings for game 1 | Accepted | DB | P0 |
| RATE-27 | The whole day gates the next day | Day 1 has 3 games; player finished game 3 only; next day, `rating_gate = 'hard'` and `join_match` | `RATING_PENDING`; `get_pending_rating` returns game 1 with `games = 2` | DB | P0 |
| RATE-28 | Day queue order | Open Rate after a 3-game day | Game 1's queue first with "Game 1 of 3 · player 1 of 11"; finishing it moves to game 2 | E2E | P1 |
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
| SIM-19 | Match report | Build the report for one season per situation | Every situation has 10 days, every day has its games and all 12 players' ratings; the page is saved to `sim-report/` and uploaded by `sim.yml` | Sim | P1 |

## LB — Leaderboard and profile

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| LB-01 | Sorting | Fixture after reveal; each tab | Order matches the fixture's expected ranking in every tab | DB + E2E | P0 |
| LB-02 | Provisional label | Player with 2 rated matches and 4 S0 raters | "Provisional" shown | E2E | P1 |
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
| PWA-04 | Quorum push | 10th player joins | Other participants get "Captain vote is open" | E2E / Manual | P1 |
| PWA-05 | Nudge throttle | Players 7, 8, 9 join within 20 minutes | One "N more needed" push in that hour | DB | P2 |
| PWA-06 | Dead subscription | Push endpoint returns 410 | Subscription row deleted | Unit | P2 |
| PWA-07 | Deep link | Tap a "Rate your match" push | Opens the Rate screen for that match | Manual | P2 |

## UX — Accessibility and responsiveness

| ID | Case | Setup / steps | Expected | Type | P |
|---|---|---|---|---|---|
| UX-01 | Automated a11y | axe-core on every route | Zero moderate or worse violations | E2E | P1 |
| UX-02 | Keyboard only | Complete Rate and Teams with keyboard | Possible, with visible focus rings | Manual | P2 |
| UX-03 | Widths | 320px and 430px on every route | No horizontal scroll; all tap targets ≥ 44px | E2E | P1 |
| UX-04 | Offline | Cut the network on Home and Rate | Error states with retry; unsaved rating shows "Not saved · retry" | E2E | P1 |
| UX-05 | Sunlight check | Leaderboard and Teams outdoors at the ground | Readable at arm's length | Manual | P2 |

## E2E — Full journeys

| ID | Case | Steps | Expected | Type | P |
|---|---|---|---|---|---|
| E2E-01 | Full match | 12 fixture players: propose → 10 join → 2 late joins → matchup vote → split → one trade → both press start → over → a captain taps Play again (same sides) → both press start → over → all rate both games (one unseen skip) → a player with an unfinished queue joins the next match via "Join now, rate later", is refused a matchup vote, and sees stale rankings → close via `tick()` | Leaderboard reflects the new ratings; the pending player sees them only after finishing | E2E | P0 |
| E2E-02 | Season 0 | All players rate 3 skills → reveal time passes → `tick()` | Leaderboard appears with Provisional labels where expected | E2E | P0 |
| E2E-03 | Field rehearsal | 10+ colleagues run one real match on their own phones | No blockers; note confusing moments for a fix list | Manual | P0 |
