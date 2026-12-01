# Draft for Jerry's approval: Phase 6k, Match room (Tasks 49–52)

Status: **proposed, not approved.** Nothing here is in `docs/PLAN.md` or `docs/TEST_CASES.md` yet. On approval, each block below is pasted into the section it names, and Task 48's tips list is updated as noted.

Design reference: `design-reference/task-49/match-room.html` (the clickable prototype, version 6, reviewed with Jerry 2026-11-24 to 2026-12-01).

Decisions this draft assumes. Each is marked **(confirm)** where Jerry hasn't said yes yet:

| # | Decision | Draft assumes |
|---|---|---|
| D1 | Who makes teams, picks, swaps and sets up | **The runner only.** Whoever taps Make teams becomes the runner. Anyone in the match can take over running with a confirm. **(confirm)** |
| D2 | Who scores | **A separate role.** The runner picks the scorer at setup: anyone in the match or anyone watching. The scorer hands over, or a player in the match takes over with a confirm. |
| D3 | Can spectators score | **Yes, when chosen or handed scoring.** They can't take it over themselves. **(confirm)** |
| D4 | Live updates | **Polling every 5 s** while the room is open, in every state, plus a refetch when the app comes back to the front. Supabase Realtime is not used: it would be new infrastructure, and polling at 5 s is enough for a box cricket ground. |
| D5 | Role names | Batsman, Bowler, All-rounder, Batting all-rounder, Bowling all-rounder, as Jerry wrote them. Short codes: BAT, BWL, AR, BAT-AR, BWL-AR. **(confirm "Batsman" over "Batter")** |
| D6 | Role at sign-up and for existing players | **Required for players** at sign-up (one tap). Spectators skip it. **Existing players without a role** (Jerry, 2026-12-01): opening the app shows a "What do you play?" sheet with the five roles and "I'll just watch", which switches them to spectator. "Later" hides it until the next day the app is opened. |
| D7 | Who adds guests | **Anyone in the match** before teams are made; **the runner** after. **(confirm)** |
| D8 | Groups or other leagues | **Not in scope.** One office league, as today. |

---

## 1. Into `## Scope` → `### In scope (v1)`: replace items 4–7

4. **Make teams (the runner).** A player in the match taps Make teams and confirms. They become the match's **runner**: captains, toss, picking, swaps and setup happen on their phone, and everyone else watches the room fill in. The runner can hand over, and anyone in the match can take over running with a confirm (Phase 6k). **[M]**
5. **Teams, swaps and late joiners.** With ratings on, the balancer splits around the captains. With ratings off, captains pick in turns, and the runner taps each name the captain calls. Late joiners wait to be picked while picking is on, and go on the smaller side once teams are set. The runner swaps players until the match starts. **[M]**
6. **Set up, score, hand over.** The runner sets up the first ball: overs, who bats first, openers, opening bowler, and **who scores** (anyone in the match or watching). The scorer scores ball by ball. If the scorer is next in to bat, the app prompts them to hand scoring over. **[M]**
7. **Match over + play again.** The scorer or the runner ends the match. The result comes only from the live score. Play again (same or new teams) stays in the same room as Match 2, 3… **[M]**

## 2. Into `## Data model`

- **`matches`**: add `runner_id → players null` (set by the first `make_teams`; changed by `hand_over_running` / `take_over_running`), and `previous_match_id → matches null` (set by `play_again`, so the room can list the day's earlier games).
- **`match_events`** (Phase 6k): `id`, `match_id → matches` (cascade), `actor_id → players null`, `kind text` (`made_teams`, `captains`, `toss`, `picked`, `unpicked`, `swapped`, `joined`, `left`, `guest_added`, `guest_removed`, `set_up`, `started`, `innings_break`, `ended`, `play_again`, `runner_changed`, `scorer_changed`), `payload jsonb` (names and figures only: never ratings), `created_at`. Written only by the RPCs that make the change. RLS: no client access; read through `get_match_events`.
- **`players`**: add `playing_role text null check in ('batsman','bowler','all_rounder','batting_all_rounder','bowling_all_rounder')`. Players only; null for spectators and guests. `kind` gains `'guest'`. Guests have no session and no PIN, and never sign in. `added_by → players null` for guests. The unique display-name index becomes two partial indexes: non-guests among themselves, and guests among themselves. A guest named "Rohit" can exist beside a player Rohit; the app shows guests as "Rohit (guest)".
- **`join_requests`**: add `playing_role` (as on players), copied over on approval.

## 3. Into `## API surface`: new and changed RPCs

```
make_teams(match_id, captain_a, captain_b) → void              # CHANGED: the first call sets runner_id = caller; later calls (new captains, new teams) need the runner (NOT_RUNNER)
pick_player / undo_pick / swap_players / move_player            # CHANGED: runner only (NOT_RUNNER)
hand_over_running(match_id, to_player) → void                   # runner only; to_player must be in the match; status proposed..over
take_over_running(match_id) → void                              # any player in the match (not a spectator); writes runner_changed
start_innings(..., scorer uuid default null) → Score            # CHANGED: innings 1 by the runner, who names the scorer (a participant or an active spectator; default the runner); innings 2 by the scorer
hand_over_scoring(match_id, to_player) → Score                  # scorer only; to a participant or an active spectator
take_over_scoring(match_id) → Score                             # CHANGED: participants only (spectators can't take over; they can be handed scoring)
mark_over(match_id) → void                                      # CHANGED: scorer or runner only
join_match(match_id)                                            # CHANGED: with ratings off at teams_set, a joiner goes on the smaller side once every pick is made (level → Team A); while picking, they wait to be picked
play_again(match_id, new_sides) → uuid                          # CHANGED: sets previous_match_id; the runner carries over; the scorer doesn't
get_match_events(match_id, after timestamptz default null) → [{ id, kind, actor_id, payload, created_at }]   # any signed-in player; newest last
get_match_day(match_id) → [{ match_id, result_text }]           # the chain through previous_match_id, oldest first, for the room's "Match 1 · Match 2" chips
add_guest(match_id, name text) → uuid                           # anyone in the match while proposed; the runner after; reuses a guest with that name (ignoring case), else creates one; joins them; NAME_INVALID (same rules as sign-up)
remove_guest(match_id, guest_id) → void                         # same rule as add_guest; proposed or teams_set
recent_guests() → [{ id, display_name }]                        # guests from the last 30 days, newest first, for one-tap re-adding
admin_rename_guest(guest_id, name) / admin_remove_guest(guest_id)   # admins
set_my_role(role text) → void                                   # players only (SPECTATOR otherwise); BAD_ROLE
request_join(display_name, pin, kind, role default null)        # CHANGED: role required when kind = 'player' (ROLE_NEEDED), ignored for spectators
list_players()                                                  # CHANGED: adds playing_role; includes guests (kind 'guest') so names resolve, with is_guest
```

New error codes: `NOT_RUNNER`, `NOT_IN_MATCH` (handing over to someone outside the match), `BAD_ROLE`, `ROLE_NEEDED`. Their messages go in `src/lib/errors.ts`.

Guests in the rest of the system:
- They count toward `min_players`, can be captains, can be picked, can bat and bowl, and appear on scorecards.
- They're never in `suggest_captains` for the first pair, and never in rating queues: they don't rate and aren't rated.
- They're never in `get_leaderboard` or `get_player_stats`, and never get notifications.

## 4. Into `## UI / UX direction` → `#### Match`: replace with

#### Match room (`/matches/:id`, Phase 6k)
- **Header (never changes):** back, "Today · 6:30 PM", venue, ⋯. Under it, chips for the day's earlier games ("Match 1 · Team Sachin won by 1 wicket"). Then **one status line** for everyone:
  - "Enough players · anyone in can make teams"
  - "Arpit is making teams · Sachin's pick"
  - "Live · Priya is scoring"
  - "Innings break · Team Sachin need 29"
  - The runner's or scorer's own line is tinted gold.
- **Three tabs: Players · Teams · Score.**
  - They never switch on their own. A tab shows a dot when something changed there since you last looked.
  - Your own action may move you: Make teams takes the runner to Teams, Set up takes them to Score, and taking over takes you to the tab with the controls.
- **Players:**
  - the count with six balls
  - your I'm in / Can't make it, locked once the match starts
  - everyone in, with team, role code, "running" or "scoring" tags
  - "+ Add guest"
  - Watching, Can't make it, Not answered
  - **Make teams** (from 6, for someone in; disabled with the reason)
- **Teams:**
  - Before anyone makes teams: "Once 6 are in, anyone in can tap Make teams. Whoever does runs the match."
  - **The runner:**
    - Captains (suggested pair, Change captains sheet), then Toss for first pick.
    - Picking: "X's pick", columns, name tiles with role codes, "Tap the name the captain calls", Undo.
    - Teams are set: Swap Players, then **Set up match N**.
  - **Everyone else:** "Arpit is choosing captains", the toss line, the picks arriving live, read-only.
- **Score:**
  - **The runner, before the first ball:** overs, batting first, openers, opening bowler, **Who scores**. A warning if the scorer is opening the batting.
  - **The scorer:** the scoring pad as in Task 47, including the Who bowls next sheet, Undo, and the message after each ball. If the scorer becomes the next batter, a notice: "You're in to bat. Hand scoring to someone before the next ball", with Hand scoring to… / Keep scoring.
  - **Everyone else:** the broadcast live view and full scorecard. Result card and innings tabs once over.
  - **The runner after the match:** Play again (Same teams / New teams).
- **⋯ sheet:**
  - What happened (the match events, newest first)
  - Hand over running to… / Take over running (before the match goes live)
  - Hand scoring to… / Take over scoring (live)
  - End match early (scorer)
  - Leave match
  - Cancel match (proposer)
- **Confirms:**
  - **Make teams:** "You'll run this match…"
  - **Take over:** says whose controls move and that nothing done so far changes
  - **End match:** "Everyone sees the result"
- **Refresh:** every 5 s while the room is open; on coming back to the front, at once.

## 5. Into `## Tasks`: a new phase after 6j

### Phase 6k — Match room

Asked by Jerry 2026-11-23/24: "Nothing should start automatically"; "I could not see players involved in the match if someone clicked Make teams"; plus a role on the profile, picked at sign-up, and guest players. Explored with Jerry through the match room prototype (`design-reference/task-49/match-room.html`) and a comparison with CricHeroes, PlayHQ and MyCricket: one person runs the match and everyone else watches; scoring is its own role with deliberate handover.

49. **Match room: runner, scorer and events in the database.**
   - Migration `…_match_room.sql`:
     - `matches.runner_id`, `previous_match_id`
     - `match_events` and every write to it
     - the runner checks on make_teams, pick, undo_pick, swap, move and setup
     - `hand_over_running`, `take_over_running`, `hand_over_scoring`
     - `start_innings` with a scorer
     - `take_over_scoring` for participants only
     - `mark_over` for the scorer or runner
     - ratings-off late joiners on the smaller side
     - `play_again` linking
     - `get_match_events`, `get_match_day`
   - Acceptance: pgTAP `match_room.test.sql` (ROOM-01..10), AUTH-06 on each new RPC, the updated TEAM, SWAP, PICK and SCORE cases, and the ANON-* tests (no rating data in events).
50. **Match room: the screen.**
   - `/matches/:id` rebuilt as the room per "Match room": header, status line, three tabs with dots, runner and scorer controls, the setup with Who scores, the bat-next handover notice, the ⋯ sheet with handovers and What happened, and 5 s polling.
   - `/matches/:id/score` redirects into the Score tab.
   - Home's match card opens the room.
   - The tip "Anyone who's in can make teams." becomes "Whoever makes teams runs the match." (still one of the 7).
   - Acceptance:
     - Vitest ROOM-11..18
     - e2e ROOM-19: two browser contexts, a runner and a player. Make teams, pick, set up with the player as scorer, a wicket that sends the scorer in, hand over, end. The player's tab never moves on its own.
     - The updated DAY, SCORE-19, PICK-14 and full-match specs
     - axe on each tab (UX-01), and UX-03 at 320 px
51. **Playing role.**
   - Migration `…_playing_role.sql`: `players.playing_role`, `join_requests.playing_role`, `set_my_role`, `request_join` with a role, and `list_players` with the role.
   - Sign-up: choosing Player shows "What do you play?" (5 choices, required).
   - Your profile: "Plays as".
   - **Players without a role** (Jerry, 2026-12-01): when the app opens, a sheet asks "What do you play?".
     - It has the five roles, plus "I'll just watch", which calls `set_my_kind('spectator')` and confirms inside the sheet like Your profile, naming any upcoming match they'd leave.
     - It also has "Later", which hides it until the next day the app is opened (remembered on the device).
     - It never shows to spectators, or mid-scoring on the Score tab.
     - One sheet at a time: the How it works intro first, then this, then the alerts popup.
   - Shown as a tag on the player card, and as a code on picking tiles and in Players.
   - Acceptance: pgTAP ROLE-01..04; Vitest ROLE-05..09; the updated PROF-11 and PROF-15.
52. **Guest players.**
   - Migration `…_guests.sql`: guest kind, partial name indexes, `add_guest`, `remove_guest`, `recent_guests`, the admin rename and remove, and guests left out of rating queues, captain suggestions, leaderboard, stats and notifications.
   - Players tab: "+ Add guest", a name field, and recent guests as one-tap chips.
   - Guests show as "Name (guest)" everywhere, with no profile link.
   - Admin: a Guests list with Rename / Remove.
   - Acceptance: pgTAP GUEST-01..07 (including ANON on rating queues and the leaderboard); Vitest GUEST-08..10; e2e GUEST-11 (add a guest, they're picked and bat, the scorecard shows them, they're absent from stats and the leaderboard).

Order: 49 → 50 (the room fixes match day), then 51 and 52, which are independent. One deploy after 50; one after 51 and 52.

---

## 6. Into `docs/TEST_CASES.md`: new sections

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

## 7. Changes to existing cases (on approval)
- TEAM-01, SWAP-01/02, PICK-12/13/14: the caller is the runner; a second participant now gets NOT_RUNNER.
- SCORE-11 (take over): participants only; spectators get SPECTATOR.
- LIFE-03 (mark over by a non-captain): now the scorer or the runner.
- DAY-01..07: the Match screen cases move to ROOM-11..18 where the room replaces them.
- PROF-11, PROF-15: sign-up adds the role step.
