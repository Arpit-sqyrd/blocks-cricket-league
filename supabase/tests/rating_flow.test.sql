-- RATE: post-match rating and the rating gate (Task 18). Sessions: auth uid = md5(name).
-- Match days are explicit IST dates (pg_temp.day(n) = n days ago, 6 PM IST) so the test never
-- depends on what time CI runs.
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                        'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                        'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir');
create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create temp table ids on commit drop as select display_name as name, id from public.players;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
create function pg_temp.day(p_days_ago int, p_hour int default 18) returns timestamptz language sql stable as $$
  select (((now() at time zone 'Asia/Kolkata')::date - p_days_ago) + make_time(p_hour, 0, 0)) at time zone 'Asia/Kolkata'
$$;
-- A played match with this roster and status; over an hour after it started.
create function pg_temp.played(p_names text[], p_status public.match_status, p_starts timestamptz)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.matches (proposed_by, starts_at, venue, status, started_at, over_at)
  values (pg_temp.pid(p_names[1]), p_starts, 'Box', p_status, p_starts,
          case when p_status in ('over', 'closed') then p_starts + interval '1 hour' end)
  returning id into v;
  insert into public.match_participants (match_id, player_id, team)
  select v, pg_temp.pid(n), case when i % 2 = 1 then 'A' else 'B' end
    from unnest(p_names) with ordinality u(n, i);
  return v;
end $$;
-- Mark every teammate answered by these raters in this match.
create function pg_temp.answer_all(p_match uuid, p_raters text[]) returns void language sql as $$
  insert into public.rating_progress (match_id, rater_id, ratee_id)
  select p_match, pg_temp.pid(r), mp.player_id
    from unnest(p_raters) r join public.match_participants mp
      on mp.match_id = p_match and mp.left_at is null and mp.player_id <> pg_temp.pid(r)
  on conflict do nothing
$$;
create temp table g (k text primary key, id uuid) on commit drop;
grant select on g, ids to authenticated;

insert into g values ('a1', pg_temp.played(array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram', 'Arjun'], 'over', pg_temp.day(3)));
insert into g values ('later_today', pg_temp.played(array['Aman', 'Dev'], 'proposed', pg_temp.day(3, 21)));
insert into g values ('tomorrow', pg_temp.played(array['Kabir'], 'proposed', now() + interval '1 day'));
-- An older snapshot, so a recompute later gives a newer one.
insert into public.leaderboard_snapshots (snapshot_at, player_id, overall, overall_rank)
select now() - interval '10 days', id, 5 + row_number() over (order by name) / 10.0, null from ids;
create temp table old_kabir on commit drop as
  select overall from public.leaderboard_snapshots where player_id = pg_temp.pid('Kabir');
grant select on old_kabir to authenticated;

-- ---------------------------------------------------------------- the queue and submissions
set local role authenticated;
select pg_temp.act_as('Aman');
select is((select count(*) from public.get_rating_queue((select id from g where k = 'a1'))), 9::bigint,
  'RATE-01 the queue is everyone else on the roster');
select is((select count(*) from public.get_rating_queue((select id from g where k = 'a1')) where display_name = 'Aman'),
  0::bigint, 'RATE-01 not yourself');
select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Priya'), '{"bat":7,"bowl":6,"field":8}');
select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Priya'), '{"bat":8,"bowl":6,"field":8}');
select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Isha'), '{"bat":5,"bowl":null,"field":7}');
select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Neha'), '{"unseen":true}');
select ok((select bool_and(done) from public.get_rating_queue((select id from g where k = 'a1'))
            where display_name in ('Priya', 'Isha', 'Neha')), 'RATE-02/04/06 answered players are marked done');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Sachin'), '{"bat":7,"bowl":7}') $$,
  'P0001', 'FIELDING_REQUIRED', 'RATE-05 fielding must be scored unless unseen');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Aman'), '{"bat":7,"field":7}') $$,
  'P0001', 'SELF_RATING', 'RATE-14 no rating yourself');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Dev'), '{"bat":7,"field":7}') $$,
  'P0001', 'NOT_A_PARTICIPANT', 'RATE-14 no rating someone who did not play');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Karan'), '{"bat":0,"field":7}') $$,
  '23514', null, 'RATE-15 0 is out of range');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Karan'), '{"bat":11,"field":7}') $$,
  '23514', null, 'RATE-15 11 is out of range');

reset role;
select results_eq(
  $$ select r.skill::text, r.score from public.match_ratings r
      where r.match_id = (select id from g where k = 'a1') and r.rater_id = pg_temp.pid('Aman')
        and r.ratee_id = pg_temp.pid('Priya') order by r.skill $$,
  $$ values ('bat', 8::smallint), ('bowl', 6::smallint), ('field', 8::smallint) $$,
  'RATE-02/03 three rows; resubmitting replaced bat 7 with 8');
select is((select count(*) from public.match_ratings where ratee_id = pg_temp.pid('Isha') and skill = 'bowl'), 0::bigint,
  'RATE-04 "didn''t bowl" stores no bowling row');
select results_eq(
  $$ select (select count(*) from public.match_ratings where ratee_id = pg_temp.pid('Neha')),
            (select unseen from public.rating_progress where ratee_id = pg_temp.pid('Neha')) $$,
  $$ values (0::bigint, true) $$, 'RATE-06 "didn''t see enough" stores no scores, marked unseen');

-- ---------------------------------------------------------------- the gate
set local role authenticated;
select pg_temp.act_as('Aman');
select is((public.get_pending_rating() ->> 'match_id')::uuid, (select id from g where k = 'a1'),
  'RATE-07 Aman is pending on match 1');
select lives_ok($$ select public.join_match((select id from g where k = 'tomorrow')) $$,
  'RATE-07 the soft gate lets a pending player join');
reset role;
update public.app_config set value = 'hard' where key = 'rating_gate';
set local role authenticated;
select pg_temp.act_as('Priya');
select throws_ok($$ select public.join_match((select id from g where k = 'tomorrow')) $$, 'P0001', 'RATING_PENDING',
  'RATE-08 the hard gate blocks a pending player');
select pg_temp.act_as('Aman');
select lives_ok($$ select public.join_match((select id from g where k = 'later_today')) $$,
  'RATE-25 a game earlier the same day never gates, even when hard');
reset role;
select pg_temp.answer_all((select id from g where k = 'a1'), array['Priya']);
set local role authenticated;
select pg_temp.act_as('Priya');
select lives_ok($$ select public.join_match((select id from g where k = 'tomorrow')) $$,
  'RATE-08 once every teammate is answered, the hard gate lifts');
reset role;
update public.app_config set value = 'soft' where key = 'rating_gate';

-- ---------------------------------------------------------------- the rating window
insert into g values ('a1_game2', pg_temp.played(array['Aman', 'Karan', 'Rohan', 'Meera'], 'live', pg_temp.day(3, 20)));
set local role authenticated;
select pg_temp.act_as('Aman');
select lives_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Karan'), '{"bat":6,"field":6}') $$,
  'RATE-26 a live game later the same day leaves the window open');
reset role;
insert into g values ('next_day_live', pg_temp.played(array['Aman', 'Dev', 'Kabir', 'Meera'], 'live', pg_temp.day(2)));
set local role authenticated;
select pg_temp.act_as('Aman');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Rohan'), '{"bat":6,"field":6}') $$,
  'P0001', 'RATING_WINDOW_CLOSED', 'RATE-13 a live match on a later day closes the window');
select throws_ok($$ select public.submit_match_ratings((select id from g where k = 'a1_game2'), pg_temp.pid('Karan'), '{"bat":6,"field":6}') $$,
  'P0001', 'INVALID_TRANSITION', 'RATE-14 no rating a match that is still live');
reset role;
delete from public.matches where id in (select id from g where k in ('a1_game2', 'next_day_live'));

-- ---------------------------------------------------------------- stale rankings
set local role authenticated;
select pg_temp.act_as('Aman');
select is(public.get_leaderboard() -> 'stale', 'false'::jsonb,
  'RATE-29 no banner while no newer snapshot exists');
reset role;
update public.app_config set value = (now() - interval '20 days')::text where key = 'season0_reveal_at';
update public.matches set status = 'closed', closed_at = now() - interval '1 minute' where id = (select id from g where k = 'a1');
do $$ begin perform public.recompute_ratings(); end $$;
set local role authenticated;
select pg_temp.act_as('Aman');
select is(public.get_leaderboard() -> 'stale', 'true'::jsonb, 'RATE-19 a pending player''s rankings are stale');
select is(
  (select (r ->> 'score')::numeric from jsonb_array_elements(public.get_leaderboard() -> 'rows') r
    where (r ->> 'player_id')::uuid = pg_temp.pid('Kabir')),
  (select overall from old_kabir),
  'RATE-19 the numbers come from the snapshot before the match closed');
select is(public.get_profile(pg_temp.pid('Kabir')) -> 'stale', 'true'::jsonb, 'RATE-19 profiles are stale too');
select pg_temp.act_as('Isha');
select is(public.get_leaderboard() -> 'stale', 'true'::jsonb, 'RATE-19 every unfinished teammate is stale');

-- Late ratings: Aman, Isha, Sachin and Neha rate Priya after the close; the next recompute uses them.
do $$
declare n text;
begin
  foreach n in array array['Isha', 'Sachin', 'Neha'] loop
    perform pg_temp.act_as(n);
    perform public.submit_match_ratings((select id from g where k = 'a1'), pg_temp.pid('Priya'), '{"bat":7,"field":7}');
  end loop;
end $$;
reset role;
do $$ begin perform public.recompute_ratings(); end $$;
select is((select raters from public.match_skill_scores where match_id = (select id from g where k = 'a1')
            and player_id = pg_temp.pid('Priya') and skill = 'bat'), 4, 'RATE-12 late ratings count in the next recompute');

select pg_temp.answer_all((select id from g where k = 'a1'), array['Aman']);
set local role authenticated;
select pg_temp.act_as('Aman');
select results_eq($$ select public.get_leaderboard() -> 'stale', public.get_pending_rating() $$,
  $$ values ('false'::jsonb, null::jsonb) $$, 'RATE-20 answering the last teammate unlocks the latest rankings');

-- ---------------------------------------------------------------- completion and health
select is(public.get_rating_completion((select id from g where k = 'a1')), '{"rated": 2, "total": 10}'::jsonb,
  'RATE-22 completion counts players who answered everyone, no names');
reset role;
select results_eq(
  $$ select players, finished_48h, unseen_share from private.rating_health() where match_id = (select id from g where k = 'a1') $$,
  $$ select 10, 0.00, round(1.0 / (select count(*) from public.rating_progress where match_id = (select id from g where k = 'a1')), 2) $$,
  'RATE-24 health: nobody finished within 48h of over; one unseen answer');

-- ---------------------------------------------------------------- whole days
-- Dev: day 2 unrated, day 1 finished → not gated (only the last match day counts).
insert into g values ('dev_old', pg_temp.played(array['Dev', 'Kabir', 'Meera', 'Rohan'], 'over', pg_temp.day(2)));
insert into g values ('dev_new', pg_temp.played(array['Dev', 'Kabir', 'Meera', 'Rohan'], 'over', pg_temp.day(1)));
select pg_temp.answer_all((select id from g where k = 'dev_new'), array['Dev']);
select ok(not private.is_pending(pg_temp.pid('Dev'), null), 'RATE-09 only the last match day gates');
-- Kabir: a cancelled match and one he left before the start never gate.
insert into g values ('cancelled', pg_temp.played(array['Kabir', 'Vikram'], 'cancelled', pg_temp.day(0, 9)));
insert into g values ('left', pg_temp.played(array['Kabir', 'Vikram', 'Arjun'], 'over', pg_temp.day(0, 10)));
update public.match_participants set left_at = now() where match_id = (select id from g where k = 'left') and player_id = pg_temp.pid('Kabir');
select pg_temp.answer_all((select id from g where k = 'dev_new'), array['Kabir']);
select ok(not private.is_pending(pg_temp.pid('Kabir'), null), 'RATE-10/11 cancelled or left matches never gate');
-- Vikram: three games on day 1, only the last answered → pending from game 1 with 2 games left.
delete from public.matches where id in (select id from g where k in ('cancelled', 'left'));
insert into g values ('v1', pg_temp.played(array['Vikram', 'Arjun', 'Karan'], 'over', pg_temp.day(1, 9)));
insert into g values ('v2', pg_temp.played(array['Vikram', 'Arjun', 'Karan'], 'over', pg_temp.day(1, 10)));
insert into g values ('v3', pg_temp.played(array['Vikram', 'Arjun', 'Karan'], 'over', pg_temp.day(1, 11)));
select pg_temp.answer_all((select id from g where k = 'v3'), array['Vikram']);
update public.app_config set value = 'hard' where key = 'rating_gate';
set local role authenticated;
select pg_temp.act_as('Vikram');
select results_eq($$ select (public.get_pending_rating() ->> 'match_id')::uuid, (public.get_pending_rating() ->> 'games')::int,
                            (public.get_pending_rating() ->> 'game_number')::int, (public.get_pending_rating() ->> 'day_games')::int $$,
  $$ select (select id from g where k = 'v1'), 2, 1, 3 $$, 'RATE-27 pending from game 1 of 3, with 2 games unfinished');
select throws_ok($$ select public.join_match((select id from g where k = 'tomorrow')) $$, 'P0001', 'RATING_PENDING',
  'RATE-27 the whole day gates the next day');
reset role;
update public.app_config set value = 'soft' where key = 'rating_gate';

-- ---------------------------------------------------------------- the daily push
-- Today: game over 15 minutes ago. Isha has game 2 still to come, so only the others get a push.
insert into g values ('t1', pg_temp.played(array['Neha', 'Isha', 'Sachin', 'Meera'], 'over', now() - interval '75 minutes'));
update public.matches set over_at = now() - interval '15 minutes' where id = (select id from g where k = 't1');
insert into g values ('t2', pg_temp.played(array['Isha', 'Rohan'], 'teams_set', now()));
update public.matches set starts_at = (select starts_at from public.matches where id = (select id from g where k = 't1'))
 where id = (select id from g where k = 't2');
select private.queue_rating_pushes();
select results_eq(
  $$ select array_agg(i.name order by i.name) from public.notification_outbox o join ids i on i.id = o.player_id
      where o.kind = 'rate_now' and o.payload ->> 'match_id' = (select id from g where k = 't1')::text $$,
  $$ values (array['Meera', 'Neha', 'Sachin']) $$, 'RATE-23 one push each, not while a later game is still to come');
select is(private.queue_rating_pushes(), 0, 'RATE-23 never twice for the same day');

select * from finish();
rollback;
