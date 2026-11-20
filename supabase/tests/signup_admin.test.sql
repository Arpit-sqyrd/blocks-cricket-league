-- Task 27: self sign-up, admins, PIN reset, removing players. Sessions are simulated by switching
-- request.jwt.claims; values the app would hold (request ids, reset codes) are kept in t.* settings.
begin;
create extension if not exists pgtap with schema extensions;

select plan(63);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role)
select ('00000000-0000-0000-0000-0000000027' || n)::uuid, 'authenticated', 'authenticated'
  from unnest(array['01','02','03','04','05','06','07','08','09','10','11']) n;
-- 01 admin (Aman) · 02 newcomer Rahul · 03 second newcomer · 04/05 Sachin's two devices
-- 06 reset asker X · 07 other browser Y · 08 Rohan · 09 newcomer Tanvi · 10 newcomer Zed · 11 spare
update public.players set is_admin = true where display_name = 'Aman';
insert into public.player_sessions (auth_uid, player_id)
select ('00000000-0000-0000-0000-0000000027' || s.n)::uuid, p.id
  from (values ('01', 'Aman'), ('04', 'Sachin'), ('05', 'Sachin'), ('08', 'Rohan')) s (n, name)
  join public.players p on p.display_name = s.name;
select set_config('t.' || lower(display_name), id::text, true)
  from public.players where display_name in ('Aman', 'Sachin', 'Rohan', 'Kabir', 'Meera', 'Neha', 'Dev');

select is(
  pg_get_function_result('public.admin_list_players'::regproc),
  'TABLE(id uuid, display_name text, is_admin boolean, active boolean, kind text, avatar_version integer)',
  'ANON-09 admin_list_players carries no rating data'
);
select ok(
  pg_get_function_result('public.get_my_access'::regproc) = 'jsonb'
  and pg_get_function_result('public.admin_list_requests'::regproc) = 'jsonb',
  'ANON-09 get_my_access and admin_list_requests return jsonb built from names and times only'
);

set local role authenticated;

-- ---------------------------------------------------------------- AUTH-11 a request is not a player
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002702","role":"authenticated"}', true);
select lives_ok($$ select public.request_join('Rahul', '4821') $$, 'AUTH-11 a newcomer can request to join');
select is(public.get_my_access() ->> 'state', 'pending', 'AUTH-11 the newcomer is pending');
select throws_ok('select public.get_leaderboard()', 'P0001', 'NOT_SIGNED_IN', 'AUTH-11 a pending newcomer cannot read rankings');
select throws_ok(
  $$ select public.join_match('00000000-0000-4000-8000-000000000001') $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-11 a pending newcomer cannot join a match'
);
select throws_ok('select * from public.list_players()', 'P0001', 'NOT_SIGNED_IN', 'AUTH-11 a pending newcomer cannot list players');
select is((select count(*) from public.join_requests), 0::bigint, 'ANON-09 join_requests are unreadable to clients');

reset role;
select is(
  (select count(*) from public.notification_outbox
    where kind = 'join_request' and payload ->> 'display_name' = 'Rahul'
      and player_id = current_setting('t.aman')::uuid),
  1::bigint, 'AUTH-11 every admin is told about the request'
);
set local role authenticated;

-- ---------------------------------------------------------------- AUTH-12 names
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002703","role":"authenticated"}', true);
select throws_ok($$ select public.request_join('sachin', '1111') $$, 'P0001', 'NAME_TAKEN', 'AUTH-12 a player''s name is taken, ignoring case');
select throws_ok($$ select public.request_join('  rahul ', '1111') $$, 'P0001', 'NAME_TAKEN', 'AUTH-12 a pending request''s name is taken');
select throws_ok($$ select public.request_join('A', '1111') $$, 'P0001', 'NAME_INVALID', 'AUTH-12 one letter is too short');
select throws_ok($$ select public.request_join(repeat('a', 21), '1111') $$, 'P0001', 'NAME_INVALID', 'AUTH-12 21 letters is too long');
select throws_ok($$ select public.request_join('R2D2', '1111') $$, 'P0001', 'NAME_INVALID', 'AUTH-12 digits are not allowed');

-- ---------------------------------------------------------------- AUTH-13 one pending request per session
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002702","role":"authenticated"}', true);
select throws_ok($$ select public.request_join('Rahul Two', '4821') $$, 'P0001', 'REQUEST_PENDING', 'AUTH-13 a second request from the same session is refused');

-- ---------------------------------------------------------------- AUTH-16 admin RPCs refuse non-admins
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002708","role":"authenticated"}', true);
select throws_ok('select public.admin_list_requests()', 'P0001', 'NOT_ADMIN', 'AUTH-16 a player who isn''t an admin cannot list requests');
select throws_ok(
  $$ select public.admin_set_admin(current_setting('t.rohan')::uuid, true) $$, 'P0001', 'NOT_ADMIN',
  'AUTH-16 a player cannot make themselves admin'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002702","role":"authenticated"}', true);
select throws_ok('select public.admin_list_players()', 'P0001', 'NOT_SIGNED_IN', 'AUTH-16 a newcomer cannot use admin RPCs');

-- ---------------------------------------------------------------- AUTH-14 approval
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select is(public.admin_list_requests() -> 'joins' -> 0 ->> 'display_name', 'Rahul', 'AUTH-14 the admin sees the pending request');
select set_config('t.rahul_req', public.admin_list_requests() -> 'joins' -> 0 ->> 'id', true);
select lives_ok($$ select public.admin_decide_join(current_setting('t.rahul_req')::uuid, true) $$, 'AUTH-14 the admin approves it');
select throws_ok(
  $$ select public.admin_decide_join(current_setting('t.rahul_req')::uuid, false) $$, 'P0001', 'REQUEST_NOT_FOUND',
  'AUTH-14 a decided request cannot be decided again'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002702","role":"authenticated"}', true);
select is(
  public.get_my_access() - 'reset',
  '{"state": "player", "display_name": "Rahul", "is_admin": false, "kind": "player", "played": 0}'::jsonb,
  'AUTH-14 the asking session is now signed in as Rahul'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002703","role":"authenticated"}', true);
select is(
  public.sign_in('rahul', '4821') ->> 'ok', 'true',
  'AUTH-14 Rahul can sign in elsewhere with the PIN chosen at sign-up'
);
reset role;
select is(
  (select approved_by from public.players where display_name = 'Rahul'), current_setting('t.aman')::uuid,
  'AUTH-14 the approving admin is recorded'
);
set local role authenticated;

-- ---------------------------------------------------------------- AUTH-15 rejection
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002709","role":"authenticated"}', true);
select public.request_join('Tanvi', '1234');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select lives_ok(
  $$ select public.admin_decide_join((public.admin_list_requests() -> 'joins' -> 0 ->> 'id')::uuid, false) $$,
  'AUTH-15 the admin rejects Tanvi'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002709","role":"authenticated"}', true);
select is(public.get_my_access() ->> 'state', 'rejected', 'AUTH-15 Tanvi is told once');
select public.acknowledge_access();
select is(public.get_my_access() ->> 'state', 'none', 'AUTH-15 after acknowledging, back to none');
select lives_ok($$ select public.request_join('Tanvi', '1234') $$, 'AUTH-15 the rejected name is free again');
select public.cancel_join_request();
select is(public.get_my_access() ->> 'state', 'none', 'AUTH-13 cancelling a request frees the session');

-- ---------------------------------------------------------------- AUTH-17 admins and the last admin
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select lives_ok($$ select public.admin_set_admin(current_setting('t.rohan')::uuid, true) $$, 'AUTH-17 an admin makes Rohan admin');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002708","role":"authenticated"}', true);
select lives_ok($$ select public.admin_set_admin(current_setting('t.aman')::uuid, false) $$, 'AUTH-17 Rohan removes Aman''s admin role');
select throws_ok(
  $$ select public.admin_set_admin(current_setting('t.rohan')::uuid, false) $$, 'P0001', 'LAST_ADMIN',
  'AUTH-17 the last admin cannot drop their own role'
);
select throws_ok(
  $$ select public.admin_set_active(current_setting('t.rohan')::uuid, false) $$, 'P0001', 'LAST_ADMIN',
  'AUTH-17 the last admin cannot remove themselves'
);
select lives_ok($$ select public.admin_set_admin(current_setting('t.aman')::uuid, true) $$, 'AUTH-17 Rohan makes Aman admin again');

-- ---------------------------------------------------------------- AUTH-18 bootstrap
select throws_ok($$ select private.bootstrap_admin('Zed') $$, '42501', null, 'AUTH-18 the app cannot call bootstrap_admin');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002710","role":"authenticated"}', true);
select public.request_join('Zed', '9999');
reset role;
select throws_ok($$ select private.bootstrap_admin('Zed') $$, 'P0001', 'ADMIN_EXISTS', 'AUTH-18 bootstrap refuses while an admin exists');
update public.players set is_admin = false;
select ok(private.bootstrap_admin('zed') is not null, 'AUTH-18 with no admin, bootstrap approves the request');
select ok(
  (select is_admin from public.players where display_name = 'Zed')
  and exists (select 1 from public.player_sessions ps join public.players p on p.id = ps.player_id
               where p.display_name = 'Zed' and ps.auth_uid = '00000000-0000-0000-0000-000000002710'),
  'AUTH-18 Zed is admin and signed in on the asking session'
);
update public.players set is_admin = true where display_name = 'Aman';
set local role authenticated;

-- ---------------------------------------------------------------- AUTH-19 / AUTH-21 reset bound to asker or code
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select ok(
  set_config('t.code', public.request_pin_reset(current_setting('t.sachin')::uuid) ->> 'code', true) ~ '^[0-9]{6}$',
  'AUTH-19 asking for a reset returns a 6-digit code'
);
select is((select count(*) from public.pin_reset_requests), 0::bigint, 'ANON-09 pin_reset_requests are unreadable to clients');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select lives_ok(
  $$ select public.admin_decide_reset((public.admin_list_requests() -> 'resets' -> 0 ->> 'id')::uuid, true) $$,
  'AUTH-19 the admin approves the reset'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002707","role":"authenticated"}', true);
select is(
  public.set_new_pin(current_setting('t.sachin')::uuid, '5555') ->> 'error', 'BAD_CODE',
  'AUTH-19 another browser needs the code'
);
select is(
  public.set_new_pin(current_setting('t.sachin')::uuid, '5555',
                     case when current_setting('t.code') = '111111' then '222222' else '111111' end) ->> 'error',
  'BAD_CODE', 'AUTH-19 a wrong code is refused'
);
select is(
  public.set_new_pin(current_setting('t.sachin')::uuid, '5555', current_setting('t.code')) ->> 'ok', 'true',
  'AUTH-19 the right code sets the new PIN'
);
select is(public.get_my_access() ->> 'display_name', 'Sachin', 'AUTH-21 the finishing browser is signed in as Sachin');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002704","role":"authenticated"}', true);
select is(public.get_my_access() ->> 'state', 'none', 'AUTH-21 Sachin''s other devices are signed out');
select is(
  public.claim_player(current_setting('t.sachin')::uuid, '0000') ->> 'error', 'BAD_PIN', 'AUTH-21 the old PIN no longer works'
);
select is(
  public.claim_player(current_setting('t.sachin')::uuid, '5555') ->> 'ok', 'true', 'AUTH-21 the new PIN works'
);

-- The asker needs no code; five wrong codes cancel a request.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select public.request_pin_reset(current_setting('t.kabir')::uuid);
select set_config('t.code', public.request_pin_reset(current_setting('t.meera')::uuid) ->> 'code', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select public.admin_decide_reset((r ->> 'id')::uuid, true)
  from jsonb_array_elements(public.admin_list_requests() -> 'resets') r;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select is(
  public.set_new_pin(current_setting('t.kabir')::uuid, '6666') ->> 'ok', 'true', 'AUTH-19 the asking browser finishes without a code'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002707","role":"authenticated"}', true);
do $$
begin
  for i in 1..5 loop
    perform public.set_new_pin(current_setting('t.meera')::uuid, '7777',
      case when current_setting('t.code') = '111111' then '222222' else '111111' end);
  end loop;
end $$;
select throws_ok(
  $$ select public.set_new_pin(current_setting('t.meera')::uuid, '7777', current_setting('t.code')) $$,
  'P0001', 'RESET_NOT_APPROVED', 'AUTH-19 five wrong codes cancel the request'
);

-- ---------------------------------------------------------------- AUTH-20 approval required, and it expires
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select public.request_pin_reset(current_setting('t.neha')::uuid);
select throws_ok(
  $$ select public.set_new_pin(current_setting('t.neha')::uuid, '8888') $$, 'P0001', 'RESET_NOT_APPROVED',
  'AUTH-20 a reset needs approval first'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select public.admin_decide_reset((public.admin_list_requests() -> 'resets' -> 0 ->> 'id')::uuid, false);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select is(public.get_my_access() -> 'reset' ->> 'state', 'rejected', 'AUTH-20 the asker sees the rejection');
select throws_ok(
  $$ select public.set_new_pin(current_setting('t.neha')::uuid, '8888') $$, 'P0001', 'RESET_NOT_APPROVED',
  'AUTH-20 a rejected reset cannot be used'
);
select public.acknowledge_access();
select public.request_pin_reset(current_setting('t.neha')::uuid);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select public.admin_decide_reset((public.admin_list_requests() -> 'resets' -> 0 ->> 'id')::uuid, true);
reset role;
update public.pin_reset_requests set decided_at = now() - interval '25 hours'
 where player_id = current_setting('t.neha')::uuid and status = 'approved';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select throws_ok(
  $$ select public.set_new_pin(current_setting('t.neha')::uuid, '8888') $$, 'P0001', 'RESET_NOT_APPROVED',
  'AUTH-20 an approval expires after 24 hours'
);
select is(public.get_my_access() -> 'reset' ->> 'state', 'expired', 'AUTH-20 the asker sees it expired');

-- ---------------------------------------------------------------- AUTH-22 remove and bring back
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select lives_ok($$ select public.admin_set_active(current_setting('t.kabir')::uuid, false) $$, 'AUTH-22 an admin removes Kabir');
select is_empty($$ select 1 from public.list_players() where display_name = 'Kabir' $$, 'AUTH-22 Kabir is no longer listed');
select ok(
  exists (select 1 from public.admin_list_players() where display_name = 'Kabir' and not active),
  'AUTH-22 admins still see a removed player, so they can bring them back'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002706","role":"authenticated"}', true);
select is(public.get_my_access() ->> 'state', 'none', 'AUTH-22 Kabir''s session is signed out');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002711","role":"authenticated"}', true);
select throws_ok($$ select public.request_join('kabir', '1111') $$, 'P0001', 'NAME_TAKEN', 'AUTH-22 a removed player''s name stays taken');
reset role;
insert into public.matches (proposed_by, starts_at, venue)
values (current_setting('t.dev')::uuid, now() + interval '1 day', 'Box');
insert into public.match_participants (match_id, player_id)
select id, current_setting('t.dev')::uuid from public.matches where venue = 'Box';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000002701","role":"authenticated"}', true);
select throws_ok(
  $$ select public.admin_set_active(current_setting('t.dev')::uuid, false) $$, 'P0001', 'PLAYER_IN_MATCH',
  'AUTH-22 a player in an open match cannot be removed'
);
select lives_ok($$ select public.admin_set_active(current_setting('t.kabir')::uuid, true) $$, 'AUTH-22 an admin brings Kabir back');
select ok(exists (select 1 from public.list_players() where display_name = 'Kabir'), 'AUTH-22 Kabir is listed again');

select * from finish();
rollback;
