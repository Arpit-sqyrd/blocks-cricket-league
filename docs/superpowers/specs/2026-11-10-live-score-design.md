# Live score: design

Approved by Jerry, 2026-11-10 ("Looks good. Add it to the app"), from the mockup in
`design-reference/live-score-mockup.html`. The calls marked *builder's call* below weren't discussed; Jerry can change any of them.

## Why

In the league's box cricket games, the umpire is a player from the batting side. They keep the score in their head, and everyone keeps asking them for the total and how many balls are left. The app should hold that score, ball by ball, and show it live on everyone's phone.

## Goals

- The umpire scores every ball from one screen: who's batting, who's bowling, and what happened.
- Everyone else sees the live score on their own phone: totals, the target, this over and the last few balls. It updates by itself.
- A ball-by-ball record that gives a full scorecard and a result ("Team Aman won by 12 runs").

## Non-goals (for now)

- The score does not touch ratings, rankings, the balancer or profiles. Jerry may want it in ratings later, but isn't sure. Ball-by-ball storage keeps that open.
- No byes or leg byes (Jerry). No LBW (Jerry).
- No retired batters, no penalty runs, no DLS, no super over.
- No push notifications for the score.

## Anti-goals

- Scoring must never block the match flow. A game can be played, marked over and rated without anyone scoring it.
- The score must never expose a rating or a vote. Scores are public within the league: anyone signed in can read them.

## Rules

Normal cricket rules apply, except as listed here.

- **Overs per side:** set for each game by whoever starts scoring, between 1 and 20. The second innings has the same number.
- **Each ball:** 0, 1, 2, 3, 4 or 6 runs off the bat.
- **Wide:** a 1-run penalty, plus any runs the batters run. The ball is bowled again. The batter can be out stumped or run out.
- **No ball:** a 1-run penalty, plus the runs off the bat, which go to the batter. The ball is bowled again and counts as a ball the batter faced. The batter can only be out run out. *Builder's call:* the next legal ball is a **free hit**, on which the batter can only be out run out.
- **Penalty and free hit settings:** both in `app_config`, as `extra_penalty` (default `1`) and `free_hit` (default `true`). Jerry hasn't confirmed either yet.
- **Wickets:**
  - Bowled, caught, run out or stumped. The bowler is credited with all of these except a run out.
  - Caught needs the catcher. A run out names the batter who is out and, optionally, the fielder, plus the runs completed before the run out.
  - The new batter takes the out batter's place. After a catch, that means the new batter is on strike.
- **Strike:**
  - Changes when the batters run an odd number of runs: the runs off the bat, the runs run on a wide, or the runs completed before a run out.
  - Also changes at the end of each over.
- **Bowlers:** a bowler can't bowl two overs in a row. There's no limit on overs per bowler (*builder's call*: sides are small).
- **End of an innings:** when all the overs are bowled, when the side is all out (wickets = batters − 1), or, in the second innings, when the chasing side passes the target.
- **Result:** decided by comparing the two totals. It reads as "won by N runs", "won by N wickets" or "Tie". It is shown on the Match screen. Marking the match over remains a separate tap, as before.

## Who scores

- Anyone in the match can start scoring once the match is live, and whoever starts is the **scorer**.
- One scorer at a time. Anyone else in the match can tap **Take over scoring** to become the scorer. That covers the umpire changing at the innings break and a phone dying. The scorer is shown to everyone.
- *Builder's call:* the app doesn't enforce that the umpire comes from the batting side, because that's the league's custom rather than a rule.
- Only the scorer can record, undo or set the bowler. Anyone else gets `NOT_SCORER`.

## Undo

- **Undo** removes the last ball and puts the batters, strike, bowler and free hit back exactly as they were before it, even if that ball ended the innings.
- Undo can be repeated back to the start of an innings.
- Undo on an innings with no balls removes the innings setup: back to the end of the first innings, or to "Score this game".
- **Undo start** (Phase 6b, within 5 minutes) also deletes the score.

## Screens

These match the mockup.

**Match screen, Live:**
- A score card.
- Nobody scoring yet: "Score this game" (participants).
- Scoring under way: the mini score and "Need N from M". The scorer gets "Open scoring" and everyone else gets "Live score".

**Match screen, Over:** the final score of both innings and the result, if the game was scored.

**`/matches/:id/score`:**
- **Setup:** before each innings, the scorer picks the overs (first innings only), who bats first (first innings only), the two opening batters and the opening bowler.
- **Scoring pad:**
  - The score, overs and "Need N from M balls".
  - The batters, with a marker on the one on strike, and the bowler.
  - Dots for this over.
  - Buttons for 0, 1, 2, 3, 4 and 6, then Wide and No ball, then Wicket and Undo, then a "Free hit" tag when it applies.
- **Wide / No ball sheet:**
  - A wide asks for runs run, from 0 to 4.
  - A no ball asks for runs off the bat (0, 1, 2, 3, 4 or 6), and shows what that ball adds up to.
  - Both have a Run out link.
- **Wicket sheet:** how out (only the allowed kinds), who's out on a run out, the catcher or fielder, the runs completed on a run out, and the next batter. There's no next batter if that was the last wicket.
- **Over end:** a sheet asks who bowls next. Last over's bowler is greyed out.
- **Innings break:** the first innings total and the target, then the setup for the second innings.
- **Live view** (anyone who isn't scoring):
  - The target line, both totals, this over, the batters and the last balls.
  - The full scorecard: batters' runs, balls, 4s and 6s and how out, and bowlers' overs, runs and wickets.
  - "Take over scoring" for participants.
- The live view refreshes every 3 seconds while the match is live. *Builder's call:* this uses polling, not Supabase Realtime. Realtime would need a table SELECT policy, and polling is enough at this scale.

## Data model

- **`innings`:**
  - `id`, `match_id → matches` (on delete cascade), `number smallint` (1 or 2, unique per match), `batting_team char(1)` ('A' or 'B'), `overs smallint` (1–20).
  - The current state: `striker_id`, `non_striker_id`, `bowler_id` (null between overs), `free_hit bool`, `scorer_id`, `ended_at`, `created_at`.
  - RLS is on, with no policies.
- **`balls`:**
  - `id`, `innings_id → innings` (cascade), `seq int` (unique per innings).
  - The state before the ball: `batter_id` (on strike), `non_striker_id`, `bowler_id`, `free_hit`.
  - What happened:
    - `runs smallint` (0–6, off the bat, never 5), `extra text null` ('wide' or 'no_ball'), `extra_runs smallint` (the penalty plus runs run on a wide), `legal bool`.
    - `wicket text null` ('bowled', 'caught', 'run_out' or 'stumped'), `out_id`, `fielder_id`, `next_batter_id`.
    - `created_by`, `created_at`.
  - RLS is on, with no policies.
- **`app_config`:** `extra_penalty = '1'`, `free_hit = 'true'`.

## API

All of these are SECURITY DEFINER, as usual. The writes need a live match, and the caller must be in it (`NOT_A_PARTICIPANT`).

```
get_score(match_id) → Score | null      # any signed-in player; null when nobody has scored
start_innings(match_id, batting_team char(1), overs int, striker uuid, non_striker uuid, bowler uuid) → Score
record_ball(match_id, runs int, extra text default null, extra_runs int default 0,
            wicket text default null, out_id uuid default null, fielder_id uuid default null,
            next_batter uuid default null) → Score
set_bowler(match_id, bowler uuid) → Score
undo_ball(match_id) → Score | null
take_over_scoring(match_id) → Score
```

For `record_ball`:
- `runs` is the runs off the bat. On a run out off a legal ball or a no ball, that's the runs completed, and they're credited to the batter.
- `extra_runs` is only the runs run on a wide (0–4), including any completed before a run out on a wide. On a wide, `runs` is 0.
- The penalty is added by the database.
- `out_id` defaults to the striker for bowled, caught and stumped. It's required for a run out.
- The fielder is required for caught.
- `next_batter` is required unless that wicket leaves the side all out.

**New error codes:**
- `NOT_SCORER`: someone else is scoring.
- `BOWLER_NEEDED`: a new over needs a bowler.
- `SAME_BOWLER`: they bowled the last over.
- `INNINGS_OVER`: this innings has ended.
- `BAD_BALL`: the ball isn't allowed, such as caught on a no ball, a bowled on a free hit, 5 runs, a batter not on the batting side, or no next batter while batters remain.

**Score shape:**

```
{ scorer_id, target int|null,
  result: { winner 'A'|'B'|null, tie bool, by_runs int|null, by_wickets int|null } | null,
  innings: [{ number, batting_team, overs, runs, wickets, legal_balls, extras, ended bool,
              striker_id, non_striker_id, bowler_id, last_over_bowler_id, free_hit,
              batters: [{ player_id, runs, balls, fours, sixes, how_out, fielder_id, bowler_id, out bool }],
              bowlers: [{ player_id, legal_balls, runs, wickets }],
              this_over: [Ball], recent: [Ball] (last 6, newest first) }] }
Ball = { seq, over int, ball int, batter_id, bowler_id, runs, extra, extra_runs, legal, wicket, out_id, fielder_id }
```

`batters` are listed in batting order, starting with the openers. A batter who hasn't batted yet doesn't appear.

## Tests

- **pgTAP `score.test.sql`:** SCORE-01..SCORE-14.
- **Vitest:** `lib/score.ts` helpers, and the Score screen with a fake api.
- **Playwright:** `score.spec.ts`, where a 1-over game is scored through the UI and a second player sees it update.
