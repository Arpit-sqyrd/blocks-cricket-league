-- OFF: the ratings switch (Task 41, Phase 6g). Ratings are switched off inside this transaction
-- (CI turns them on for the other suites). Sessions: auth uid = md5(name).
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Rohan', 'Kabir');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Rohan', 'Kabir');

create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;

update public.app_config set value = 'false' where key = 'ratings_enabled';

-- Yesterday's match: Aman, Priya, Isha and Rohan played; nobody has rated yet, so Aman is pending
-- whenever ratings are on.
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at)
values ('00000000-0000-0000-0000-00000000f001', pg_temp.pid('Aman'), now() - interval '1 day', 'Off ground',
        'over', pg_temp.pid('Aman'), pg_temp.pid('Priya'), now() - interval '1 day', now() - interval '20 hours');
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-00000000f001', pg_temp.pid(n), t
  from (values ('Aman', 'A'), ('Priya', 'B'), ('Isha', 'A'), ('Rohan', 'B')) v(n, t);

-- ---------------------------------------------------------------- OFF-01
select pg_temp.act_as('Aman');
select is(public.get_public_config() ->> 'ratings_enabled', 'false',
  'OFF-01 get_public_config says ratings are off');

-- ---------------------------------------------------------------- OFF-02, OFF-06
select ok(exists (select 1 from private.pending_rating_raw(pg_temp.pid('Aman'), null)),
  'OFF-02 setup: the data has a pending rating for Aman');
select is(public.get_pending_rating(), null, 'OFF-02 ratings off: nobody is pending');
select ok(not private.is_pending(pg_temp.pid('Aman'), null),
  'OFF-06 ratings off: is_pending is false, so no stale rankings and no gate');
update public.app_config set value = 'true' where key = 'ratings_enabled';
select isnt(public.get_pending_rating(), null, 'OFF-02 turning ratings on brings the pending rating back');
update public.app_config set value = 'false' where key = 'ratings_enabled';

-- ---------------------------------------------------------------- OFF-03
select throws_ok(
  $$ select public.submit_match_ratings('00000000-0000-0000-0000-00000000f001', pg_temp.pid('Priya'),
       '{"bat": 7, "bowl": 6, "field": 8}'::jsonb) $$,
  'P0001', 'RATINGS_OFF', 'OFF-03 post-match ratings are refused while off');
select throws_ok(
  $$ select public.submit_season0(pg_temp.pid('Priya'), 'bat', 3::smallint) $$,
  'P0001', 'RATINGS_OFF', 'OFF-03 Season 0 is refused while off');

-- ---------------------------------------------------------------- OFF-05
update public.app_config set value = 'hard' where key = 'rating_gate';
insert into public.app_config (key, value) values ('rating_gate', 'hard') on conflict (key) do nothing;
insert into public.matches (id, proposed_by, starts_at, venue)
values ('00000000-0000-0000-0000-00000000f002', pg_temp.pid('Kabir'), now() + interval '1 day', 'Off ground');
select lives_ok($$ select public.join_match('00000000-0000-0000-0000-00000000f002') $$,
  'OFF-05 a player with an unrated match joins under the hard gate while ratings are off');

-- ---------------------------------------------------------------- OFF-04
-- An over match 49h old, the reveal time passed and not yet computed.
update public.matches set over_at = now() - interval '49 hours'
 where id = '00000000-0000-0000-0000-00000000f001';
update public.app_config set value = (now() - interval '1 hour')::text where key = 'season0_reveal_at';
delete from public.app_config where key = 'season0_computed_at';
create temp table before_tick on commit drop as
  select (select count(*) from public.notification_outbox) as pushes,
         (select count(*) from public.leaderboard_snapshots) as snapshots;
select public.tick();
select is((select status::text from public.matches where id = '00000000-0000-0000-0000-00000000f001'),
  'closed', 'OFF-04 tick still closes matches 48h after they end');
select ok(not exists (select 1 from public.app_config where key = 'season0_computed_at'),
  'OFF-04 no Season 0 reveal while off');
select is((select count(*) from public.leaderboard_snapshots), (select snapshots from before_tick),
  'OFF-04 no recompute while off');
select is((select count(*) from public.notification_outbox), (select pushes from before_tick),
  'OFF-04 no rating pushes while off');

select * from finish();
rollback;
