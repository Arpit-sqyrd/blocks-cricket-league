-- S0: Season 0 rating (Task 11). Sessions are simulated by switching request.jwt.claims.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- ---------------------------------------------------------------- fixtures (as postgres)
-- Season 0 is open: the reveal is a week away whatever date CI runs on.
update public.app_config set value = (now() + interval '7 days')::text where key = 'season0_reveal_at';

insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-00000000ab01', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-00000000ab02', 'authenticated', 'authenticated');
insert into public.player_sessions (auth_uid, player_id)
select '00000000-0000-0000-0000-00000000ab01', id from public.players where display_name = 'Sachin';
insert into public.player_sessions (auth_uid, player_id)
select '00000000-0000-0000-0000-00000000ab02', id from public.players where display_name = 'Priya';

-- Player ids come from the caller's own queue: a signed-in session can't read players.
select is(
  pg_get_function_result('public.get_season0_queue(public.skill)'::regprocedure),
  'TABLE(player_id uuid, display_name text, tier smallint, answered boolean)',
  'ANON-07 get_season0_queue returns only names and the caller''s own answer');

set local role authenticated;

-- ---------------------------------------------------------------- as Sachin
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ab01","role":"authenticated"}', true);

select is((select count(*) from public.get_season0_queue('bat')), 11::bigint,
  'S0-01 the queue lists the 11 other players');
select is((select count(*) from public.get_season0_queue('bat') where display_name = 'Sachin'),
  0::bigint, 'S0-01 the queue never lists the caller');
select is((select array_agg(player_id) from public.get_season0_queue('bat')),
          (select array_agg(player_id) from public.get_season0_queue('bat')),
  'S0-01 the order is the same every time for one rater');
create temp table sachin_order on commit drop as
  select array_agg(display_name) filter (where display_name <> 'Priya') as names
    from public.get_season0_queue('bat');

select lives_ok(
  $$ select public.submit_season0((select player_id from public.get_season0_queue('bat') where display_name = 'Aman'), 'bat', 3::smallint) $$,
  'S0-02 save tier 3');
select lives_ok(
  $$ select public.submit_season0((select player_id from public.get_season0_queue('bat') where display_name = 'Kabir'), 'bat', null) $$,
  'S0-02 save "not sure"');
select results_eq(
  $$ select display_name, tier, answered from public.get_season0_queue('bat')
      where display_name in ('Aman', 'Kabir', 'Neha') order by display_name $$,
  $$ values ('Aman', 3::smallint, true), ('Kabir', null::smallint, true),
            ('Neha', null::smallint, false) $$,
  'S0-02 the queue shows a tier, "not sure" and unanswered apart');
select lives_ok(
  $$ select public.submit_season0((select player_id from public.get_season0_queue('bat') where display_name = 'Aman'), 'bat', 4::smallint) $$,
  'S0-02 changing an answer');
select is((select tier from public.get_season0_queue('bat') where display_name = 'Aman'),
  4::smallint, 'S0-02 a changed answer replaces the old one');
select throws_ok(
  $$ select public.submit_season0(public.my_player_id(), 'bat', 3::smallint) $$,
  'P0001', 'SELF_RATING', 'S0-03 self-rating rejected');

-- ---------------------------------------------------------------- as Priya
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ab02","role":"authenticated"}', true);

select is((select answered from public.get_season0_queue('bat') where display_name = 'Aman'),
  false, 'ANON-07 another rater''s answers never show in your queue');
select isnt(
  (select array_agg(display_name) filter (where display_name <> 'Sachin')
     from public.get_season0_queue('bat')),
  (select names from sachin_order),
  'S0-01 a different rater gets a different order');

-- ---------------------------------------------------------------- after the reveal
reset role;
select is((select count(*) from public.season0_ratings where tier is null), 1::bigint,
  'S0-02 "not sure" is stored as NULL, not a number');
update public.app_config set value = (now() - interval '1 minute')::text where key = 'season0_reveal_at';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ab01","role":"authenticated"}', true);

select throws_ok(
  $$ select public.submit_season0((select player_id from public.get_season0_queue('bat') where display_name = 'Aman'), 'bat', 1::smallint) $$,
  'P0001', 'RATING_WINDOW_CLOSED', 'S0-04 locked after the reveal');
select is((select tier from public.get_season0_queue('bat') where display_name = 'Aman'),
  4::smallint, 'S0-04 existing tiers unchanged');

-- ---------------------------------------------------------------- as anon
reset role;
set local role anon;
select throws_ok(
  $$ select public.submit_season0((select player_id from public.get_season0_queue('bat') where display_name = 'Aman'), 'bat', 3::smallint) $$,
  '42501', null, 'ANON-05 anon cannot submit Season 0');

select * from finish();
rollback;
