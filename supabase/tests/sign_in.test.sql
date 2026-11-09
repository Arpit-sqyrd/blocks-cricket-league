-- Task 34: Log in by name (sign_in) and Forgot PIN by name. Fixture players have PIN 0000.
-- Sessions are simulated by switching request.jwt.claims.
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-0000000034a1', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000034a2', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000034a3', 'authenticated', 'authenticated');
create temp table ids on commit drop as select display_name as name, id from public.players;
grant select on ids to authenticated;

set local role authenticated;

-- ---------------------------------------------------------------- AUTH-26 log in by name
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000034a1","role":"authenticated"}', true);
select is(
  public.sign_in('Nobody Here', '0000'), '{"ok": false, "error": "BAD_PIN", "tries_left": null}'::jsonb,
  'AUTH-26 a name nobody has gets BAD_PIN with no tries count'
);
select is(
  public.sign_in('Rohan', '1234'), '{"ok": false, "error": "BAD_PIN", "tries_left": null}'::jsonb,
  'AUTH-26 a wrong PIN gets exactly the same answer'
);
select is(public.my_player_id(), null, 'AUTH-26 neither signs the session in');
select is(
  public.sign_in('  rOHAN ', '0000') ->> 'ok', 'true',
  'AUTH-26 the right PIN signs in, matching the name ignoring case and spaces'
);
select is(public.my_player_id(), (select id from ids where name = 'Rohan'), 'AUTH-26 the session is Rohan');
select isnt(
  (select count(*) from public.list_players()), 0::bigint,
  'AUTH-01 once signed in, the roster is readable'
);

-- ---------------------------------------------------------------- AUTH-27 the same lockout
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000034a2","role":"authenticated"}', true);
select public.sign_in('Meera', '9999') from generate_series(1, 5);
select is(
  public.sign_in('Meera', '0000') ->> 'error', 'PIN_LOCKED',
  'AUTH-27 after 5 wrong PINs even the right one is locked out'
);
select is(public.my_player_id(), null, 'AUTH-27 and the session stays signed out');
select is(
  public.claim_player((select id from ids where name = 'Meera'), '0000') ->> 'error', 'PIN_LOCKED',
  'AUTH-27 the lockout is the one claim_player uses'
);

-- ---------------------------------------------------------------- AUTH-28 Forgot PIN by name
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000034a3","role":"authenticated"}', true);
create temp table rq on commit drop as select public.request_pin_reset_by_name(' kabir') as r;
select ok((select r ->> 'code' from rq) ~ '^[0-9]{6}$', 'AUTH-28 Forgot PIN by name gives a 6-digit code');
select is(
  (select (r ->> 'player_id')::uuid from rq), (select id from ids where name = 'Kabir'),
  'AUTH-28 and says whose reset it is'
);
select is((select r ->> 'display_name' from rq), 'Kabir', 'AUTH-28 with the name as stored');
select is(public.get_my_access() -> 'reset' ->> 'state', 'pending', 'AUTH-28 the request is pending');
select throws_ok(
  $$ select public.request_pin_reset_by_name('Nobody Here') $$, 'P0001', 'NOT_ON_ROSTER',
  'AUTH-28 an unknown name is refused'
);

select * from finish();
rollback;
