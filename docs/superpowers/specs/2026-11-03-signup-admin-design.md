# Self sign-up, admins, PIN reset and a clean start — design

Status: proposed (2026-11-03). Once Jerry approves, it becomes edits to `docs/PLAN.md`: new tasks, data model and API lines, and a rewrite of Task 26. `PLAN.md` stays the source of truth.

## Why

Today an operator loads the roster by hand (`players.prod.sql`) and colleagues claim their name. Jerry wants the league to grow on its own. He shares one link, newcomers create their own name and PIN, and an admin lets them in. Ratings are anonymous and peer-driven, so a made-up account could quietly rate its creator up. Approval by a trusted admin, rather than by whoever shared the link, is the guard against that.

## Goals

1. **Clean start.** A guarded script wipes every player and all play data on the live database.
2. **"I'm new" on the Sign in screen.** A newcomer types a display name and a 4-digit PIN (twice). The result is a join request, not a player.
3. **Approval.** Any admin approves or rejects join requests. Every admin gets a push for each new request.
4. **Admins.** Jerry is the first admin. Any admin can make another player an admin, or remove that role. The last admin can never be removed.
5. **Forgot PIN.** From the Sign in screen, a player raises a reset request. When an admin approves it, that same phone sets a new PIN.
6. **Remove a player.** An admin can hide a player (someone who left) and bring them back later.
7. **Staying signed in.** Unchanged. The session lasts on the device; reopening the app goes straight in.

## Non-goals

- Google, email or phone sign-in (still "later", per Gotchas).
- Personal invite links, or approval by the inviter (rejected: see Why).
- Editing anyone's ratings, or renaming players.

## Anti-goals (a failure even if it works)

- Any admin screen or RPC exposing an individual rating, a vote, or who rated whom. Admins manage people, never scores. The ANON-* tests must stay green.
- A pending or rejected newcomer able to act: rate, join, vote, appear in rankings, Season 0, or anyone's lists.
- A PIN-reset approval usable from a phone other than the one that asked (account takeover).
- The league left with no admin.
- Real names in git.

## Decided by Jerry

- Sign-up by invite link + "I'm new", with name + PIN.
- Admin approval, not approval by the inviter. Jerry starts as the only admin and can make other players admins.
- PIN reset is a request an admin approves, after which the person resets their own PIN.
- Admins can remove players.
- Wipe every record first.

## How it works

### Data (my calls)

- **`join_requests`**: `id`, `auth_uid → auth.users` (the session that asked), `display_name`, `pin_hash` (bcrypt, as today), `status check in ('pending','approved','rejected')`, `created_at`, `decided_by → players null`, `decided_at null`. RLS on, no client access.
  - A separate table, rather than a "pending" flag on `players`, means a newcomer is simply not a player until approved. Every existing RPC already refuses non-players (`NOT_SIGNED_IN`, AUTH-06), and every list, ranking, Season 0 queue and match already ignores them, with no edits to existing functions.
  - On approval: insert the `players` row (same name and `pin_hash`) and map the asking session in `player_sessions`, so the newcomer is signed in when they next open the app.
- **`pin_reset_requests`**: `id`, `player_id`, `auth_uid` (the asking session), `code_hash` (bcrypt of a 6-digit code), `status check in ('pending','approved','rejected','used','expired','cancelled')`, `created_at`, `decided_by null`, `decided_at null`. RLS on, no client access. At most one `pending` or `approved` request per player (partial unique index). An approval expires 24 h after `decided_at`.
  - **Bound to a code, not only a session (my call, from the builder check).** One phone often has several browser sessions: WhatsApp's built-in browser, Safari, and the installed app on iPhone. So `request_pin_reset` returns a 6-digit code once, shown on the asking screen ("Note this code: 482 913"). The asking session finishes without it. Any other session can finish only by entering the code with the new PIN. Takeover protection is unchanged: only whoever asked has the code, and the admin's "is it really them" check is the real guard. Raising a new request for the same name cancels an unapproved one, so a lost code is never a dead end. Five wrong codes cancel the request.
- **`players`** gains:
  - `is_admin bool not null default false`;
  - `approved_by → players null` and `approved_at null`, for the record;
  - a unique index on `lower(display_name)`, so "Sachin" and "sachin" can't both exist.
- **Names:** trimmed, 2–20 characters, letters, spaces, `.`, `'` and `-`. A name is taken if an active or removed player has it (case-insensitive), or a pending request has it. Rejected requests don't reserve a name. Removed players keep their name.

### API (my calls; error codes added to the codes list)

All are `SECURITY DEFINER` with a pinned `search_path`. Admin RPCs start with `private.require_admin()`, which raises `NOT_ADMIN`.

```
request_join(display_name, pin) → void        # caller's session must not map to a player and must have no pending request; NAME_TAKEN, NAME_INVALID, REQUEST_PENDING
get_my_access() → { state: 'none'|'pending'|'rejected'|'player', display_name, reset: 'none'|'pending'|'approved'|'rejected' }
                                               # never raises; drives the app shell; 'rejected' shows once, then 'none'
cancel_join_request() → void                   # newcomer withdraws (frees the name)
request_pin_reset(player_id) → { code text }   # any session; cancels the player's unapproved request if any; REQUEST_PENDING only while one is approved and unexpired
set_new_pin(player_id, pin, code text default null) → void   # the asking session, or any session with the right code; approved and unexpired only; maps the caller's session, unmaps every other session of the player, marks the request used; RESET_NOT_APPROVED, BAD_CODE
admin_list_requests() → { joins: [{ id, display_name, created_at }], resets: [{ id, player_id, display_name, created_at }] }
admin_decide_join(request_id, approve bool) → void
admin_decide_reset(request_id, approve bool) → void
admin_list_players() → [{ id, display_name, is_admin, active }]   # no ratings, ever
admin_set_admin(player_id, on bool) → void     # LAST_ADMIN if it would leave no active admin
admin_set_active(player_id, on bool) → void    # off = removed: hidden everywhere, sessions unmapped; LAST_ADMIN also applies; PLAYER_IN_MATCH while they're on the roster of a match that isn't over
```

**What removal means for matches (my call, from the builder check).** Removal is refused while the player is on the roster of any match that isn't over yet (`PLAYER_IN_MATCH`; the admin asks them to leave it, or waits until it's over). Matches they already played are left alone: teammates still rate them, since they really played. The ratings they gave keep counting. This keeps match and rating functions unchanged and avoids a rating-gate deadlock on a removed player. An admin who removes someone right after a game simply sees them still in that day's rating queues until those close.

`list_players()` keeps returning active players only (pending ones never appear). `claimed` goes away, since every player now has a PIN. `claim_player` keeps its lockout. Its "set PIN if unclaimed" branch becomes unreachable and is removed.

### Notifications

New outbox kinds, sent to every active admin:
- `join_request`: "Rahul wants to join".
- `pin_reset_request`: "Sachin asked to reset his PIN".

Both deep-link to the Admin screen. The newcomer or requester isn't a player yet and can't receive pushes. They see the outcome when they next open the app (`get_my_access`), and the waiting screen also refetches whenever it regains focus.

### Screens (match the design tokens; copy in the app's direct, light tone)

- **Sign in:**
  - Name list as today, plus an **"I'm new"** button.
  - After a name is tapped, the PIN pad gains a **"Forgot PIN?"** link.
  - "I'm new" shows a name field, PIN, and confirm PIN, then "Send request".
- **Waiting for approval:** shown whenever `get_my_access().state = 'pending'`. "Hi Rahul, an admin will let you in soon." Offers "Cancel request". No bottom nav.
- **Not approved:** shown once for `rejected`. "Your request wasn't approved. Talk to the league admin." Then back to Sign in.
- **Forgot PIN:**
  - After the request: "Request sent. An admin will check it's really you."
  - When reopened on that phone: "Approved: choose a new PIN" (PIN + confirm), "Not approved", or "Expired".
- **Admin** (account sheet → "Admin", visible to admins only), with three sections:
  - **Waiting to join:** each row has name, time, Approve and Reject.
  - **PIN resets:** each row has name and time, with the note "Check with them that it's really them," plus Approve and Reject.
  - **Players:** each row has name, admin badge, "Make admin" or "Remove admin", and "Remove" or "Bring back".
  - Every destructive action asks for confirmation.
- Home shows admins a small "2 waiting" card linking to Admin when there are pending requests.

### Season 0 and rankings

No changes to ranking code.
- A player approved while Season 0 is open appears in everyone's Season 0 queue as unanswered, and Home's Season 0 card asks them to finish.
- A player approved after the reveal has no prior and shows up in rankings after their first rated match, as the existing NULL-rating rules already handle.

### Clean start and the first admin

- **`supabase/clear_all_data.sql`** (committed; no names in it):
  - refuses unless `test_mode = 'true'`;
  - calls `private.reset_test_data()`;
  - deletes every `join_requests`, `pin_reset_requests`, `pin_attempts` and `players` row (sessions and push subscriptions cascade);
  - keeps `app_config`.
  - Jerry runs it in the SQL Editor. It replaces the demo-league exception and `remove_fixtures.sql`.
- **One wipe, now (Jerry, 2026-11-03).** Tasks 27–29 ship to production mid-phase: `main` is fast-forwarded once Task 29's CI is green, an approved exception to "fast-forward at phase end". Jerry then runs `clear_all_data.sql` once and bootstraps himself as admin, and colleagues join for real during the phone test (Task 23). The demo league is retired: its PLAN exception is removed, and `supabase/demo_league.sql` is no longer used. At launch, people and admins stay; only play data is reset.
- **First admin:** after the wipe, Jerry taps "I'm new" and asks to join as Arpit. Then he runs `select private.bootstrap_admin('Arpit');` in the SQL Editor. It approves that pending request and sets `is_admin`, and it refuses if any admin already exists. It isn't callable from the app.
- Nobody can be approved before that, so the first person through the door can't become admin by accident.

### Plan changes this implies

- **Constraints and Stack (Auth):** "mapped to one `players` row through a PIN-verified claim" becomes "through an admin-approved join request or a PIN sign-in".
- **Task 26:**
  - drop `players.prod.sql` and `remove_fixtures.sql`;
  - launch = set the real reveal time, run `reset_test_data.sql` (play data only; the players who joined during testing, and their admin roles, stay), set `test_mode = 'false'`, share the link;
  - keep removing `--include-seed`;
  - the acceptance check becomes: no fixture names on production, no matches or ratings after the reset, and the reveal push fires.
- **Test mode:** the Switch player sheet keeps working for CI fixture players (PIN 0000). On production after the wipe, real players have their own PINs, so it does nothing useful. It goes away with `test_mode = 'false'` at launch.
- **Order:** these become new tasks run before Task 23, so the phone test covers sign-up.
  - 27: database, RPCs, pgTAP.
  - 28: screens, e2e.
  - 29: clear-all script and bootstrap, then fast-forward `main` (deploys); HUMAN: Jerry runs the wipe and the bootstrap.
  - Task 24's full-match e2e keeps using fixtures in CI.
- **Tests:** new AUTH-11+ / ADM-* cases in `TEST_CASES.md`, each P0 unless noted:
  - newcomer powerless (AUTH-06 style);
  - name uniqueness, case-insensitive;
  - non-admin refused (`NOT_ADMIN`);
  - last admin protected;
  - reset usable only from the asking session, expiring after 24 h, and signing out other sessions;
  - removed player hidden everywhere and signed out;
  - admin RPCs return no rating data (ANON);
  - the clear-all guard (TM-05 replacement).

## Left to the builder

- Exact copy, layout and icons within the design tokens.
- Whether `get_my_access` is a separate RPC or folded into the existing session bootstrap call.
- Rate-limiting `request_join` beyond "one pending request per session". The anonymous sign-in limit and the admin's eye are the backstop.
- Index and constraint names, migration split, and test file layout.
