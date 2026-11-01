-- ANON: individual ratings, votes and identities never reach a client (Task 6).
-- Every table gets a row first, so "zero visible rows" means hidden, not empty.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-00000000aa01', 'authenticated', 'authenticated');

insert into public.players (id, display_name, pin_hash) values
  ('00000000-0000-0000-0000-0000000000c1', 'Anon Me', 'x'),
  ('00000000-0000-0000-0000-0000000000c2', 'Anon Other', 'x');
insert into public.player_sessions (auth_uid, player_id) values
  ('00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-0000000000c1');
insert into public.pin_attempts (player_id, ok) values ('00000000-0000-0000-0000-0000000000c2', false);

insert into public.matches (id, proposed_by, starts_at, venue) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', now(), 'Ground');
insert into public.match_participants (match_id, player_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2');
insert into public.matchup_options (id, match_id, player_1, player_2, source) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1',
   '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2', 'suggested');
insert into public.matchup_votes (match_id, voter_id, option_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2',
   '00000000-0000-0000-0000-0000000000e1');
insert into public.trades (match_id, proposed_by, give_player, get_player) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1',
   '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2');

insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2',
   '00000000-0000-0000-0000-0000000000c1', 'bat', 6);
insert into public.rating_progress (match_id, rater_id, ratee_id) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c2',
   '00000000-0000-0000-0000-0000000000c1');
insert into public.season0_ratings (rater_id, ratee_id, skill, tier) values
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c1', 'bat', 3);
insert into public.skill_ratings (player_id, skill, rating) values
  ('00000000-0000-0000-0000-0000000000c1', 'bat', 6.5);
insert into public.match_skill_scores (match_id, player_id, skill, score, raters) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1', 'bat', 6, 1);
insert into public.leaderboard_snapshots (snapshot_at, player_id, overall) values
  (now(), '00000000-0000-0000-0000-0000000000c1', 6.5);
insert into public.push_subscriptions (player_id, endpoint, p256dh, auth) values
  ('00000000-0000-0000-0000-0000000000c1', 'https://push.example/me', 'k', 'a'),
  ('00000000-0000-0000-0000-0000000000c2', 'https://push.example/other', 'k', 'a');
insert into public.notification_outbox (player_id, kind) values
  ('00000000-0000-0000-0000-0000000000c2', 'match_proposed');

-- ---------------------------------------------------------------- catalogue checks
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'ANON-03 every public table has RLS enabled'
);
select is_empty(
  $$ select distinct view_name from information_schema.view_table_usage
      where view_schema = 'public'
        and table_name in ('match_ratings', 'season0_ratings', 'matchup_votes', 'rating_progress',
                           'player_sessions', 'pin_attempts', 'match_skill_scores') $$,
  'ANON-04 no public view reads raw rating, vote or identity tables'
);

-- ---------------------------------------------------------------- as a signed-in player
set local role authenticated;
select set_config(
  'request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa01","role":"authenticated"}', true
);

select is((select count(*) from public.match_ratings), 0::bigint, 'ANON-01 match_ratings hidden');
select is((select count(*) from public.season0_ratings), 0::bigint, 'ANON-01 season0_ratings hidden');
select is((select count(*) from public.matchup_votes), 0::bigint, 'ANON-01 matchup_votes hidden');
select is((select count(*) from public.players), 0::bigint, 'ANON-02 players (pin_hash) hidden');
select is((select count(*) from public.player_sessions), 0::bigint, 'ANON-02 player_sessions hidden');
select is((select count(*) from public.pin_attempts), 0::bigint, 'ANON-02 pin_attempts hidden');
select is((select count(*) from public.rating_progress), 0::bigint, 'ANON-02 rating_progress hidden');
select is((select count(*) from public.app_config), 0::bigint, 'ANON-02 app_config hidden');
select is((select count(*) from public.match_skill_scores), 0::bigint, 'ANON-06 per-match scores hidden');
select is(
  (select count(*) from public.leaderboard_snapshots), 0::bigint,
  'ANON-02 leaderboard_snapshots only via RPC'
);
select is(
  (select count(*) from public.notification_outbox), 0::bigint, 'ANON-02 notification_outbox hidden'
);
select throws_ok(
  $$ insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
     ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000c1',
      '00000000-0000-0000-0000-0000000000c2', 'bowl', 9) $$,
  '42501', null, 'ANON-01 clients cannot write ratings directly'
);

select is((select count(*) from public.matches), 1::bigint, 'T6 policy: matches readable');
select is((select count(*) from public.skill_ratings), 1::bigint, 'T6 policy: skill_ratings readable');
select results_eq(
  'select endpoint from public.push_subscriptions',
  array['https://push.example/me'],
  'T6 policy: a player sees only their own push subscription'
);
select is(
  public.my_player_id(), '00000000-0000-0000-0000-0000000000c1'::uuid,
  'T6 policy: my_player_id() returns the caller''s own player'
);

select throws_ok('select public.tick()', '42501', null, 'ANON-05 tick() not executable');
select throws_ok(
  'select public.recompute_ratings()', '42501', null, 'ANON-05 recompute_ratings() not executable'
);
select throws_ok(
  'select private.current_player_id()', '42501', null, 'ANON-05 private schema unreachable'
);
select throws_ok(
  'select * from private.match_scores_raw(6.5, 10)', '42501', null,
  'ANON-05 per-match scores (private.match_scores_raw) not executable'
);

-- A session that has not claimed a player has no identity.
select set_config(
  'request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa99","role":"authenticated"}', true
);
select is(public.my_player_id(), null, 'AUTH-06 unclaimed session has no player');

-- ---------------------------------------------------------------- as anon (no session)
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
select is((select count(*) from public.matches), 0::bigint, 'T6 policy: anon sees no matches');
select throws_ok('select public.my_player_id()', '42501', null, 'T6 policy: anon cannot call my_player_id()');

select * from finish();
rollback;
