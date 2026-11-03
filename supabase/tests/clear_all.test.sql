-- Task 29: the guarded clean start (private.clear_all_data(), run by supabase/clear_all_data.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- ---------------------------------------------------------------- some of everything
insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-000000002901', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000002902', 'authenticated', 'authenticated');
insert into public.player_sessions (auth_uid, player_id)
select '00000000-0000-0000-0000-000000002901', id from public.players where display_name = 'Aman';
insert into public.join_requests (auth_uid, display_name, pin_hash)
values ('00000000-0000-0000-0000-000000002902', 'Newcomer', 'x');
insert into public.pin_reset_requests (player_id, auth_uid, code_hash)
select id, '00000000-0000-0000-0000-000000002902', 'x' from public.players where display_name = 'Priya';
insert into public.pin_attempts (player_id, attempted_at, ok)
select id, now(), false from public.players where display_name = 'Isha';
insert into public.matches (proposed_by, starts_at, venue)
select id, now() + interval '1 day', 'Ground' from public.players where display_name = 'Aman';
insert into public.season0_ratings (rater_id, ratee_id, skill, tier)
select a.id, b.id, 'bat', 3 from public.players a, public.players b
 where a.display_name = 'Aman' and b.display_name = 'Priya';
create temp table config_before on commit drop as select * from public.app_config;

-- ---------------------------------------------------------------- refuses outside test mode
update public.app_config set value = 'false' where key = 'test_mode';
select throws_ok('select private.clear_all_data()', 'P0001', 'RESET_REFUSED', 'TM-05 refuses unless test_mode is true');
select ok(
  (select count(*) from public.players) >= 12 and (select count(*) from public.join_requests) = 1,
  'TM-05 a refusal deletes nothing'
);
update public.app_config set value = 'true' where key = 'test_mode';

-- ---------------------------------------------------------------- clears everything but settings
select lives_ok('select private.clear_all_data()', 'TM-05 runs in test mode');
select is((select count(*) from public.players), 0::bigint, 'TM-05 no players remain');
select is((select count(*) from public.player_sessions), 0::bigint, 'TM-05 no sessions remain');
select is(
  (select count(*) from public.join_requests) + (select count(*) from public.pin_reset_requests),
  0::bigint, 'TM-05 no join or reset requests remain'
);
select is((select count(*) from public.pin_attempts), 0::bigint, 'TM-05 no PIN attempts remain');
select is(
  (select count(*) from public.matches) + (select count(*) from public.season0_ratings),
  0::bigint, 'TM-05 no play data remains'
);
select is(
  (select count(*) from (
     (select key, value from public.app_config except select key, value from config_before)
     union all
     (select key, value from config_before except select key, value from public.app_config)) d),
  0::bigint, 'TM-05 app_config is unchanged'
);

select * from finish();
rollback;
