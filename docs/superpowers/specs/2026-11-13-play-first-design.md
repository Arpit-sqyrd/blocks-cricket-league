# Play first: design

Status: draft for Jerry's approval (2026-11-13).

## Why

Jerry wants colleagues to start by just playing: organise a match, make teams, keep score, see results. That way nobody has to learn the rating system before they've played a game. Once people are part of the league, a fuller **Ratings, Rankings and Profile** system comes back, together with **Spectators and Fantasy**.

## What's on and what's hidden

| Part | Now |
|---|---|
| Membership: sign up, approval, sign-in, Forgot PIN, admins | **On**, unchanged |
| Organising a match: propose, I'm in / Can't make it, cancel | **On**, unchanged |
| Live match: teams, Start / Undo / End, Play again, live score | **On**. Teams are now **picked by captains in turns** |
| Records and stats: results, scorecards, player stats | **On**, with **new player stats**; results come from the live score |
| Notifications | **On**, minus the rating reminders |
| Ratings: Season 0 and post-match | **Hidden**, behind an admin switch |
| Rankings and Profile (rating card, form chart) | **Hidden**, behind the same switch |
| Spectators and Fantasy | **On hold**, to return with the new ratings work |

Nothing is deleted. Ratings, rankings and their data stay in the database, switched off by one setting, `ratings_enabled = 'false'`. When ratings come back as a fuller system, they become a planned change that turns the setting back on.

## Decisions (Jerry, 2026-11-13)

- Keep Membership, Organising, Live match, Records and Stats, and Notifications. Hide Ratings, Rankings and Profile, and Spectators and Fantasy.
- Teams: two captains pick players in turns.
  - Anyone in the match can tap the picks, so one phone at the ground is enough.
  - The app tosses for first pick, then the captains alternate: A, B, A, B.
- ~~End match asks "Who won?" when there's no live score.~~ Reversed 2026-11-16 (Jerry: "Win/Loss is decided by match result, not by someone"): results come only from the live score; a match nobody scored has no result.
- Tapping a player shows their stats. There are no ratings on that page.

## Design

### The ratings switch

- **The setting:** a new config row, `ratings_enabled`, defaults to `'false'`. `get_public_config` returns it, so the app knows what to show.
- **While it's off, the database:**
  - Turns off the rating gate. `get_pending_rating` returns nothing, so nobody is sent to Rate before joining.
  - Refuses `submit_match_ratings` and `submit_season0` with a new code, `RATINGS_OFF`.
  - Skips the Season 0 reveal and the rating reminder pushes in `tick()`.
  - Still closes matches 48 hours after they end.
  - Leaves captain suggestions and team making independent of ratings.
- **While it's off, the app:**
  - **Bottom bar:** Home · Me.
  - **Redirected to Home:** `/season0`, `/rate` and `/rankings`.
  - **Removed:** the Rate card, Season 0 prompts, the stale-rankings banner, the balance meter, the "How ratings work" sheet and the overall rating next to names.

### Teams: captains pick in turns

1. **Make teams** (from 6 players, as today) asks for two captains.
   - It suggests up to 3 pairs, taken from the players who have captained least recently. Captain counts already exist.
   - "Pick any 2" lets you choose any two.
2. **Toss:** the app tosses for first pick and shows "Aman picks first". The toss is stored on the match, so every phone sees the same result.
3. **Picking:** the screen shows both teams growing, the players still to pick, and whose turn it is, for example "Priya's pick".
   - Anyone in the match taps a player, who goes to the team whose turn it is.
   - The captains alternate: A, B, A, B. With an odd number of players, the last one goes to the team with fewer.
   - **Undo pick** takes back the last pick.
4. **Once everyone is picked:**
   - Players can still be moved between teams, as today.
   - **Start match** works only when nobody is left to pick. Otherwise it refuses with the new code `PICKS_LEFT`.
5. **Joins and leaves while picking:**
   - Someone who joins goes into the players still to pick.
   - If a captain leaves, the picks are cleared and new captains are chosen.
6. **Play again:**
   - Same teams copies them over.
   - New teams starts a fresh captains pick.

**In the database:**
- `matches.first_pick` (`'A'` or `'B'`), and `match_participants.picked_at`, which gives the order of picks.
- The balancer stays, unused while ratings are off. It will return for team suggestions later.

**New RPCs:**
- `pick_player(match, player)`: whose turn it is is worked out from the picks so far, and the database enforces it.
- `undo_pick(match)`.
- `make_teams` gains a picking mode while ratings are off.

### Results come from the score

- If the match was live-scored, the result comes from the score.
- If it wasn't, the match has no result and shows "No score kept". **End match** is a plain confirm; nobody declares a winner (Jerry, 2026-11-16).
- **In the database:** `mark_over(match, winner)` keeps its signature for older clients but ignores the winner. `matches.winner` stays, unused.

### Player stats

`/players/:id` becomes a **stats page** while ratings are off. You can reach it by tapping any player's name or face in a match, in Who's in, on the teams board or in a scorecard. Me shows your own stats in the same layout.

- **Header:** the name and matches played, plus **won / lost / tied**, counting every match with a result (only scored matches have one).
- **Batting** (scored matches only): innings, runs, highest, average, strike rate, 4s and 6s.
- **Bowling:** overs, wickets, runs, economy and best figures.
- **Fielding:** catches, run outs and stumpings.
- **Match history:** each match with its date and Team <captain>, the result, and the score if it was kept. This is the list that's live today.
- **In the database:** a new RPC, `get_player_stats(player)`, is open to any signed-in player. It is built only from public match facts: rosters, results and balls. It contains no rating data, so the ANON-* tests stay as they are.

### Screens and copy

- **Welcome line:** "Join matches, pick teams, score live and track your stats." It no longer mentions "honest rankings".
- **"How it works" intro:**
  1. **Join a match:** propose one or tap I'm in.
  2. **Pick teams:** two captains pick in turns.
  3. **Score it live:** see results and your stats.

  The intro has no Season 0 step and no rating step.
- **Home:**
  - The "What's next" card shows your match that's on now, then the next match, then Propose. It no longer shows rate or Season 0 cards.
  - **Recent results:** the last few matches with their results, each opening its scorecard or match.
- **Me:** your stats, then Settings (Match alerts), Admin (admins only) and Sign out.
- **Pushes:**
  - Unchanged: "new match" and "teams are out". The teams push now goes once the picking is done.
  - No rating reminders.
- **The group message** drops "Rate everyone" and the rankings date.

### Launch (Task 26) changes

- There's no Season 0 reveal to set. `season0_reveal_at` stays, but nothing uses it.
- The rest of the reset, test mode and sharing steps are unchanged.

## Tasks (proposed, before Task 26)

- **41. Ratings switch:** the config, guards, gate, tick and push behaviour, and hiding things in the app (bottom bar, routes, cards, meter). Tests: an "off" version of the RATE-, S0- and LB- cases, plus the new `RATINGS_OFF` cases.
- **42. Captains pick in turns:** toss, picking, undo, joins and leaves, Start rule, Play again. Tests in pgTAP and Vitest, and the matches e2e rewritten for picking.
- **43. Results and stats:** results from the live score only, `get_player_stats`, the stats page, Me, and Recent results on Home. pgTAP checks the stats against a hand count on a scored match.
- **44. Copy and onboarding:** welcome line, intro steps, group message, and docs (PLAN.md and TEST_CASES.md).

## Kept for later

The fuller **Ratings, Rankings and Profile** system, and **Spectators and Fantasy**. The spectators design is at `docs/superpowers/specs/2026-11-12-spectators-design.md`.

## Left to the builder

- Exact copy, in the copy-plan voice.
- Pick animations.
- How many recent results Home shows.
- Stat rounding.
