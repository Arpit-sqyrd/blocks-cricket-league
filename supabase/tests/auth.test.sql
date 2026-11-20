-- Task 7: name + PIN sign-in. Sessions are simulated by switching request.jwt.claims.
-- Since Task 28 every player has a PIN from sign-up; a name without one can't be claimed.
begin;
create extension if not exists pgtap with schema extensions;

select plan(31);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-00000000aa71', 'authenticated', 'authenticated'),  -- phone
  ('00000000-0000-0000-0000-00000000aa72', 'authenticated', 'authenticated'),  -- laptop
  ('00000000-0000-0000-0000-00000000aa73', 'authenticated', 'authenticated'),  -- never claims
  ('00000000-0000-0000-0000-00000000aa74', 'authenticated', 'authenticated');  -- inactive player
insert into public.players (id, display_name, active, pin_hash) values
  ('00000000-0000-0000-0000-0000000007a1', 'T7 New', true, extensions.crypt('4821', extensions.gen_salt('bf', 8))),
  ('00000000-0000-0000-0000-0000000007a2', 'T7 Gone', false, null),
  ('00000000-0000-0000-0000-0000000007a3', 'T7 Blank', true, null);
insert into public.player_sessions (auth_uid, player_id) values
  ('00000000-0000-0000-0000-00000000aa74', '00000000-0000-0000-0000-0000000007a2');

select is(
  pg_get_function_result('public.list_players'::regproc),
  'TABLE(id uuid, display_name text, kind text, avatar_version integer)',
  'ANON-02 list_players returns no PIN hash'
);

set local role authenticated;

-- ---------------------------------------------------------------- an unclaimed session
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa73","role":"authenticated"}', true);
select throws_ok(
  'select * from public.list_players()', 'P0001', 'NOT_SIGNED_IN',
  'AUTH-01 a session that has not signed in cannot list players'
);
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a3', '4821') ->> 'error', 'BAD_PIN',
  'AUTH-02 a name with no PIN cannot be claimed'
);
select is(public.my_player_id(), null, 'AUTH-02 claiming a name with no PIN maps nothing');
select is(
  public.sign_in('T7 Gone', '4821') ->> 'error', 'BAD_PIN',
  'AUTH-07 an inactive player cannot log in by name'
);
select throws_ok(
  'select public.get_public_config()', 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from get_public_config'
);
select is(public.my_player_id(), null, 'AUTH-06 unclaimed session has no player');

-- ---------------------------------------------------------------- AUTH-03 the first device
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa71","role":"authenticated"}', true);
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a1', '4821'), '{"ok": true, "error": null, "tries_left": null}'::jsonb,
  'AUTH-03 the PIN chosen at sign-up signs in'
);
select is(
  public.my_player_id(), '00000000-0000-0000-0000-0000000007a1'::uuid,
  'AUTH-03 the session now maps to that player'
);
select is(
  (select count(*) from public.list_players()
    where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                           'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir')),
  12::bigint, 'AUTH-01 a signed-in player sees every fixture player'
);
select is_empty(
  $$ select 1 from public.list_players() where display_name = 'T7 Gone' $$,
  'AUTH-07 inactive players are not listed'
);
select ok(
  not (public.get_public_config() ? 'test_mode'),
  'T30 get_public_config no longer exposes test_mode (Switch player is gone)'
);
select is(
  (public.get_public_config() ->> 'min_players')::integer, 6, 'T30 get_public_config min_players is 6'
);
select isnt(
  public.get_public_config() ->> 'season0_reveal_at', null, 'T7 get_public_config reveal time'
);

reset role;
select ok(
  (select pin_hash like '$2%' and pin_hash <> '4821' from public.players
    where display_name = 'T7 New'),
  'AUTH-09 the PIN is stored as a bcrypt hash'
);
set local role authenticated;

-- ---------------------------------------------------------------- AUTH-03 / AUTH-08 second device
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa72","role":"authenticated"}', true);
select is((public.claim_player('00000000-0000-0000-0000-0000000007a1', '4821') ->> 'ok')::boolean, true, 'AUTH-03 the right PIN signs in');
select is(
  public.my_player_id(), '00000000-0000-0000-0000-0000000007a1'::uuid,
  'AUTH-08 the second session acts as the same player'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa71","role":"authenticated"}', true);
select is(
  public.my_player_id(), '00000000-0000-0000-0000-0000000007a1'::uuid,
  'AUTH-08 the first session still acts as that player'
);

-- ---------------------------------------------------------------- AUTH-04 / AUTH-05 wrong PINs
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa73","role":"authenticated"}', true);
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a1', '1111'), '{"ok": false, "error": "BAD_PIN", "tries_left": 4}'::jsonb,
  'AUTH-04 a wrong PIN returns BAD_PIN with tries left'
);
select is(public.my_player_id(), null, 'AUTH-04 a wrong PIN maps nothing');
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a1', '12a4') ->> 'error', 'BAD_PIN', 'T7 a malformed PIN is rejected'
);
select public.claim_player('00000000-0000-0000-0000-0000000007a1', '2222');
select public.claim_player('00000000-0000-0000-0000-0000000007a1', '3333');
select public.claim_player('00000000-0000-0000-0000-0000000007a1', '4444');
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a1', '5555'), '{"ok": false, "error": "BAD_PIN", "tries_left": 0}'::jsonb,
  'AUTH-05 the 5th wrong PIN leaves 0 tries'
);
select is(
  public.claim_player('00000000-0000-0000-0000-0000000007a1', '4821'), '{"ok": false, "error": "PIN_LOCKED", "tries_left": 0}'::jsonb,
  'AUTH-05 the 6th attempt is locked even with the right PIN'
);
select is(public.my_player_id(), null, 'AUTH-05 a locked attempt maps nothing');

reset role;
update public.pin_attempts set attempted_at = attempted_at - interval '61 minutes'
 where id = (select id from public.pin_attempts
              where player_id = '00000000-0000-0000-0000-0000000007a1' and not ok
              order by attempted_at limit 1);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa73","role":"authenticated"}', true);
select is(
  (public.claim_player('00000000-0000-0000-0000-0000000007a1', '4821') ->> 'ok')::boolean, true,
  'AUTH-05 succeeds once the oldest failure is over an hour old'
);

-- ---------------------------------------------------------------- AUTH-07 inactive players
select throws_ok(
  $$ select public.claim_player('00000000-0000-0000-0000-0000000007a2', '0000') $$,
  'P0001', 'NOT_ON_ROSTER', 'AUTH-07 an inactive player cannot be claimed'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa74","role":"authenticated"}', true);
select throws_ok(
  'select public.get_public_config()', 'P0001', 'NOT_ON_ROSTER',
  'AUTH-07 an inactive player''s session gets NOT_ON_ROSTER'
);

-- ---------------------------------------------------------------- AUTH-10 sign out
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa72","role":"authenticated"}', true);
select public.sign_out();
select is(public.my_player_id(), null, 'AUTH-10 sign_out unmaps the session');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000aa71","role":"authenticated"}', true);
select is(
  public.my_player_id(), '00000000-0000-0000-0000-0000000007a1'::uuid,
  'AUTH-10 other sessions of the player stay signed in'
);

-- ---------------------------------------------------------------- no session at all
reset role;
set local role anon;
select set_config('request.jwt.claims', '', true);
select throws_ok('select public.list_players()', '42501', null, 'T7 anon cannot list players');
select throws_ok(
  $$ select public.claim_player('00000000-0000-0000-0000-0000000007a1', '4821') $$,
  '42501', null, 'T7 anon cannot claim'
);

select * from finish();
rollback;
