# Simpler match flow, cleanup and visual refresh — design

Status: proposed (2026-11-03). Once Jerry approves, it becomes edits to `docs/PLAN.md` (Phase 6b: new tasks, game rules, data model and API lines, screens) and `docs/TEST_CASES.md`. `PLAN.md` stays the source of truth.

## Why

Jerry's words: the app "looks basic", "the flow does not feel natural", and there are "unwanted options which are not needed now". The idea behind the app is "to reduce the friction between playing and managing cricket". Box cricket happens with everyone standing at the ground together, so the app should record what the group decides there, in as few taps as possible. It shouldn't run a remote negotiation with rules and waiting.

A throwaway prototype of the new flow (shown in chat on 2026-11-03) was judged "good and intuitive".

## Goals

1. **A match flow with no waiting rules.**
   - Join any time.
   - From 6 players, anyone in the match makes teams: suggested captains, balanced sides, a free swap of players.
   - Start with a confirmation, undo within 5 minutes, then Match over.
   - Rating stays as it is.
2. **Cleanup.** Remove the options that aren't needed (list below), so a first-time player meets one obvious action at a time.
3. **A visual refresh that looks like a sports app.** Player cards, a split-board team view, avatars, bolder numbers and small moments of motion, keeping the navy-and-gold identity.

## Non-goals

- New features beyond what's listed: chat, scores, stats beyond ratings.
- Any change to the ranking maths or the rating flow's rules.
- Native apps or a new stack.

## Anti-goals (failures even if it works)

- Any screen exposing individual ratings, votes or who rated whom. Player cards and the balance meter show only aggregates that are already public (leaderboard and team averages). The ANON-* tests stay green.
- A match starting by accident with no way back (hence confirm + 5-minute undo).
- Players stuck waiting on someone else's tap: no vote windows, no "waiting for the other captain".
- More taps than today for the common path.

## Decided by Jerry

**Captains and teams**
- The app suggests captains. The group either picks a suggestion or chooses their own pair. Nominations and the hint lines go.
- No 10-player gate. A minimum of 6 players is needed to start.
- The option to start is available to the players signed up for that match. Anyone among them can start it.
- After the prototype, Jerry accepted the flow where anyone in the match makes teams, can move players between sides, then starts with a confirmation and a 5-minute undo; and anyone in the match can mark it over. Captain trades and the "both captains press Start" rule go.

**Cleanup**
- **Switch player is removed completely**, test mode included.
- The rating jargon goes ("Calibrated average…", "Recent matches count more…", "Provisional", "Rated by N"), replaced by one plain "How ratings work" sheet.
- Proposing a match counts the proposer in. The propose form pre-fills the venue from the most recent match.
- One Match screen with stages replaces the request page, the Captains screen and the Teams tab. The bottom bar becomes Home, Rankings, Me.
- Match alerts are offered once, right after a player's first join, and the setting lives under Me (out of the avatar menu).
- Home leads with one "What's next" card, then the player's card, then upcoming matches.
- Season 0 shows one teammate at a time, with all three skills on one card and a progress bar.

**Visual direction**
- Rankings and Profile become player cards (EA FC style: big overall number, BAT / BOWL / FIELD).
- Teams become a split board with a live balance meter.
- Inspiration: EA FC player cards, FotMob lineups, Dream11 team builder, Duolingo's one-thing-per-screen flow, Apple Sports and Sleeper for Home, Playo and CricHeroes for match cards, and Strava for trends.

## How it works

### Match lifecycle (replaces "High-level flow" in PLAN.md)

Teams live on the server from the moment they're made (my call), so every phone at the ground shows the same sides while the group adjusts them.

```
proposed ──make_teams (≥ 6 in)──▶ teams_set ──start_match──▶ live ──mark_over──▶ over ──tick──▶ closed
   ▲                                  │  ▲                      │
   └──────── (cancel: proposer) ──────┘  └────undo_start (≤ 5 min after started_at)
```

- `matchup_vote` is no longer entered. The enum value stays so history still reads (never reuse it).
- **`proposed`:**
  - `join_match` and `leave_match` as today.
  - `propose_match` also joins the proposer.
  - The form's venue defaults to the latest match's venue (`get_last_venue()`, or read on the client from the latest match row it already loads; builder's choice).
- **`make_teams(match_id, captain_a uuid default null, captain_b uuid default null)`:**
  - Any participant may call it, once there are at least `min_players` (now **6**) participants.
  - With no captains given, it uses the top suggestion.
  - It runs the existing balancer around the two captains and moves to `teams_set`.
  - It can be called again in `teams_set` to change captains, which re-balances and resets manual moves.
- **`suggest_captains(match_id) → [{ captain_a, captain_b }] (≤ 3)`:**
  - Reuses today's matchup suggestion logic: close ratings, hasn't captained recently.
  - No votes, no nominations.
- **`move_player(match_id, player_id)`:**
  - Any participant, in `teams_set`, may move a non-captain to the other side.
  - Returns the new balance.
  - Sides may become uneven in count; the meter shows it.
- **`start_match(match_id)`:**
  - Any participant, in `teams_set`, with ≥ `min_players` participants. Moves to `live` and sets `started_at`.
  - This replaces `press_start`, `a_start_at` and `b_start_at`.
- **`undo_start(match_id)`:** any participant, while `live` and within 5 minutes of `started_at`. Back to `teams_set`.
- **`mark_over(match_id)`:** any participant (today it's captains only).
- **Late joiners:**
  - In `teams_set`, they're added to the weaker side, as backfill does today.
  - In `live`, joining is still refused, as today.
- **`play_again`:** kept, callable by any participant of an over match within 2 h, as today but not captains-only. "Same sides" or "new sides".
- **Captain count** (`players.captain_count`) still increments for the two captains when a match goes live, so suggestions keep rotating.

### Timing, cancelling and edge cases (my calls, from the builder check)

**Timing**
- **Proposed matches** are no longer cancelled at `starts_at`. `tick()` cancels a match still `proposed` 2 hours after `starts_at`, since people arrive late and make teams at the ground.
- **A `teams_set` match nobody starts** is cancelled by `tick()` 3 hours after `starts_at`, so it can't sit on Home forever or hold up rating pushes and player removal.
- **`make_teams` and `start_match`** work only on the match's own match day (`league_tz`). This stops a Saturday game being started on Tuesday by mistake.
- **Impromptu games:** the propose form gets a "Now" choice. `propose_match` accepts a start time up to 30 minutes in the past (`START_IN_PAST` beyond that), so a game decided at the ground is one tap.

**Cancelling and dropping below 6**
- `cancel_match` (proposer only) works in `proposed` and `teams_set`.
- If leaves take a `teams_set` match below 6, it stays `teams_set` with its teams kept. Start then shows "N more to start" until it's back to 6.
- The diagram's arrow back to `proposed` means only that a cancelled-and-reproposed match starts over. There is no automatic step back.

**Pending ratings**
- The captain suggestions still leave out players who owe ratings from their last match day, as today and as PLAN's success criteria require.
- "Pick any two" may choose anyone in the match: the group has decided face to face.
- Under the soft gate, a pending player who joined anyway can make teams, move players, start, undo and mark over. They're at the ground, and blocking them would add friction.

**Play again and captain counts**
- **Play again "same sides"** creates the next match straight in `teams_set` with the same sides and captains.
- **"New sides"** creates it in `teams_set` using the top captain suggestion (the group can change it as usual).
- **`captain_count`** increments when a match first goes live. It doesn't increment for a same-sides Play again game. `undo_start` reverses it.

**Production data**
- Production had no matches on 2026-11-03 (checked). The migration still moves any `matchup_vote` match back to `proposed` and clears `a_start_at`/`b_start_at`, so it is safe whatever exists by deploy time. No rows are deleted.

### Removed from the database API

These RPCs, their client calls and their tests go:
- `nominate_matchup`, `vote_matchup`, `get_matchup_state`;
- `preview_trade`, `propose_trade`, `respond_trade`, `withdraw_trade`;
- `press_start`.

The `tick()` branch that closes captain votes goes. The "N more needed" (`more_needed`) and "Captain vote is open" (`vote_open`) push events go. The `trade_proposed` push goes.

The tables `matchup_options`, `matchup_votes` and `trades` stay, unused, for history. The builder may instead drop them in a migration, if no test or report still reads them.

### New or changed pushes

- `match_proposed` (unchanged).
- **`teams_made`** ("Teams are out for Sat 7:00 AM", to every participant), sent the first time a match enters `teams_set`.
- `rate_now` and `rating_closing` (unchanged).
- `join_request` and `pin_reset_request` (unchanged).

### Screens

- **Bottom bar:** Home, Rankings, Me.
- **Home:**
  - Greeting, plus the admin's "N waiting" card when relevant.
  - One **What's next** hero card. Priority:
    1. a rating pending from your last match day;
    2. a match you're in that's `teams_set` or `live` ("Teams are out ›" / "Match on ›");
    3. the next match (with faces, "8 in", and an **I'm in** button);
    4. Season 0 before the reveal;
    5. "Propose a match".
  - Your **player card**: overall, rank, BAT / BOWL / FIELD.
  - Upcoming matches as compact cards.
- **Match screen** (`/matches/:id`). One screen whose body follows the status:
  - **Who's in:** avatars and names, I'm in / Can't make it, and **Make teams** from 6 (with "N more to make teams" below that).
  - **Teams** (`teams_set`):
    - the captains with the suggestion chips and "Pick any two";
    - a split board, A and B, each player with their overall;
    - tap a player to move them;
    - the balance meter;
    - **Start match**, which confirms with "Start with 8 players? Teams can't change after this."
  - **Live:** the sides, **Match over**, and **Undo start** for the first 5 minutes.
  - **Over:** the "Rate your teammates" card and Play again.
- **Propose:**
  - date, time, and the venue pre-filled from the latest match;
  - "Propose and join".
- **Rate:** unchanged flow and rules, restyled. One teammate per screen, a progress bar, a small "All rated" moment at the end.
- **Season 0:** one teammate per card, all three skills on it (tier picker plus "Not sure"), a progress bar, Next. Saves per tap as today.
- **Rankings:**
  - Overall / Bat / Bowl / Field tabs.
  - Rows styled as mini player cards (rank, avatar, name, score, movement).
  - Your own row highlighted.
  - The jargon is gone; a "How ratings work" link opens a short plain sheet.
- **Profile:**
  - The player card at the top (big overall; BAT / BOWL / FIELD; tier colour by overall).
  - The trend chart (Strava-like).
  - Match history without "Rated by N".
- **Me:**
  - Your profile.
  - A Settings section with Match alerts, Sign out, and Admin (admins only).
  - The avatar sheet goes; the avatar on Home opens Me.
- **First join:** a one-time sheet, "Get a nudge when teams are out?", with Turn on / Not now.
- **Removed:**
  - the Switch player sheet and its test-mode behaviour;
  - the Captains route;
  - the Teams route and tab;
  - the trade UI;
  - the jargon lines.

### Visual system (my calls within the navy-and-gold tokens)

- Keep `tokens.css` colours and fonts. Add:
  - an elevated card style (a subtle border plus a lighter panel);
  - an avatar component (initials, deterministic tint per player);
  - a player-card component in large and mini sizes;
  - the tier colour (bronze, silver, gold) from the overall rating.
- Numbers in Montserrat 800 at large sizes. One gold primary button per screen.
- Motion: a short slide between Match stages and a pop on "All rated" and "Match on". All of it is off under `prefers-reduced-motion`.
- The accessibility floor in PLAN.md is unchanged: 44px targets, contrast ≥ 4.5:1, focus rings, axe clean.

### Plan changes this implies

- **Constraints / High-level flow:** the new lifecycle above. `min_players` becomes 6 and means "needed to make teams and start".
- **API surface:** remove and add the RPCs as above.
- **Error codes:**
  - `NOT_ENOUGH_PLAYERS` keeps its meaning at 6.
  - `NOT_A_PARTICIPANT` now covers make, move, start, undo and over.
  - Add `UNDO_EXPIRED`.
  - Drop `NOT_CAPTAIN`, `OWN_PAIR`, `MATCHUP_FULL`, `MATCHUP_EXISTS`, `BAD_TRADE` and `TRADE_PENDING`, but only if nothing raises them any more.
- **Gotchas:**
  - Drop "Race at quorum" (no quorum).
  - Keep the `FOR UPDATE` locking on `make_teams` and `start_match`.
  - "Captain leaves after teams are set" becomes: re-run `make_teams` with the next suggestion.
  - Drop "Test mode on the only server" (Switch player is gone).
- **Test cases:**
  - CAP-*, TRD-*, TM-01 and TM-02 are retired.
  - MR-*, LIFE-* and the E2E journey are rewritten for the new flow.
  - New cases for make teams, move, start, undo window, any-participant over, the venue default, auto-join on propose, Season 0 card flow and the first-join alerts prompt.
  - Task 24's full-match e2e is rewritten to the new journey.
- **Order:** Phase 6b runs next, before Task 23, so the phone test covers the new flow. Suggested split:
  - 30: database rules;
  - 31: Match screen and Propose;
  - 32: Home, Rankings, Profile, Me and the visual system;
  - 33: Season 0 card flow and the remaining cleanup (Switch player, jargon, alerts prompt, nav).
  - The deploy at the end of Phase 6b follows the usual phase-end rule.

## Left to the builder

- Exact copy, spacing, icons, and the shape of the player card within the tokens.
- Dropping or keeping the unused matchup and trade tables.
- Component and file structure, migration split, test file layout.
