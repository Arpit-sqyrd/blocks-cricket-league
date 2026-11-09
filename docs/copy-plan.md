# Copy plan: every user-facing string

Status: **approved by Jerry, 2026-11-10.** Decisions: Team <captain> (Q1), match (Q2), **Sign in / Sign out** with Sign up — so the Log in tab becomes Sign in, overriding the recommendation in Q3 and the glossary row (Q3), keep OCL (Q4), keep the Forgot PIN wording (Q5). Everything else as written. Once approved, the implementer updates the code, the tests listed in section 5, and the quoted copy in `docs/PLAN.md` and `docs/TEST_CASES.md` (several strings below are quoted there, for example "Same sides", "Match over", "Game 2 today", "Sign out", "Get a nudge…").

Scope: JSX text, labels, aria-labels, placeholders and titles in `src/routes/*.tsx`, `src/components/*.tsx`, `src/AppLayout.tsx`, `src/routes.tsx`; string tables in `src/lib/*.ts` and `src/auth/messages.ts`; push copy in `supabase/functions/send-push/messages.ts` and `public/push-sw.js` (the migrations only send event kinds and data, no wording); PWA manifest in `vite.config.ts`; `index.html`. Test files and comments skipped.

Line numbers are as of commit `50ff8b3`.

---

## 1. Voice

- **Plain and short.** Say it the way a teammate would at the ground. One idea per line; every line fits a 320px phone at a glance.
- **Cricket words, not app words.** match, innings, over, ball, captain, team, bat, bowl, field. No "session", "roster", "transition", "submit", "server".
- **Sentence case everywhere in the source**, including eyebrows and badges. Where the design wants capitals, CSS does it (`text-transform: uppercase`), so screen readers don't spell words out and tests match normal text.
- **Curly apostrophes and quotes** (’ “ ”) in every string. No straight `'` in copy.
- **No exclamation marks** except a real celebration (none needed today). **Numbers as digits** ("2 more", "last 2 years", "Pick 2").
- **Errors say what happened, then what to do.** Confirmations name the action and its consequence, and their buttons say the action ("End match", not "Yes").

## 2. Glossary

One term per concept. "Change" lists strings to bring into line (each also appears in section 3).

| Concept | Use | Don’t use | Where it’s inconsistent now |
|---|---|---|---|
| One fixture you join, play and rate | **match** (Q2) | game | `Score.tsx:159` "Nobody is scoring this game yet." / "This game wasn’t scored."; `Score.tsx:1013` "Score this game"; `Home.tsx:110` "Rate today’s 3 games"; `Match.tsx:533` "after your last game today"; `Match.tsx:573` "GAME 2 TODAY"; `Rate.tsx:98` "Game 1 of 3"; `Rate.tsx:143` "Game done"; `Rate.tsx:144` "from this game"; `Rate.tsx:161` "Next game ›"; `AlertsPrompt.tsx:43` and `MatchAlerts.tsx:51` "after your last game"; `send-push/messages.ts:40,43` "today’s games", "3 games to rate" |
| The two sides | **Team Aman / Team Priya** (captain’s name, Q1) | Team A / Team B, side(s) | Live score already says "Team Aman" (`score.ts:74`); the Match board says "TEAM A" + captain (`Match.tsx:289`), screen reader "move to Team B" (`Match.tsx:275`), Rate "Played for Team A" (`Rate.tsx:200`), Profile history "Team A" (`Profile.tsx:25`). "Sides": `Match.tsx:547,555` "Same sides / New sides", push "See your side." (`send-push/messages.ts:34`) |
| Teammates judging each other 1–10 | **rate / rating** | score (that’s runs) | `HowRatingsWork.tsx:33` "teammates score each other’s…", `:34` "Scores are anonymous"; `Rate.tsx:204` "What the scores mean"; `Rate.tsx:289` "Scores only show…"; `errors.ts:20` "Score their fielding" |
| Runs and wickets | **score**, **scoring**, **scorecard** | — | consistent |
| A match being played | **Match on** (status), **Live score** (the score screen) | Live (as a status) | `Score.tsx:92` "LIVE" badge is fine as a badge, sentence case in source |
| Ending a match | **End match** (button), **Match over** (status) | "Match over" as a button | `Match.tsx:501` button says "Match over", same words as the status chip |
| A player’s headline number | **Overall** in text; **OVR** only on the player card badge | rating (for the number) | consistent; keep OVR as the card’s EA FC label |
| Skills | **Batting / Bowling / Fielding** as headings; **Bat / Bowl / Field** on tabs, toggles and the balance meter | — | consistent |
| When rankings first appear | **Rankings come out [date]** / **in 3 days** | reveal (as a verb) | `Home.tsx:173` "Rankings reveal Sat…", `Home.tsx:218` "Rankings reveal on…", `Leaderboard.tsx:99` "Rankings reveal in 3 days", `Season0.tsx:149` "until the reveal", `Season0.tsx:257`, `Profile.tsx:99` "when the rankings reveal". Push already says "Rankings are out". |
| Getting in / out | **Log in**, **Log out**, **Sign up** (Q3) | sign in, sign out | `SignIn.tsx:215,304` "Back to sign in"; `Me.tsx:53` "Sign out"; `errors.ts:12` "Sign in again…"; `Admin.tsx:205` "signed out" |
| The secret number | **PIN** (always caps, "4-digit PIN") | passcode, password | consistent |
| Push notifications | **match alerts** (the feature), "notifications" only for the browser permission | nudge | `AlertsPrompt.tsx:39` "Get a nudge…" |
| You, in a list | **(you)** after the name; badge **You** (CSS caps) | bare "you", "YOU" in source | `Match.tsx:259` " you", `Match.tsx:410` " (you)", `Leaderboard.tsx:58` "YOU", `Admin.tsx:172` " (you)" |
| Network failure | **No connection. Check your signal and try again.** (`OFFLINE_ERROR`) | "Couldn’t reach the server" | `AppLayout.tsx:27`, `SignIn.tsx:27`, `Me.tsx:24` |
| Rating scale words | Rate: off day / solid / strong / match-winner. Season 0: learning / solid / strong / star | — | Different on purpose (one match vs overall ability). Keep. |

---

## 3. Changes by screen

Only strings that change. "New" in *Now* means a string to add. **Q1/Q2/Q3** = depends on that question in section 6; the proposal shows the recommended answer.

### Global sweeps (apply once, all screens)

**Straight → curly apostrophes** (no other change): `Admin.tsx:90,189,205,220`; `Home.tsx:208`; `Leaderboard.tsx:128`; `Match.tsx:177`; `Profile.tsx:89`; `Score.tsx:113,675`; `Season0.tsx:124`; `SignIn.tsx:108,151,159,195,293`; `AlertsPrompt.tsx:30`; `MatchAlerts.tsx:39`; `auth/messages.ts:11,13`; `errors.ts:9,11,13`. (Lines reworded below get curly quotes as part of the rewrite.)

**All-caps in source → sentence case + CSS uppercase** (looks the same on screen):

| Where | Now | Proposed |
|---|---|---|
| `SignIn.tsx:357`, `SignIn.tsx:410`, `Home.tsx:192` | OFFICE CRICKET LEAGUE | Office Cricket League |
| `Home.tsx:107` | WHAT’S NEXT · RATE YOUR MATCH | What’s next · Rate your match |
| `Home.tsx:123` | WHAT’S NEXT · {date} | What’s next · {date} |
| `Home.tsx:139` | WHAT’S NEXT · NEXT MATCH | What’s next · Next match |
| `Home.tsx:171` | WHAT’S NEXT · SEASON 0 | What’s next · Season 0 |
| `Home.tsx:179` | WHAT’S NEXT | What’s next |
| `Match.tsx:573` | GAME 2 TODAY | Match 2 today (Q2) |
| `Match.tsx:574` | PROPOSED BY KARAN | Proposed by Karan |
| `Leaderboard.tsx:58` | YOU | You |
| `Score.tsx:92` | LIVE | Live |

### Sign in / Sign up / Waiting / Forgot PIN

| Where | Now | Proposed | Why |
|---|---|---|---|
| `SignIn.tsx:27` | Couldn't reach the server. Try again. | No connection. Check your signal and try again. | One network message app-wide (`OFFLINE_ERROR`) |
| `auth/messages.ts:11` | That name and PIN don't match. | That name and PIN don’t match. Try again. | Say what to do; still never confirms a name |
| `SignIn.tsx:127` | That code doesn't match. 4 left. | That code doesn’t match. 4 tries left. | "4 left" of what; matches the PIN message |
| `SignIn.tsx:197` | OK | Back to log in | Button says what it does |
| `SignIn.tsx:224` (rejected) | Ask again from Forgot PIN, and check with the admin. | Talk to an admin, then ask again from Forgot PIN. | Order of what to do |
| `SignIn.tsx:224` (expired) | Ask again from Forgot PIN, and check with the admin. | It wasn’t used in time. Ask again from Forgot PIN. | Says what happened |
| `SignIn.tsx:227` | OK | Back to log in | As above |
| `SignIn.tsx:258` | Your reset is approved. Enter the code you saw when you asked. | Reset approved. Enter the code from when you asked. | Shorter; same words as `BAD_CODE` |
| `SignIn.tsx:298` | You'll only need it if you finish in another app or browser. | Note it. You’ll need it if you finish in another browser or the Home Screen app. | "Another app" is unclear; the real case is Safari vs the installed app |
| `SignIn.tsx:215`, `SignIn.tsx:304` | Back to sign in | Back to log in | Q3 |

### Home

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Home.tsx:110` | Rate today’s 3 games › | Rate today’s 3 matches › | Q2 |
| `Home.tsx:173` | Rankings reveal Sat, 7 Nov · 7:00 PM | Rankings come out Sat, 7 Nov · 7:00 PM | "Reveal" isn’t how people talk |
| `Home.tsx:201` | 3 waiting for an admin › | 3 requests to approve › (1 request to approve ›) | The reader *is* the admin |
| `Home.tsx:218` | Rankings reveal on Sat, 7 Nov · 7:00 PM | Rankings come out Sat, 7 Nov · 7:00 PM | Same as above |

### Propose

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Propose.tsx:54` | Pick a time in the future. | That time has passed. Pick a later one. | What happened + what to do; same as `START_IN_PAST` |

### Match — Who’s in / Teams / Live / Over

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Match.tsx:259` | Sachin you | Sachin (you) | Same as the Who’s in list (`:410`) |
| `Match.tsx:275` (screen reader) | move to Team B | move to Team Priya | Q1 |
| `Match.tsx:289` | TEAM A · Aman | Team Aman (CSS caps) | Q1; the captain line below becomes redundant |
| `Match.tsx:328` | Pick any two | Pick any 2 | Digits |
| `Match.tsx:333` | Pick two captains (0 of 2) | Pick 2 captains (0 of 2) | Digits |
| `Match.tsx:479` | Is the match over? Rating opens for everyone. | End the match? Rating opens for everyone who played. | Names the action and who it affects |
| `Match.tsx:487` | Yes, it’s over | End match | Action-labelled |
| `Match.tsx:490` | Not yet | Keep playing | Action-labelled |
| `Match.tsx:501` | Match over | End match | A button is a verb; "Match over" is the status |
| `Match.tsx:511` area | New | Undoing also clears the score. (shown under Undo start once a ball is scored) | Undo start deletes the score with one tap; say so |
| `Match.tsx:533` | Rate after your last game today. It unlocks the latest rankings. | Best done after your last match today. Unlocks the latest rankings. | Q2; reads as advice, not a rule |
| `Match.tsx:547` | Same sides | Same teams | One word for teams |
| `Match.tsx:555` | New sides | New teams | One word for teams |

### Live score

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Score.tsx:100,111,235` (h1 when not live) | Live score | Scorecard | A finished match isn’t live; the link to it already says "Scorecard ›" |
| `Score.tsx:159` | Nobody is scoring this game yet. | Nobody is scoring this match yet. | Q2 |
| `Score.tsx:159` | This game wasn’t scored. | This match wasn’t scored. | Q2 |
| `Score.tsx:325` | Pick two. The first one you pick faces the first ball. | Pick 2. Your first pick takes strike. | Shorter, cricket words |
| `Score.tsx:574` | Ran | Runs run | Clearer next to "+2 extras" |
| `Score.tsx:1013` | Score this game | Score this match | Q2 |
| `score.ts:79` | Tie | Match tied | A full sentence as a result line |

### Rate

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Rate.tsx:93` | ‹ Sat, 7 Nov match | ‹ Home | The link goes Home, not to the match |
| `Rate.tsx:98` | Game 1 of 3 · player 1 of 2 | Match 1 of 3 · player 1 of 2 | Q2 |
| `Rate.tsx:143` | Game done | Match rated | Q2; "Game done" sounds like the match ended |
| `Rate.tsx:144` | Thanks, that’s everyone from this game. | Thanks, that’s everyone from this match. | Q2 |
| `Rate.tsx:161` | Next game › | Next match › | Q2 |
| `Rate.tsx:191` | Rating closed for this match. | Rating has closed for this match. | Same words as the `RATING_WINDOW_CLOSED` error |
| `Rate.tsx:200` | Played for Team A | Played for Team Aman | Q1 (captain is in the match data already) |
| `Rate.tsx:204` (aria) | What the scores mean | What the numbers mean | "Score" is for runs |
| `Rate.tsx:289` | Ratings are anonymous. Scores only show as averages of 4 or more raters. | Ratings are anonymous. Only averages of 4 or more show. | Shorter; no "scores" |

### Season 0

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Season0.tsx:117` | See the rankings | See the rankings › | Same as every other "See the rankings ›" |
| `Season0.tsx:149` | Thanks. You can change any answer until the reveal on Sat… | Thanks. You can change any answer until the rankings come out on Sat… | No "reveal" |
| `Season0.tsx:256` | How each teammate plays now, based on the last two years. | Rate how each teammate plays now, based on the last 2 years. | Tells you what to do; digits |
| `Season0.tsx:257` | Rankings reveal Sat… | Rankings come out Sat… | No "reveal" |
| `Season0.tsx:261` (aria) | What the tiers mean | What the numbers mean | "Tier" is the card colour |

### Rankings

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Leaderboard.tsx:27` (aria) | up 2 / down 1 | up 2 places / down 1 place | "Up 2" alone is unclear when read aloud |
| `Leaderboard.tsx:42` (row aria) | …, up 2 | …, up 2 places | Same |
| `Leaderboard.tsx:99` | Rankings reveal in 3 days | Rankings come out in 3 days | No "reveal" |
| `Leaderboard.tsx:135` | No one is ranked here yet. | No one is ranked yet. Play and rate a match to start. | Empty state says what to do |

### Profile

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Profile.tsx:24` | Not rated | Too few ratings | It shows when under 4 people rated, not when nobody did |
| `Profile.tsx:25` | Team A | Team Aman | Q1; needs the captain’s name from `get_profile` (a small SQL change, no anonymity impact) |
| `Profile.tsx:99` | Ratings appear when the rankings reveal on Sat… | Ratings show once the rankings come out on Sat… | No "reveal" |

### Me, Settings, Admin

| Where | Now | Proposed | Why |
|---|---|---|---|
| `Me.tsx:24` | Couldn't reach the server. Try again. | No connection. Check your signal and try again. | One network message |
| `Me.tsx:53` | Sign out | Log out | Q3 |
| `MatchAlerts.tsx:36` | Notifications are blocked for this site. Allow them in your browser settings. | Notifications are blocked. Allow them in your browser settings, then try again. | Finishes with what to do here |
| `MatchAlerts.tsx:51` | New matches, teams out, and a reminder to rate after your last game. | New matches, teams out, and a reminder to rate. | Shorter; no "game" |
| `MatchAlerts.tsx:60` | On on this phone · turn off | On for this phone · Turn off | "On on" reads as a typo |
| `Admin.tsx:90` (confirm) | Reject Rahul's request? | Reject Rahul’s request? They’ll see “Not approved”. | Says the consequence |
| `Admin.tsx:107` | No PIN resets asked for. | No PIN resets waiting. | Matches "No one is waiting." |
| `Admin.tsx:189` (confirm) | Remove Rahul's admin role? | Remove Rahul as admin? They can’t approve requests after this. | Says the consequence |
| `Admin.tsx:205` (confirm) | Remove Rahul? They're signed out and hidden until brought back. | Remove Rahul? They’re logged out and hidden until you bring them back. | Q3; active voice |
| `Admin.tsx:220` | Couldn't load this. | Couldn’t load this list. | "This" is vague |

Not copy, but noted for the implementer: the Admin confirms use the browser’s `window.confirm`, whose buttons are always "OK / Cancel" and can’t be action-labelled. Rejecting a PIN reset and making someone admin have no confirm at all. Swapping these for the in-app confirm box the Cancel match flow uses would fix both. That’s a code change outside this plan.

### How ratings work (sheet)

| Where | Now | Proposed | Why |
|---|---|---|---|
| `HowRatingsWork.tsx:33` | After each match, teammates score each other’s batting, bowling and fielding. | After each match, teammates rate each other’s batting, bowling and fielding. | "Score" is for runs |
| `HowRatingsWork.tsx:34` | Scores are anonymous. Nobody ever sees who rated whom. | Ratings are anonymous. Nobody ever sees who rated whom. | Same |
| `HowRatingsWork.tsx:38` | Overall is the average of your three skills. | Overall is the average of your 3 skills. | Digits |
| after `:38` | New | A match’s ratings show only once 4 or more teammates rate you. | Explains the "—" on Profile |

### Alerts prompt, iOS install sheet, update toast

| Where | Now | Proposed | Why |
|---|---|---|---|
| `AlertsPrompt.tsx:39` | Get a nudge when teams are out? | Turn on match alerts? | The sheet covers 3 alerts, not just teams; one name for the feature |
| `AlertsPrompt.tsx:42-43` | One alert when teams are made, one when a match you might join is proposed, and a reminder to rate after your last game. Change it any time under Me. | Hear when a match is proposed, when teams are out, and when it’s time to rate. Change it any time under Me. | Half the length; no "game" |
| `AlertsPrompt.tsx:28` | Notifications are blocked for this site. You can turn them on later under Me. | Notifications are blocked. Allow them in your browser settings, then turn alerts on under Me. | The fix is in browser settings first |
| `IosInstallSheet.tsx:51` | Open Office Cricket League from your Home Screen. | Open OCL from your Home Screen. | The icon is labelled "OCL" (Q4) |

### Empty, loading and error states

| Where | Now | Proposed | Why |
|---|---|---|---|
| `AppLayout.tsx:27` | Couldn't reach the server. | No connection. Check your signal and try again. | One network message; the Try again button stays |

The "Couldn’t load {the matches / this match / the score / the players / the rankings / this profile}." + **Try again** pattern is kept (the button is the what-to-do); only apostrophes change.

### Error messages (`src/lib/errors.ts`)

| Code (line) | Now | Proposed | Why |
|---|---|---|---|
| `MATCH_NOT_JOINABLE` (7) | This match is no longer open for joining. | Joining has closed for this match. | Shorter, plain |
| `INVALID_TRANSITION` (9) | That can't be done at this stage of the match. | Someone just changed this match. Check it and try again. | It nearly always means another player got there first |
| `RATING_WINDOW_CLOSED` (10) | Rating is closed for this match. | Rating has closed for this match. | Same words as the Rate banner |
| `NOT_SIGNED_IN` (12) | Sign in again to carry on. | You’ve been logged out. Log in again to carry on. | What happened + Q3 |
| `NOT_ON_ROSTER` (13) | You're not on the player list. | You’re not on the player list. Ask an admin to add you. | What to do |
| `NOT_ENOUGH_PLAYERS` (15) | Not enough players yet. | Not enough players in yet. Wait for more to join. | What to do |
| `START_IN_PAST` (16) | Pick a time in the future. | That time has passed. Pick a later one. | What happened + what to do |
| `FIELDING_REQUIRED` (20) | Score their fielding, or tap “Didn’t see enough”. | Rate their fielding, or tap “Didn’t see enough”. | "Score" is for runs |
| `PLAYER_IN_MATCH` (27) | They’re in a match that isn’t over yet. | They’re in a match that isn’t over. Try again after it ends. | What to do |
| `RESET_NOT_APPROVED` (28) | This PIN reset isn’t approved, or it has expired. | This PIN reset isn’t approved or has expired. Ask again from Forgot PIN. | What to do |

### Push notifications (`supabase/functions/send-push/messages.ts`)

| Where | Now | Proposed | Why |
|---|---|---|---|
| `:34` teams_made body | Sat, 14 Nov · 7:00 AM. See your side. | Sat, 14 Nov · 7:00 AM. See your team. | One word for teams |
| `:40` rate_now title | Rate today’s games while you’re together | Time to rate | Long titles get cut off on the lock screen |
| `:43` rate_now body (several) | 3 games to rate. It takes a minute each. | 3 matches to rate while you’re together. About a minute each. | Q2; keeps the "together" nudge |
| `:44` rate_now body (one) | Rate your teammates. It takes a minute. | Rate your teammates while you’re together. It takes a minute. | Keeps the nudge from the old title |

### App name and manifest

No changes proposed unless Q4 changes the Home Screen label. Today: `vite.config.ts:16-18` name "Office Cricket League", short name "OCL", description "Fair teams and honest rankings for the office box cricket league."; `index.html:10` apple title "OCL", `:18` title "Office Cricket League"; `public/push-sw.js:9,12` fallback title "Office Cricket League".

---

## 4. Unchanged but checked

Counts are strings reviewed and left as they are (dynamic data such as names, dates and numbers not counted).

- **Sign in / Sign up / Waiting / Forgot PIN:** 38 left alone (`SignIn.tsx`, `PinPad.tsx`, `auth/messages.ts` locked and wrong-PIN lines), incl. the plan-pinned "Hi Rahul, an admin will let you in soon." and "We couldn’t find that name. Check the spelling." (Q5).
- **Home:** 17 left alone ("You’re in", "I’m in", "Teams are out ›", "Match on ›", "Rate your teammates ›", stale banner, "Upcoming", "Propose a match ›", …).
- **Propose:** 12 left alone (Now / Pick a time and hints, Date, Time, Venue, "Add a venue.", "Propose and join", …).
- **Match (all stages):** 34 left alone (stage chips, status lines, "Make teams", "Start with 7 players? Teams can’t change after this.", Start / Not yet, "Undo start · 4:05", cancel confirm "Cancel this match for everyone?" with "Yes, cancel it / Keep it", "Captains · Aman v Priya", "Make them captains", "Never mind", balance meter "Balance", "6 v 5", "91% even", Bat/Bowl/Field, …).
- **Live score:** 71 left alone (setup labels, pad keys and aria "4 runs", Wide / No ball / Wicket / Undo, sheet titles and lines, wicket kinds, "How was Neha out?", "Who bowls next?", "Innings break", "need 16 to win", scorecard headers R/B/4s/6s/O/W, "Last balls", ball words incl. the broadcast-style OUT / FOUR / SIX, "Take over scoring", …).
- **Rate:** 21 left alone (skills and Didn’t bat / Didn’t bowl, legend, "All rated", "Latest rankings unlocked", "8 of 11 have rated", late banner, "Not saved · retry", "Next player ›", "Didn’t see enough of this player", "Join now, rate later", …).
- **Season 0:** 22 left alone (tier options and words, "Not sure", progress "4 of 11 rated", "Waiting for teammates to join.", "All rated", Back / Next / Finish, …).
- **Rankings:** 10 left alone (tabs, "Rankings", stale banner, "Loading rankings…", "2 matches", list aria, …).
- **Profile + player card + trend:** 19 left alone ("Form, last 5 matches", "Match history", "No matches yet.", "Player not found.", OVR / RANK / BAT / BOWL / FIELD, trend aria and empty line, …).
- **Me + Settings + Admin:** 23 left alone ("Settings", "Match alerts", "Admin", "Join requests and players ›", Approve / Reject / Make admin / Remove / Bring back, "Waiting to join", "No one is waiting.", "Check with them that it’s really them before approving.", …).
- **How ratings work:** 5 left alone (title, 3 bullets, "Got it").
- **Alerts prompt / iOS sheet / update toast:** 9 left alone (Turn on / Not now, alerts error, iOS title and 2 steps, Got it, "Update available", "Reload").
- **Empty / loading / error states:** 14 left alone ("Loading…" ×6, "Loading matches…", "Loading players…", 6 "Couldn’t load…" lines apart from apostrophes, "Match not found.").
- **Error messages:** 19 of 29 codes left alone, plus the generic and offline lines.
- **Push notifications:** 10 left alone (match_proposed, rating_closing, season0_reveal, join_request, pin_reset_request, fallback, `when()` fallback).
- **App name / manifest / index.html:** 6 left alone.
- **Navigation:** 5 left alone (bottom bar Home / Rankings / Me, aria "Main", Home avatar aria "Me"). `PlaceholderScreen.tsx` ("Coming in Task N.") is no longer used anywhere; delete it rather than reword it.

---

## 5. Test impact

Strings a test asserts that this plan changes. pgTAP (`supabase/tests/*.sql`) asserts error codes and data only, never wording, so nothing there changes.

**Vitest (`src/`, `tests/unit/`)**

| File | Asserted string | Becomes |
|---|---|---|
| `src/auth/messages.test.ts` | "That name and PIN don't match." | "That name and PIN don’t match. Try again." |
| `src/auth/messages.test.ts` | "That PIN doesn't match. 4 tries left." / "1 try left." | curly ’ only |
| `src/routes/SignIn.test.tsx` | "That name and PIN don't match." | as above |
| `src/routes/SignIn.test.tsx` | "That code doesn't match. 4 left." | "That code doesn’t match. 4 tries left." |
| `src/routes/SignIn.test.tsx` | "Those PINs don't match. Choose again." | curly ’ |
| `src/routes/SignIn.test.tsx` | button "OK"; button "Back to sign in" | "Back to log in" |
| `src/routes/Match.test.tsx` | "Pick a time in the future." | "That time has passed. Pick a later one." |
| `src/routes/Match.test.tsx` | "PROPOSED BY KARAN"; "GAME 2 TODAY" | "Proposed by Karan"; "Match 2 today" |
| `src/routes/Match.test.tsx` | button "Match over"; "Yes, it’s over" | "End match" (both) |
| `src/routes/Match.test.tsx` | button "Same sides" | "Same teams" |
| `src/routes/Match.test.tsx` | /move to Team A/, /move to Team B/ | "move to Team Aman" etc. (Q1) |
| `src/routes/Match.test.tsx` | "Pick two captains (0 of 2)"; "Pick any two" | "Pick 2 captains (0 of 2)"; "Pick any 2" |
| `src/routes/Match.test.tsx` | dialog "Get a nudge when teams are out?" | "Turn on match alerts?" |
| `src/routes/Rate.test.tsx` | "Game 1 of 3 · player 1 of 2" | "Match 1 of 3 · player 1 of 2" |
| `src/routes/Leaderboard.test.tsx` | "Rankings reveal in 3 days" | "Rankings come out in 3 days" |
| `src/routes/Leaderboard.test.tsx` | labels "up 2", "down 1" (and the /up 0/ negative check) | "up 2 places", "down 1 place" |
| `src/routes/Leaderboard.test.tsx` | "YOU" | "You" |
| `src/routes/Score.test.tsx` | link "Score this game" | "Score this match" |
| `src/routes/Season0.test.tsx` | none affected | — |
| `src/lib/score.test.ts:105` | `resultText` tie → "Tie" | "Match tied" |
| `tests/unit/send-push.test.ts` | teams_made body "Sat, 14 Nov · 7:00 AM. See your side." | "…See your team." |
| `tests/unit/send-push.test.ts` | rate_now body contains "3 games" | contains "3 matches" |

**Playwright (`tests/e2e/`)**

| File | Asserted string | Becomes |
|---|---|---|
| `auth.spec.ts` | "That name and PIN don't match."; button "Sign out" | new wording; "Log out" |
| `signup.spec.ts` | "That name and PIN don't match."; "Back to sign in"; "No PIN resets asked for." | new wording; "Back to log in"; "No PIN resets waiting." |
| `matches.spec.ts` | "Match over", "Yes, it’s over", "Same sides", "GAME 2 TODAY", "PROPOSED BY SACHIN", /move to Team/ | "End match", "Same teams", "Match 2 today", "Proposed by Sachin", /move to Team/ still matches |
| `full-match.spec.ts` | "Match over", "Yes, it’s over", "Same sides", "GAME 2 TODAY", "Next game ›", heading "Game done", "Game 1 of 2 · player 1 of 7", "Game 2 of 2 · …" | "End match", "Same teams", "Match 2 today", "Next match ›", "Match rated", "Match 1 of 2 · …" |
| `score.spec.ts` | "Score this game"; "Match over"; "Yes, it’s over" | "Score this match"; "End match" |
| `season0.spec.ts` | labels "up 1", "down 1"; negative check `/^(up\|down) \d+$/` (line 180) | "up 1 place", "down 1 place"; widen the regex to `/^(up\|down) \d+ places?$/` or the check passes for the wrong reason |
| `a11y.spec.ts` | heading /TEAM A/ (level 2) | /Team Aman/ (Q1) |
| `states.spec.ts` | "Couldn't reach the server." | "No connection. Check your signal and try again." |

**Guard tests**

- `tests/unit/jargon.test.ts` (UX-08) fails the build if any non-test `.tsx` outside `HowRatingsWork.tsx` contains "Provisional", "Rated by", "Calibrated", "Recent matches count more" or "Switch player". Nothing proposed here adds those; the new How ratings work bullet lives in the exempt file. `season0.spec.ts` also checks /Provisional/ and /Rated by/ never render.
- `tests/unit/error-codes.test.ts` (Task 21) reads the code list from `docs/PLAN.md` ("raise exceptions with stable codes (…)") and fails if any listed code falls back to "Something went wrong. Try again." (BAD_PIN and PIN_LOCKED excepted, worded in `auth/messages.ts`). It also pins the generic line exactly and checks a network error returns `OFFLINE_ERROR`. Rewording messages is safe; removing a code’s entry is not. Keep "Something went wrong. Try again." unchanged.

---

## 6. Questions for Jerry

1. **Team names: "Team A / Team B" or "Team <captain>"?** Recommend **Team <captain>** ("Team Aman"). Live score already uses it, it’s how people talk at the ground, and nobody remembers which side was A. Profile history needs the captain’s name added to `get_profile` (a small SQL change, no ratings exposed).
2. **"Match" or "game"?** Recommend **match** everywhere, including multi-match days ("Match 2 today", "Match 1 of 3 · player 4 of 11"). It’s already the word on Home, the nav, Propose and push; "game" appears only on multi-match days and in a few scoring lines.
3. **"Log in / Log out" or "Sign in / Sign out"?** Recommend **Log in / Log out**, with **Sign up** for new players. Your 9 Nov decision named the tabs "Log in" and "Sign up"; "Sign out" and "Back to sign in" are leftovers.
4. **Home Screen icon label: keep "OCL"?** Recommend **keep "OCL"** (fits under the icon on every phone) and say "Open OCL from your Home Screen" in the iPhone install sheet. If people won’t recognise "OCL", "Cricket" is the short alternative.
5. **Forgot PIN tells you if a name exists.** Log in never confirms a name, but Forgot PIN answers "We couldn’t find that name." for unknown names. Recommend **keep it**: everyone in the league can already see the player list after logging in, and a vague answer would leave a teammate with a typo stuck. If you’d rather close the gap, the copy would become "If that name is in the league, an admin will see your request." (this also needs a database change).
