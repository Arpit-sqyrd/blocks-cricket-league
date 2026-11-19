-- SCORE: live score (Task 37). Sessions: auth uid = md5(name); pg_temp.act_as switches.
-- M1: 4 a side, 2 overs, scored through every kind of ball. M2: 1 over, tie and a defended total.
-- M3: undo start clears the score.
begin;
create extension if not exists pgtap with schema extensions;

select plan(76);

insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram');

create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create temp table ids on commit drop as select display_name as name, id from public.players;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
create function pg_temp.name_of(p_id text) returns text language sql stable as $$
  select name from ids where id::text = p_id
$$;
-- Innings n of a match, as seen by whoever is acting.
create function pg_temp.inn(p_match uuid, p_n int) returns jsonb language sql as $$
  select public.get_score(p_match) -> 'innings' -> (p_n - 1)
$$;
create function pg_temp.batter(p_match uuid, p_n int, p_name text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.inn(p_match, p_n) -> 'batters') x
   where x ->> 'player_id' = pg_temp.pid(p_name)::text
$$;
create function pg_temp.bowler(p_match uuid, p_n int, p_name text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.inn(p_match, p_n) -> 'bowlers') x
   where x ->> 'player_id' = pg_temp.pid(p_name)::text
$$;
-- runs/wickets (legal balls) striker
create function pg_temp.state(p_match uuid, p_n int) returns text language sql as $$
  select format('%s/%s (%s) %s', i ->> 'runs', i ->> 'wickets', i ->> 'legal_balls',
                coalesce(pg_temp.name_of(i ->> 'striker_id'), '-'))
    from pg_temp.inn(p_match, p_n) i
$$;

-- A live match today: Team A Aman, Priya, Isha, Sachin; Team B Neha, Karan, Rohan, Meera.
create function pg_temp.live_match(p_id uuid, p_status public.match_status default 'live')
returns void language sql as $$
  insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at)
  values (p_id, pg_temp.pid('Aman'), now(), 'Score ground', p_status, pg_temp.pid('Aman'),
          pg_temp.pid('Neha'), case when p_status = 'live' then now() end);
  insert into public.match_participants (match_id, player_id, team)
  select p_id, pg_temp.pid(n), t
    from (values ('Aman', 'A'), ('Priya', 'A'), ('Isha', 'A'), ('Sachin', 'A'),
                 ('Neha', 'B'), ('Karan', 'B'), ('Rohan', 'B'), ('Meera', 'B')) v(n, t);
$$;
select pg_temp.live_match('00000000-0000-0000-0000-0000000005c1');
select pg_temp.live_match('00000000-0000-0000-0000-0000000005c2');
select pg_temp.live_match('00000000-0000-0000-0000-0000000005c3');
select pg_temp.live_match('00000000-0000-0000-0000-0000000005c0', 'teams_set');
create function pg_temp.m(p_n int) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000005c' || p_n)::uuid
$$;

-- ---------------------------------------------------------------- AUTH-06 and SCORE-02
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000dead","role":"authenticated"}', true);
select throws_ok($$ select public.get_score(pg_temp.m(1)) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from get_score');
select throws_ok($$ select public.start_innings(pg_temp.m(1), 'A', 2, null, null, null) $$,
  'P0001', 'NOT_SIGNED_IN', 'AUTH-06 unclaimed session gets NOT_SIGNED_IN from start_innings');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 1) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from record_ball');
select throws_ok($$ select public.set_bowler(pg_temp.m(1), null) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from set_bowler');
select throws_ok($$ select public.undo_ball(pg_temp.m(1)) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from undo_ball');
select throws_ok($$ select public.take_over_scoring(pg_temp.m(1)) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 unclaimed session gets NOT_SIGNED_IN from take_over_scoring');

select pg_temp.act_as('Vikram');
select is(public.get_score(pg_temp.m(1)), null, 'SCORE-02 nobody scoring yet: get_score is null');
select throws_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha')) $$,
  'P0001', 'NOT_A_PARTICIPANT', 'SCORE-02 a player not in the match cannot start scoring');
select pg_temp.act_as('Aman');
select throws_ok(
  $$ select public.start_innings(pg_temp.m(0), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha')) $$,
  'P0001', 'INVALID_TRANSITION', 'SCORE-02 a match that is not live cannot be scored');
select throws_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Neha'), pg_temp.pid('Karan')) $$,
  'P0001', 'BAD_BALL', 'SCORE-02 an opener from the other side is refused');
select throws_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Isha')) $$,
  'P0001', 'BAD_BALL', 'SCORE-02 a bowler from the batting side is refused');
select throws_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 21, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha')) $$,
  'P0001', 'BAD_BALL', 'SCORE-02 more than 20 overs is refused');

-- ---------------------------------------------------------------- SCORE-01
select pg_temp.act_as('Aman');
select lives_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha')) $$,
  'SCORE-01 a participant starts scoring');
select is(pg_temp.state(pg_temp.m(1), 1), '0/0 (0) Aman', 'SCORE-01 0/0 with Aman on strike');
select is((public.get_score(pg_temp.m(1)) ->> 'scorer_id')::uuid, pg_temp.pid('Aman'),
  'SCORE-01 the starter is the scorer');
select is((pg_temp.inn(pg_temp.m(1), 1) ->> 'bowler_id')::uuid, pg_temp.pid('Neha'),
  'SCORE-01 Neha is bowling');
select pg_temp.act_as('Vikram');
select isnt(public.get_score(pg_temp.m(1)), null, 'SCORE-02 any signed-in player can read the score');

-- ---------------------------------------------------------------- SCORE-12 (part 1)
select pg_temp.act_as('Priya');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 1) $$, 'P0001', 'NOT_SCORER',
  'SCORE-12 only the scorer records a ball');

-- ---------------------------------------------------------------- SCORE-03 runs and strike
select pg_temp.act_as('Aman');
select public.record_ball(pg_temp.m(1), 1);
select is(pg_temp.state(pg_temp.m(1), 1), '1/0 (1) Priya', 'SCORE-03 a single crosses the batters');
select public.record_ball(pg_temp.m(1), 4);
select is(pg_temp.state(pg_temp.m(1), 1), '5/0 (2) Priya', 'SCORE-03 a four keeps the strike');
select public.record_ball(pg_temp.m(1), 3);
select public.record_ball(pg_temp.m(1), 0);
select is(pg_temp.state(pg_temp.m(1), 1), '8/0 (4) Aman', 'SCORE-03 3 then 0: Aman on strike, 8 off 4');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Priya') ->> 'runs', '7', 'SCORE-03 Priya has 7');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Priya') ->> 'balls', '2', 'SCORE-03 off 2 balls');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Priya') ->> 'fours', '1', 'SCORE-03 with a four');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 5) $$, 'P0001', 'BAD_BALL',
  'SCORE-03 five off the bat is refused');

-- ---------------------------------------------------------------- SCORE-05 wide
select public.record_ball(pg_temp.m(1), 0, 'wide', 1);
select is(pg_temp.state(pg_temp.m(1), 1), '10/0 (4) Priya', 'SCORE-05 wide + 1 run: +2, not a legal ball, batters crossed');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Aman') ->> 'balls', '2', 'SCORE-05 a wide is not a ball faced');
select is(pg_temp.bowler(pg_temp.m(1), 1, 'Neha') ->> 'runs', '10', 'SCORE-05 the bowler concedes the wide');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 2, 'wide') $$, 'P0001', 'BAD_BALL',
  'SCORE-05 runs off the bat on a wide are refused');

-- ---------------------------------------------------------------- SCORE-04 over end
select public.record_ball(pg_temp.m(1), 0);
select public.record_ball(pg_temp.m(1), 0);
select is(pg_temp.state(pg_temp.m(1), 1), '10/0 (6) Aman', 'SCORE-04 the over ends and the strike changes');
select is(pg_temp.inn(pg_temp.m(1), 1) ->> 'bowler_id', null, 'SCORE-04 no bowler until one is picked');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 1) $$, 'P0001', 'BOWLER_NEEDED',
  'SCORE-04 a ball before the next bowler is refused');
select throws_ok($$ select public.set_bowler(pg_temp.m(1), pg_temp.pid('Neha')) $$, 'P0001', 'SAME_BOWLER',
  'SCORE-04 the same bowler cannot bowl two overs in a row');
select throws_ok($$ select public.set_bowler(pg_temp.m(1), pg_temp.pid('Priya')) $$, 'P0001', 'BAD_BALL',
  'SCORE-04 a batting-side bowler is refused');
select public.set_bowler(pg_temp.m(1), pg_temp.pid('Karan'));
select is((pg_temp.inn(pg_temp.m(1), 1) ->> 'bowler_id')::uuid, pg_temp.pid('Karan'), 'SCORE-04 Karan bowls the second over');

-- ---------------------------------------------------------------- SCORE-06 no ball, and no free hit after it
-- (Jerry, 2026-11-19: app_config free_hit is false)
select public.record_ball(pg_temp.m(1), 4, 'no_ball');
select is(pg_temp.state(pg_temp.m(1), 1), '15/0 (6) Aman', 'SCORE-06 no ball + 4: +5, not a legal ball');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Aman') ->> 'runs', '5', 'SCORE-06 the 4 goes to the batter');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Aman') ->> 'balls', '3', 'SCORE-06 a no ball is a ball faced');
select is(pg_temp.inn(pg_temp.m(1), 1) ->> 'free_hit', 'false', 'SCORE-06 the next ball is not a free hit');
select is((select value from public.app_config where key = 'free_hit'), 'false', 'SCORE-06 free hit is switched off');
select public.record_ball(pg_temp.m(1), 1);
select is(pg_temp.inn(pg_temp.m(1), 1) ->> 'free_hit', 'false', 'SCORE-06 still no free hit after a legal ball');
select is(pg_temp.state(pg_temp.m(1), 1), '16/0 (7) Priya', 'SCORE-06 16 off 7');

-- ---------------------------------------------------------------- SCORE-07 wickets, SCORE-08 all out
select throws_ok(
  $$ select public.record_ball(pg_temp.m(1), 0, 'no_ball', 0, 'caught', null, pg_temp.pid('Rohan'), pg_temp.pid('Isha')) $$,
  'P0001', 'BAD_BALL', 'SCORE-07 caught on a no ball is refused');
select throws_ok(
  $$ select public.record_ball(pg_temp.m(1), 0, null, 0, 'caught', null, null, pg_temp.pid('Isha')) $$,
  'P0001', 'BAD_BALL', 'SCORE-07 caught needs the catcher');
select throws_ok(
  $$ select public.record_ball(pg_temp.m(1), 0, null, 0, 'caught', null, pg_temp.pid('Rohan'), null) $$,
  'P0001', 'BAD_BALL', 'SCORE-07 a next batter is needed while batters remain');
select public.record_ball(pg_temp.m(1), 0, null, 0, 'caught', null, pg_temp.pid('Rohan'), pg_temp.pid('Isha'));
select is(pg_temp.state(pg_temp.m(1), 1), '16/1 (8) Isha', 'SCORE-07 caught: the new batter is on strike');
select is(pg_temp.batter(pg_temp.m(1), 1, 'Priya') ->> 'how_out', 'caught', 'SCORE-07 Priya caught');
select is((pg_temp.batter(pg_temp.m(1), 1, 'Priya') ->> 'fielder_id')::uuid, pg_temp.pid('Rohan'), 'SCORE-07 by Rohan');
select public.record_ball(pg_temp.m(1), 0, null, 0, 'stumped', null, null, pg_temp.pid('Sachin'));
select is(pg_temp.state(pg_temp.m(1), 1), '16/2 (9) Sachin', 'SCORE-07 stumped: Sachin in');
select throws_ok(
  $$ select public.record_ball(pg_temp.m(1), 1, null, 0, 'run_out', null, null, null) $$,
  'P0001', 'BAD_BALL', 'SCORE-07 a run out names who is out');
select public.record_ball(pg_temp.m(1), 1, null, 0, 'run_out', pg_temp.pid('Aman'), null, null);
select is(pg_temp.state(pg_temp.m(1), 1), '17/3 (10) -', 'SCORE-08 the third wicket of four is all out; the completed run counts');
select is(pg_temp.inn(pg_temp.m(1), 1) ->> 'ended', 'true', 'SCORE-08 the innings has ended');
select is(pg_temp.bowler(pg_temp.m(1), 1, 'Karan') ->> 'wickets', '2', 'SCORE-07 the bowler gets caught and stumped, not the run out');
select throws_ok($$ select public.record_ball(pg_temp.m(1), 1) $$, 'P0001', 'INNINGS_OVER',
  'SCORE-08 no balls after the innings ends');

-- ---------------------------------------------------------------- SCORE-11 undo
select public.undo_ball(pg_temp.m(1));
select is(pg_temp.state(pg_temp.m(1), 1), '16/2 (9) Sachin', 'SCORE-11 undo the innings-ending run out restores the state');
select is(pg_temp.inn(pg_temp.m(1), 1) ->> 'ended', 'false', 'SCORE-11 the innings is open again');
select public.record_ball(pg_temp.m(1), 1, null, 0, 'run_out', pg_temp.pid('Aman'), null, null);

-- ---------------------------------------------------------------- SCORE-09 innings 2
select throws_ok(
  $$ select public.start_innings(pg_temp.m(1), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha')) $$,
  'P0001', 'BAD_BALL', 'SCORE-09 the same side cannot bat again');
select public.start_innings(pg_temp.m(1), 'B', 5, pg_temp.pid('Neha'), pg_temp.pid('Karan'), pg_temp.pid('Aman'));
select is(pg_temp.inn(pg_temp.m(1), 2) ->> 'overs', '2', 'SCORE-09 innings 2 has the same overs');
select is(public.get_score(pg_temp.m(1)) ->> 'target', '18', 'SCORE-09 the target is 17 + 1');
select public.undo_ball(pg_temp.m(1));
select is(jsonb_array_length(public.get_score(pg_temp.m(1)) -> 'innings'), 1,
  'SCORE-11 undo with no balls takes back the innings setup');
select public.start_innings(pg_temp.m(1), 'B', 2, pg_temp.pid('Neha'), pg_temp.pid('Karan'), pg_temp.pid('Aman'));

-- ---------------------------------------------------------------- SCORE-10 the chase
select public.record_ball(pg_temp.m(1), 6);
select public.record_ball(pg_temp.m(1), 6);
select public.record_ball(pg_temp.m(1), 0, null, 0, 'bowled', null, null, pg_temp.pid('Rohan'));
select is(pg_temp.bowler(pg_temp.m(1), 2, 'Aman') ->> 'wickets', '1', 'SCORE-07 bowled is the bowler''s wicket');
select public.record_ball(pg_temp.m(1), 6);
select is(pg_temp.state(pg_temp.m(1), 2), '18/1 (4) Rohan', 'SCORE-10 18 reaches the target');
select is(pg_temp.inn(pg_temp.m(1), 2) ->> 'ended', 'true', 'SCORE-10 the chase ends the innings at once');
select is(public.get_score(pg_temp.m(1)) -> 'result',
  jsonb_build_object('winner', 'B', 'tie', false, 'by_runs', null, 'by_wickets', 2),
  'SCORE-10 Team B won by 2 wickets');

-- ---------------------------------------------------------------- M2: tie, defended total, take over
select pg_temp.act_as('Aman');
select public.start_innings(pg_temp.m(2), 'A', 1, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha'));
select public.record_ball(pg_temp.m(2), 1) from generate_series(1, 6);
select is(pg_temp.inn(pg_temp.m(2), 1) ->> 'ended', 'true', 'SCORE-09 one over bowled ends the innings');
select public.undo_ball(pg_temp.m(2));
select is((pg_temp.inn(pg_temp.m(2), 1) ->> 'bowler_id')::uuid, pg_temp.pid('Neha'),
  'SCORE-11 undo after the over end puts the bowler back');
select public.record_ball(pg_temp.m(2), 1);

select pg_temp.act_as('Rohan');
select public.start_innings(pg_temp.m(2), 'B', 1, pg_temp.pid('Neha'), pg_temp.pid('Karan'), pg_temp.pid('Aman'));
select pg_temp.act_as('Aman');
select throws_ok($$ select public.record_ball(pg_temp.m(2), 1) $$, 'P0001', 'NOT_SCORER',
  'SCORE-12 starting innings 2 makes Rohan the scorer');
select pg_temp.act_as('Priya');
select public.take_over_scoring(pg_temp.m(2));
select public.record_ball(pg_temp.m(2), 1) from generate_series(1, 6);
select is(public.get_score(pg_temp.m(2)) -> 'result',
  jsonb_build_object('winner', null, 'tie', true, 'by_runs', null, 'by_wickets', null),
  'SCORE-10 6 each is a tie');
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.undo_ball(pg_temp.m(2)) $$, 'P0001', 'NOT_SCORER',
  'SCORE-12 after Priya took over, Rohan cannot score');
select pg_temp.act_as('Priya');
select public.undo_ball(pg_temp.m(2));
select public.record_ball(pg_temp.m(2), 0);
select is(public.get_score(pg_temp.m(2)) -> 'result',
  jsonb_build_object('winner', 'A', 'tie', false, 'by_runs', 1, 'by_wickets', null),
  'SCORE-10 a defended total: Team A won by 1 run');

-- ---------------------------------------------------------------- SCORE-13 undo start
select pg_temp.act_as('Aman');
select public.start_innings(pg_temp.m(3), 'A', 2, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha'));
select public.record_ball(pg_temp.m(3), 1);
select public.record_ball(pg_temp.m(3), 2);
select public.undo_start(pg_temp.m(3));
select is((select count(*) from public.innings where match_id = pg_temp.m(3)), 0::bigint,
  'SCORE-13 undo start deletes the score');

-- ---------------------------------------------------------------- SCORE-14 anonymity
select pg_temp.act_as('Vikram');
select ok(public.get_score(pg_temp.m(1))::text !~* '(rating|vote|rater|tier|overall|season0)',
  'SCORE-14 the score carries no rating, vote or rater data');

-- ---------------------------------------------------------------- SCORE-20 match history shows the score
-- M1: Team A 17/3, Team B 18/1 (B won). M2: Team A 6/0, Team B 5/0 (A won by 1).
update public.matches set status = 'closed' where id in (pg_temp.m(1), pg_temp.m(2), pg_temp.m(3));
create function pg_temp.hist(p_name text, p_match uuid) returns jsonb language sql as $$
  select h.entry -> 'score' from private.profile_history(pg_temp.pid(p_name)) h
   where (h.entry ->> 'match_id')::uuid = p_match
$$;
select is(pg_temp.hist('Aman', pg_temp.m(1)),
  jsonb_build_object('runs', 17, 'wickets', 3, 'balls', 10, 'opp_runs', 18, 'opp_wickets', 1,
                     'opp_balls', 4, 'result', 'lost'),
  'SCORE-20 Aman''s history: Team A 17/3 lost to 18/1');
select is(pg_temp.hist('Neha', pg_temp.m(1)) ->> 'result', 'won',
  'SCORE-20 Neha''s history: the same match from Team B is a win');
select is(pg_temp.hist('Priya', pg_temp.m(2)) ->> 'result', 'won',
  'SCORE-20 a defended total is a win for the side batting first');
select is(pg_temp.hist('Sachin', pg_temp.m(3)), 'null'::jsonb,
  'SCORE-20 a match nobody scored has no score in history');

select * from finish();
rollback;
