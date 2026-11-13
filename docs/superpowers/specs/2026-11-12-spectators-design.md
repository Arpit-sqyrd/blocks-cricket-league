# Spectators: design

Status: draft for Jerry's approval (2026-11-12), updated after a builder review. Fantasy teams are described only so that nothing here blocks them; they are a later project.

## Why

The league is a group of colleagues who play box cricket. Others in the office follow it without playing. They want to see what's happening (matches, live scores, rankings) without being part of the teams or the ratings.

Later, spectators get their own game: fantasy teams scored from the live score.

## Goals

- There are two kinds of member: **players**, as today, and **spectators**.
- Spectators can follow everything public:
  - upcoming matches and their rosters
  - teams once they are made
  - the live score and scorecards
  - results
  - rankings
  - player profiles
- Spectators sign up **instantly**, with no admin approval.
- Anyone can ask to switch from spectator to player, or from player to spectator. **An admin approves the switch.**
- Spectators get push alerts for these events:
  - a new match is proposed
  - teams are out
  - a match has started
  - the result

## Non-goals (now)

- **Fantasy teams.** They come later; see the last section.
- **Spectator ratings.** Spectators never rate anyone and are never rated (Jerry, 2026-11-12). The old "spectator ratings at half weight" v2 idea in PLAN.md is dropped.
- **Spectators in the cricket.** They never appear in rosters, teams, the balancer, Season 0, rankings or the rating gate.

## Anti-goals

- **No new path to individual ratings.** A spectator sees exactly the aggregates a player sees and nothing more. The ANON-* tests must cover spectator sessions too.
- **Spectators can't affect play.** A spectator can't join, propose, make teams, start, score, end or rate a match. The database enforces this on every action that changes a match, and hiding a button in the app is not enough.
- **Open sign-up shouldn't turn into a mess.** Anyone with the link can become a spectator without approval. Admins can remove a spectator, using the existing Remove action, and the Admin screen lists spectators separately.

## Decisions

These are Jerry's decisions from 2026-11-12:

- Spectators can see the live score and scorecards, upcoming matches and teams, rankings and player profiles.
- Spectators don't rate.
- Spectators sign up without approval.
- Either switch needs an admin's approval.
- Spectators get alerts when a match is proposed, when teams are out, when a match starts and when the result is in.
- Fantasy, later, is for spectators only and scores live-score stats.
- **Ship before launch** (Task 26), so the new tables are tested on test data and the launch reset clears them.
- **Spectators are one step behind** on rankings, so a player can't make a spectator account to peek at the latest rankings without rating (see Rankings for spectators).

## Design

### Data

- `players.role`: `'player' | 'spectator'`, default `'player'`.
  - Spectators are rows in `players`, so signing in by name and PIN, PIN resets, sessions and push subscriptions work unchanged.
  - Names stay unique across both roles.
- `role_requests`: one pending request per member.
  - Columns: `id`, `player_id`, `to_role`, `status` (`pending` / `approved` / `rejected` / `cancelled`), `created_at`, `decided_by`, `decided_at`, `seen`.
  - No client access.
- A new error code, `NOT_A_PLAYER`.

### Who can do what (enforced in Postgres)

- A new helper, `private.require_player()`, refuses spectators with `NOT_A_PLAYER`. It's called by every action that changes a match or a rating:
  - `propose_match`, `join_match`, `leave_match`, `cancel_match`
  - `make_teams`, `move_player`, `start_match`, `undo_start`, `mark_over`, `play_again`
  - `start_innings`, `record_ball`, `set_bowler`, `undo_ball`, `take_over_scoring`
  - `submit_match_ratings`, `submit_season0`
  - `get_pending_rating`, `get_rating_queue`, `get_season0_queue`
- These lists include players only:
  - Season 0 queues, both who rates and who is rated
  - `recompute_ratings`, the leaderboard and its snapshots
  - captain suggestions and the balancer
  - `list_players`, which the screens use for names and pickers
- Spectators can call these read actions:
  - `get_score`
  - the match and roster reads
  - `get_team_balance`, `get_leaderboard`, `get_profile`
  - `get_public_config`, `get_my_access`
- `get_my_access` also returns `role`, and any pending role request.

### Sign-up

- **The welcome screen** keeps "I'm new here – Sign up" and "I've played before – Sign in". Spectators also use Sign in.
- **Sign up** asks one extra question before the name: **"I'll play"** or **"I'll just watch"**.
  - **I'll play:** as today. Name, PIN twice, then wait for approval.
  - **I'll just watch:** name, PIN twice, and you're in straight away.
    - This uses a new RPC, `join_as_spectator(name, pin)`. It creates the spectator, signs this browser in as them, and gives the same `NAME_INVALID` / `NAME_TAKEN` answers.
    - It is limited to one spectator per anonymous session, and anonymous sign-ins are already rate-limited.
- **Admins** see new spectators in the Admin screen's Spectators list, where they can remove anyone.

### Switching role

- On **Me**, a spectator sees "Want to play? Ask to join as a player", and a player sees "Just watch instead". Either one creates a `role_requests` row.
- Admins approve or reject the request on the Admin screen, in a third list next to Waiting to join and PIN resets. Admins get the same push they get for join requests.
- **Builder's calls on switching:**
  - **A player in a match that isn't over can't switch yet.** Approval is refused with `PLAYER_IN_MATCH`, the same rule as removing a player. The admin approves once the match is over.
  - **Admins stay players.** An admin can't ask to become a spectator; they'd first need to stop being an admin (`LAST_ADMIN` still applies). Nobody approves their own request.
  - **A player who becomes a spectator keeps their past.** Their old match ratings, both given and received, still count for everyone else's scores, so nobody else's numbers change. They only leave the rankings list and future queues. If they switch back, they reappear with their history.
  - **Ratings already owed can still be finished.** A switched member can still rate the matches they played in during those matches' rating windows, because the database checks "were you in this match", not the role.
- **On approval:**
  - **Spectator to player:** they now appear in Season 0 if it's open, in pickers, and in rosters when they join.
  - **Player to spectator:** they leave any match that isn't over, which is the same rule as removing a player. Their history and ratings stay, but they drop out of the rankings from the next recompute.
- The member sees the outcome once, like a decided join request.

### Screens for a spectator

- **Bottom bar:** Home · Rankings · Me. That's the same as players.
- **Home:**
  - The "What's next" card shows a match that's on now, or the next match. It has no rate, join or propose prompts.
  - The match list is the same, minus "You're in".
  - There's no player card, so the greeting and a "Watching" tag sit at the top.
- **Match:** a read-only view.
  - It shows who's in, the teams with the balance meter, the live score card and the result.
  - It has no I'm in, Make teams, Start, End, Undo, Rate or Play again.
- **Live score:** the live view and scorecard, without "Take over scoring".
- **Rankings and Profile:** the same screens as players, but **one step behind** (Jerry, 2026-11-12).
  - Spectators are served the **previous** rankings snapshot, not the newest. If only one exists, as right after the reveal, they see that one.
  - Profiles follow the same snapshot rule.
  - There's no "stale" banner for spectators. A small line says "Updated after each match day's ratings".
  - Why: a player who hasn't rated sees older rankings until they do. A spectator account would otherwise be a way to peek.
- **Season 0 and Rate:** not reachable. Their routes send a spectator to Home.
- **Me:**
  - It shows the name with a "Spectator" tag and match alerts.
  - It has the "Want to play?" request and Sign out.
  - Admin appears too if the spectator is an admin. In practice admins are players.
- **The 3-step intro** has its own version for spectators:
  1. "Follow matches": upcoming games and teams.
  2. "Watch live": the ball-by-ball score.
  3. "Rankings": who's on top. A fourth line says "Fantasy teams are coming".

### Push

- **New kinds** (builder's call: spectators only, one each per match):
  - `match_live`: when the match starts. Starting to score doesn't send a second one.
  - `match_result`: when it's marked over, with the score if it was scored.
  - These go to spectators who turned alerts on. Players already know, because they're there.
- **Existing kinds:**
  - `match_proposed` and `teams_made` also go to spectators.
  - Player-only pushes (rate reminders, join and reset requests) never go to spectators.

### Tests (new cases SPEC-*)

- **DB:**
  - a spectator is refused by every action that changes a match or a rating (`NOT_A_PLAYER`)
  - spectators never appear in queues, rosters, the balancer, the leaderboard or recompute
  - `join_as_spectator` lets someone in straight away, and refuses names that are invalid or taken
  - role requests work both ways, with approval and rejection, including the player-to-spectator roster rule
  - spectators get the right push kinds
  - **ANON-\* runs as a spectator session too**
- **Vitest:** sign-up's play-or-watch choice, the spectator Home, Match and Score screens, Me's switch request, and the Admin lists.
- **E2E:** a spectator signs up, watches a scored match live, sees the result and the rankings, and asks to play. The admin approves, and the new player can join.

### Tasks (proposed)

- **41. Spectators in the database:** role, guards, `join_as_spectator`, role requests, push kinds, tests.
- **42. Spectators in the app:** sign-up choice, read-only screens, Me, Admin, intro, tests.

They come before Task 26 (launch), as Phase 6g. Task 26's reset also clears `role_requests` and keeps spectators who joined, as it keeps players who signed up.

## Fantasy teams (later, for shape only)

- **Spectators only.**
- **Points come from the live score:** runs, fours, sixes, wickets, catches and run outs. Only scored matches count.
- **Likely shape:** after teams are out and before the match starts, a spectator picks a few players from that match, with a captain who scores double. Points are tallied from `balls` when the match ends, and there's a fantasy leaderboard for spectators.
- **What this design keeps open for it:** spectators are members with a role, `balls` keeps every ball with its batter, bowler, fielder and how the batter was out, and the match lifecycle has a clear "teams out" point and a clear "started" point.

## Left to the builder

- Exact copy, in the copy-plan voice.
- Where the "Watching" tag sits.
- The name of the switch request on Me.
- Wording of the new push messages.
