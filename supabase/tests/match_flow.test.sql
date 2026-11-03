-- TEAM: make teams, captain suggestions and moves (Task 30). Sessions: auth uid = md5(name);
-- pg_temp.act_as switches.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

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
-- A pair as a sorted array of names, so tests don't depend on which side is A.
create function pg_temp.pair(p_a uuid, p_b uuid) returns text[] language sql stable as $$
  select array(select name from ids where id in (p_a, p_b) order by name)
$$;
create function pg_temp.captains(p_match uuid) returns text[] language sql stable as $$
  select pg_temp.pair(captain_a, captain_b) from public.matches where id = p_match
$$;

-- Ratings: each player's three skills equal this overall.
insert into public.skill_ratings (player_id, skill, rating)
select pg_temp.pid(v.n), sk.skill, v.r
  from (values ('Sachin', 9.0), ('Aman', 8.9), ('Priya', 8.6), ('Arjun', 8.0), ('Neha', 7.9),
               ('Dev', 7.5), ('Karan', 7.1), ('Isha', 7.0), ('Vikram', 6.6), ('Rohan', 6.3),
               ('Meera', 6.2), ('Kabir', 5.6)) v(n, r)
  cross join unnest(enum_range(null::public.skill)) sk(skill);

-- Two days ago Aman captained against Priya. Everyone rated everyone except Isha: she is pending.
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at)
values ('00000000-0000-0000-0000-00000000ca01', pg_temp.pid('Aman'), now() - interval '2 days', 'Old',
        'over', pg_temp.pid('Aman'), pg_temp.pid('Priya'), now() - interval '2 days', now() - interval '2 days');
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-00000000ca01', pg_temp.pid(n), t
  from (values ('Aman', 'A'), ('Priya', 'B'), ('Isha', 'A'), ('Rohan', 'B')) v(n, t);
insert into public.rating_progress (match_id, rater_id, ratee_id)
select '00000000-0000-0000-0000-00000000ca01', pg_temp.pid(r), pg_temp.pid(e)
  from unnest(array['Aman', 'Priya', 'Rohan']) r, unnest(array['Aman', 'Priya', 'Isha', 'Rohan']) e
 where r <> e;

-- The match under test is today. Kabir has an unrated game earlier today.
create temp table m (id uuid) on commit drop;
grant all on m to authenticated;
set local role authenticated;
select pg_temp.act_as('Karan');
insert into m select public.propose_match(now(), 'Box arena');
reset role;
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at, over_at)
select '00000000-0000-0000-0000-00000000ca02', pg_temp.pid('Kabir'), starts_at, 'Box arena',
       'over', pg_temp.pid('Kabir'), pg_temp.pid('Meera'), now(), now()
  from public.matches where id = (select id from m);
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-00000000ca02', pg_temp.pid(n), t
  from (values ('Kabir', 'A'), ('Meera', 'B')) v(n, t);

select ok(private.is_pending(pg_temp.pid('Isha'), (select id from m)), 'TEAM-04 setup: Isha is pending');
select ok(private.is_pending(pg_temp.pid('Kabir'), null)
          and not private.is_pending(pg_temp.pid('Kabir'), (select id from m)),
  'TEAM-04 Kabir is pending only from a game earlier today, so he stays eligible');

-- Karan proposed (in); four more make 5.
set local role authenticated;
do $$
declare n text;
begin
  foreach n in array array['Sachin', 'Aman', 'Priya', 'Arjun'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;
select pg_temp.act_as('Arjun');
select throws_ok($$ select public.make_teams((select id from m)) $$, 'P0001', 'NOT_ENOUGH_PLAYERS',
  'TEAM-01 5 in: not enough to make teams');
do $$
declare n text;
begin
  foreach n in array array['Neha', 'Dev', 'Isha', 'Vikram', 'Kabir'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;

-- ---------------------------------------------------------------- suggestions
select pg_temp.act_as('Dev');
create temp table s on commit drop as
  select (e ->> 'captain_a')::uuid as a, (e ->> 'captain_b')::uuid as b, o
    from jsonb_array_elements(public.suggest_captains((select id from m))) with ordinality x(e, o);
reset role;
select is((select count(*) from s), 3::bigint, 'TEAM-03 three suggested pairs');
select is_empty($$ select p from s, unnest(array[a, b]) p group by p having count(*) > 1 $$,
  'TEAM-03 no player in two pairs');
select results_eq($$ select pg_temp.pair(a, b) from s where o = 1 $$,
  $$ values (array['Arjun', 'Neha']) $$, 'TEAM-03 the closest fresh pair (Arjun 8.0 vs Neha 7.9) comes first');
select is_empty($$ select 1 from s where pg_temp.pair(a, b) = array['Aman', 'Priya'] $$,
  'TEAM-03 Aman vs Priya (captained 2 days ago) is not suggested');
select is_empty($$ select 1 from s where pg_temp.pair(a, b) = array['Kabir', 'Karan'] $$,
  'TEAM-03 Karan (7.1) vs Kabir (5.6) is not suggested while closer pairs exist');
select is_empty($$ select 1 from s where pg_temp.pid('Isha') in (a, b) $$,
  'TEAM-04 pending Isha is in no suggested pair, though Karan 7.1 vs Isha 7.0 is the closest');
set local role authenticated;
select is(public.suggest_captains((select id from m)),
  (select jsonb_agg(jsonb_build_object('captain_a', a, 'captain_b', b) order by o) from s),
  'TEAM-03 the same answer twice');
reset role;
select is_empty($$ select 1 from public.matchup_options where match_id = (select id from m) $$,
  'TEAM-03 nothing is stored');

-- ---------------------------------------------------------------- make teams
set local role authenticated;
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.make_teams((select id from m)) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-02 a player not in the match cannot make teams');
select pg_temp.act_as('Dev');
select lives_ok($$ select public.make_teams((select id from m)) $$, 'TEAM-01 anyone in the match makes teams');
reset role;
select results_eq(
  $$ select status::text, pg_temp.captains(id),
            (select count(*) from public.match_participants where match_id = (select id from m) and left_at is null and team is null)
       from public.matches where id = (select id from m) $$,
  $$ values ('teams_set', array['Arjun', 'Neha'], 0::bigint) $$,
  'TEAM-01 teams_set, the top suggestion captains, everyone on a side');
select is((select count(*) from public.notification_outbox
            where kind = 'teams_made' and payload ->> 'match_id' = (select id from m)::text), 10::bigint,
  'TEAM-10 every participant hears the teams are out');
create temp table first_split on commit drop as
  select player_id, team from public.match_participants where match_id = (select id from m);

-- ---------------------------------------------------------------- moves
set local role authenticated;
select pg_temp.act_as('Kabir');
select ok(public.move_player((select id from m), pg_temp.pid('Sachin')) ? 'evenness',
  'TEAM-07 moving a player returns the new balance');
reset role;
select isnt((select team from public.match_participants where match_id = (select id from m) and player_id = pg_temp.pid('Sachin')),
  (select team from first_split where player_id = pg_temp.pid('Sachin')),
  'TEAM-07 the player crossed to the other side');
set local role authenticated;
select throws_ok($$ select public.move_player((select id from m), pg_temp.pid('Neha')) $$, 'P0001', 'INVALID_TRANSITION',
  'TEAM-07 a captain cannot be moved');
select throws_ok($$ select public.move_player((select id from m), pg_temp.pid('Rohan')) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-07 a player not in the match cannot be moved');
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.move_player((select id from m), pg_temp.pid('Dev')) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-02 a player not in the match cannot move anyone');

select pg_temp.act_as('Priya');
select public.make_teams((select id from m));
reset role;
select is_empty($$ select player_id, team from first_split
                   except select player_id, team from public.match_participants where match_id = (select id from m) $$,
  'TEAM-06 making teams again starts from a fresh split; the move is gone');
select is((select count(*) from public.notification_outbox
            where kind = 'teams_made' and payload ->> 'match_id' = (select id from m)::text), 10::bigint,
  'TEAM-10 making teams again sends nothing new');

-- ---------------------------------------------------------------- pick any two
set local role authenticated;
select pg_temp.act_as('Sachin');
select lives_ok($$ select public.make_teams((select id from m), pg_temp.pid('Isha'), pg_temp.pid('Kabir')) $$,
  'TEAM-04 the group can pick pending Isha');
reset role;
select results_eq($$ select captain_a, captain_b from public.matches where id = (select id from m) $$,
  $$ values (pg_temp.pid('Isha'), pg_temp.pid('Kabir')) $$, 'TEAM-05 the chosen captains, on A and B');
set local role authenticated;
select throws_ok($$ select public.make_teams((select id from m), pg_temp.pid('Isha'), pg_temp.pid('Rohan')) $$,
  'P0001', 'NOT_A_PARTICIPANT', 'TEAM-05 a captain must be in the match');
select throws_ok($$ select public.make_teams((select id from m), pg_temp.pid('Isha'), pg_temp.pid('Isha')) $$,
  'P0001', 'INVALID_TRANSITION', 'TEAM-05 two different captains');
select throws_ok($$ select public.make_teams((select id from m), pg_temp.pid('Isha')) $$,
  'P0001', 'INVALID_TRANSITION', 'TEAM-05 both captains or neither');

-- ---------------------------------------------------------------- a captain leaves
select pg_temp.act_as('Isha');
select public.leave_match((select id from m));
reset role;
select results_eq(
  $$ select status::text, pg_temp.captains(id),
            (select count(*) from public.match_participants where match_id = (select id from m) and left_at is null and team is null)
       from public.matches where id = (select id from m) $$,
  $$ values ('teams_set', array['Arjun', 'Neha'], 0::bigint) $$,
  'TEAM-09 the next suggestion takes over with a fresh split');

-- ---------------------------------------------------------------- match day, start, undo
create temp table tomorrow (id uuid) on commit drop;
grant all on tomorrow to authenticated;
set local role authenticated;
select pg_temp.act_as('Karan');
insert into tomorrow select public.propose_match(now() + interval '1 day', 'Box arena');
do $$
declare n text;
begin
  foreach n in array array['Sachin', 'Aman', 'Priya', 'Arjun', 'Neha'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from tomorrow));
  end loop;
end $$;
select throws_ok($$ select public.make_teams((select id from tomorrow)) $$, 'P0001', 'NOT_MATCH_DAY',
  'TEAM-08 teams can''t be made before the match day');
reset role;
update public.matches set status = 'teams_set', captain_a = pg_temp.pid('Karan'), captain_b = pg_temp.pid('Neha')
 where id = (select id from tomorrow);
select private.balance_teams((select id from tomorrow));
set local role authenticated;
select throws_ok($$ select public.start_match((select id from tomorrow)) $$, 'P0001', 'NOT_MATCH_DAY',
  'TEAM-08 nor started');

select pg_temp.act_as('Rohan');
select throws_ok($$ select public.start_match((select id from m)) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-02 a player not in the match cannot start it');
select pg_temp.act_as('Vikram');
select public.start_match((select id from m));
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.undo_start((select id from m)) $$, 'P0001', 'NOT_A_PARTICIPANT',
  'TEAM-02 nor undo the start');

select * from finish();
rollback;
