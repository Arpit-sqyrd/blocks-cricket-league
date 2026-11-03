-- LIFE: start with undo, match over, play again and tick() (Tasks 17, 30). Time rules are
-- simulated by moving timestamps into the past and calling tick() twice; the second call must
-- change nothing.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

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
grant select on ids to authenticated;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;

-- A teams_set match: captains Aman (A) and Priya (B), 10 players split by the balancer.
create function pg_temp.teams_match(p_starts timestamptz default now()) returns uuid
language plpgsql as $$
declare v uuid;
begin
  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b)
  values (pg_temp.pid('Aman'), p_starts, 'Box', 'teams_set', pg_temp.pid('Aman'), pg_temp.pid('Priya'))
  returning id into v;
  insert into public.match_participants (match_id, player_id)
  select v, pg_temp.pid(n) from unnest(array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                                             'Rohan', 'Meera', 'Vikram', 'Arjun']) n;
  perform private.balance_teams(v);
  return v;
end $$;
create function pg_temp.status(p_id uuid) returns text language sql stable as $$
  select status::text from public.matches where id = p_id
$$;
create function pg_temp.captaincies(p_name text) returns integer language sql stable as $$
  select captain_count from public.players where display_name = p_name
$$;
-- Calls tick() twice and reports whether the second call changed any match.
create function pg_temp.tick_twice() returns boolean language plpgsql as $$
declare before text; after text;
begin
  perform public.tick();
  select string_agg(id::text || status::text || coalesce(over_at::text, '') || coalesce(closed_at::text, ''), ',' order by id)
    into before from public.matches;
  perform public.tick();
  select string_agg(id::text || status::text || coalesce(over_at::text, '') || coalesce(closed_at::text, ''), ',' order by id)
    into after from public.matches;
  return before = after;
end $$;

create temp table m on commit drop as select pg_temp.teams_match(now() - interval '1 minute') as id;
grant select on m to authenticated;
create temp table teams_before on commit drop as
  select player_id, team from public.match_participants where match_id = (select id from m);

-- ---------------------------------------------------------------- start and undo
set local role authenticated;
select pg_temp.act_as('Aman');
select throws_ok($$ select public.mark_over((select id from m)) $$, 'P0001', 'INVALID_TRANSITION',
  'LIFE-11 mark_over before the match is live');
select throws_ok($$ select public.undo_start((select id from m)) $$, 'P0001', 'INVALID_TRANSITION',
  'LIFE-11 undo_start before the match is live');
select pg_temp.act_as('Rohan');
select lives_ok($$ select public.start_match((select id from m)) $$,
  'LIFE-01 a player who isn''t a captain starts the match');
reset role;
select results_eq($$ select status::text, started_at is not null from public.matches where id = (select id from m) $$,
  $$ values ('live', true) $$, 'LIFE-01 live, with started_at set');
select is(pg_temp.captaincies('Aman') + pg_temp.captaincies('Priya'), 2,
  'LIFE-12 going live adds a captaincy to each captain');
set local role authenticated;
select pg_temp.act_as('Dev');
select throws_ok($$ select public.join_match((select id from m)) $$, 'P0001', 'MATCH_NOT_JOINABLE',
  'LIFE-02 the roster is locked once live');
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.move_player((select id from m), pg_temp.pid('Isha')) $$, 'P0001', 'INVALID_TRANSITION',
  'LIFE-11 no moving players once live');

reset role;
update public.matches set started_at = now() - interval '4 minutes' where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Isha');
select lives_ok($$ select public.undo_start((select id from m)) $$, 'LIFE-03 undo 4 minutes after the start');
reset role;
select results_eq($$ select status::text, started_at is null, captain_a = pg_temp.pid('Aman') and captain_b = pg_temp.pid('Priya')
                       from public.matches where id = (select id from m) $$,
  $$ values ('teams_set', true, true) $$, 'LIFE-03 back to teams_set, captains kept');
select is_empty($$ select player_id, team from teams_before
                   except select player_id, team from public.match_participants where match_id = (select id from m) $$,
  'LIFE-03 the teams are kept');
select is(pg_temp.captaincies('Aman') + pg_temp.captaincies('Priya'), 0, 'LIFE-12 undo takes the captaincies back');

set local role authenticated;
select pg_temp.act_as('Isha');
select public.start_match((select id from m));
reset role;
select is(pg_temp.captaincies('Aman') + pg_temp.captaincies('Priya'), 2, 'LIFE-12 starting again adds them again');
update public.matches set started_at = now() - interval '5 minutes 1 second' where id = (select id from m);
set local role authenticated;
select throws_ok($$ select public.undo_start((select id from m)) $$, 'P0001', 'UNDO_EXPIRED',
  'LIFE-04 no undo after 5 minutes');
select is(pg_temp.status((select id from m)), 'live', 'LIFE-04 still live');

select pg_temp.act_as('Kabir');
select throws_ok($$ select public.mark_over((select id from m)) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-02 a player not in the match cannot end it');
select pg_temp.act_as('Neha');
select public.mark_over((select id from m));
reset role;
select results_eq($$ select status::text, over_at is not null from public.matches where id = (select id from m) $$,
  $$ values ('over', true) $$, 'LIFE-05 anyone in the match ends it');

-- ---------------------------------------------------------------- play again
set local role authenticated;
select pg_temp.act_as('Kabir');
select throws_ok($$ select public.play_again((select id from m), false) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'LIFE-15 a player who wasn''t in the match cannot start the next one');
select pg_temp.act_as('Meera');
create temp table g2 on commit drop as select public.play_again((select id from m), false) as id;
reset role;
select results_eq(
  $$ select n.status::text, n.venue, n.captain_a = o.captain_a and n.captain_b = o.captain_b,
            private.match_day(n.starts_at) = private.match_day(o.starts_at)
       from public.matches n, public.matches o where n.id = (select id from g2) and o.id = (select id from m) $$,
  $$ values ('teams_set', 'Box', true, true) $$, 'LIFE-13 same sides: teams_set, same venue, captains and match day');
select is_empty($$
  select player_id, team from public.match_participants where match_id = (select id from m) and left_at is null
  except
  select player_id, team from public.match_participants where match_id = (select id from g2)
$$, 'LIFE-13 same sides: identical teams');
select is(private.game_of_day((select id from g2)), 2, 'LIFE-18 the next game is game 2 of the day');

set local role authenticated;
select pg_temp.act_as('Meera');
create temp table g3 on commit drop as select public.play_again((select id from m), true) as id;
reset role;
select results_eq(
  $$ select status::text, captain_a is not null and captain_b is not null,
            (select count(*) from public.match_participants where match_id = (select id from g3) and team is null),
            (select count(*) from public.matchup_options where match_id = (select id from g3))
       from public.matches where id = (select id from g3) $$,
  $$ values ('teams_set', true, 0::bigint, 0::bigint) $$,
  'LIFE-14 new sides: straight to teams_set with captains and a full split, no vote');
select ok((select not (captain_a in (pg_temp.pid('Aman'), pg_temp.pid('Priya'))
                       and captain_b in (pg_temp.pid('Aman'), pg_temp.pid('Priya')))
             from public.matches where id = (select id from g3)),
  'LIFE-14 new sides: a fresh pair, not the last game''s captains');

-- Captain counts across play again: same sides adds none, new sides adds for its captains.
set local role authenticated;
select pg_temp.act_as('Aman');
select public.start_match((select id from g2));
reset role;
select is(pg_temp.captaincies('Aman') + pg_temp.captaincies('Priya'), 2, 'LIFE-12 a same-sides game adds no captaincy');
update public.matches set status = 'cancelled' where id = (select id from g2);
set local role authenticated;
select pg_temp.act_as('Aman');
select public.start_match((select id from g3));
reset role;
select is((select sum(captain_count)::integer from public.players), 4, 'LIFE-12 a new-sides game adds one each for its captains');
update public.matches set status = 'cancelled' where id = (select id from g3);

-- LIFE-16: between games two leave and one arrives.
set local role authenticated;
select pg_temp.act_as('Aman');
create temp table g4 on commit drop as select public.play_again((select id from m), false) as id;
do $$
declare n text;
begin
  foreach n in array array['Isha', 'Sachin', 'Neha', 'Karan', 'Rohan'] loop
    perform pg_temp.act_as(n);
    perform public.leave_match((select id from g4));
  end loop;
  perform pg_temp.act_as('Dev');
  perform public.join_match((select id from g4));
end $$;
reset role;
select results_eq(
  $$ select (select count(*) from public.match_participants where match_id = (select id from g4) and left_at is null),
            (select team is not null from public.match_participants where match_id = (select id from g4) and player_id = pg_temp.pid('Dev')) $$,
  $$ values (6::bigint, true) $$, 'LIFE-16 five leave, one arrives and is placed on a side');
set local role authenticated;
select pg_temp.act_as('Meera');
select public.leave_match((select id from g4));
select pg_temp.act_as('Aman');
select throws_ok($$ select public.start_match((select id from g4)) $$, 'P0001', 'NOT_ENOUGH_PLAYERS',
  'LIFE-16 start_match refused below 6');

reset role;
update public.matches set over_at = now() - interval '2 hours 1 minute' where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Aman');
select throws_ok($$ select public.play_again((select id from m), false) $$, 'P0001', 'INVALID_TRANSITION',
  'LIFE-15 no play again after 2 hours');
reset role;
update public.matches set status = 'live', started_at = now() where id = (select id from g4);
set local role authenticated;
select throws_ok($$ select public.play_again((select id from g4), false) $$, 'P0001', 'INVALID_TRANSITION',
  'LIFE-15 no play again from a live match');
reset role;
update public.matches set status = 'cancelled' where id = (select id from g4);

-- ---------------------------------------------------------------- time rules
create temp table long_live on commit drop as select pg_temp.teams_match() as id;
create temp table short_live on commit drop as select pg_temp.teams_match() as id;
update public.matches set status = 'live', started_at = now() - interval '3 hours 1 minute' where id = (select id from long_live);
update public.matches set status = 'live', started_at = now() - interval '2 hours 59 minutes' where id = (select id from short_live);
create temp table to_close on commit drop as select pg_temp.teams_match() as id;
update public.matches set status = 'over', started_at = now() - interval '51 hours', over_at = now() - interval '48 hours 1 minute'
 where id = (select id from to_close);
create temp table old_teams on commit drop as select pg_temp.teams_match(now() - interval '3 hours 1 minute') as id;
create temp table recent_teams on commit drop as select pg_temp.teams_match(now() - interval '2 hours 59 minutes') as id;
create temp table old_proposed on commit drop as select gen_random_uuid() as id;
create temp table recent_proposed on commit drop as select gen_random_uuid() as id;
insert into public.matches (id, proposed_by, starts_at, venue)
values ((select id from old_proposed), pg_temp.pid('Dev'), now() - interval '2 hours 1 minute', 'Box'),
       ((select id from recent_proposed), pg_temp.pid('Dev'), now() - interval '1 hour 59 minutes', 'Box');
update public.app_config set value = (now() + interval '1 day')::text where key = 'season0_reveal_at';

select ok(pg_temp.tick_twice(), 'LIFE-10 tick twice over every rule: the second changes nothing');
select is(pg_temp.status((select id from long_live)), 'over', 'LIFE-06 3h 1m after the start: over');
select is(pg_temp.status((select id from short_live)), 'live', 'LIFE-07 2h 59m after the start: still live');
select results_eq($$ select status::text, closed_at is not null from public.matches where id = (select id from to_close) $$,
  $$ values ('closed', true) $$, 'LIFE-08 48h 1m after over: closed');
select ok((select count(*) > 0 from public.leaderboard_snapshots), 'LIFE-08 closing ran recompute_ratings and took a snapshot');
select results_eq(
  $$ values (pg_temp.status((select id from old_proposed)), pg_temp.status((select id from recent_proposed)),
             pg_temp.status((select id from old_teams)), pg_temp.status((select id from recent_teams))) $$,
  $$ values ('cancelled', 'proposed', 'cancelled', 'teams_set') $$,
  'LIFE-09 proposed 2h after the start and unstarted teams 3h after are cancelled, not before');
select is((select value from public.app_config where key = 'season0_computed_at'), null,
  'S0-06 tick leaves Season 0 alone before the reveal');

update public.app_config set value = (now() - interval '1 minute')::text where key = 'season0_reveal_at';
delete from public.app_config where key = 'season0_computed_at';
select ok(pg_temp.tick_twice(), 'S0-06 tick runs the reveal once');
select isnt((select value from public.app_config where key = 'season0_computed_at'), null,
  'S0-06 tick ran the reveal');

-- ---------------------------------------------------------------- match day
select ok(private.match_day('2026-11-14 05:00+05:30') = private.match_day('2026-11-14 07:00+05:30')
          and ('2026-11-14 05:00+05:30'::timestamptz at time zone 'UTC')::date = '2026-11-13',
  'LIFE-17 05:00 and 07:00 IST are one match day, though 05:00 IST is the previous UTC day');

select * from finish();
rollback;
