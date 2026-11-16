-- RES and STAT: results for every match and player stats from the live score (Task 43,
-- Phase 6g). A 1-over-a-side scored match, counted by hand, plus two unscored matches.
-- Results come only from the live score (Jerry, 2026-11-16), so the unscored ones have none.
-- Sessions: auth uid = md5(name).
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera');

create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;
create function pg_temp.st(p_name text) returns jsonb language sql as $$
  select public.get_player_stats(pg_temp.pid(p_name))
$$;
create function pg_temp.result(p_name text, p_match uuid) returns jsonb language sql as $$
  select h -> 'score' from jsonb_array_elements(pg_temp.st(p_name) -> 'history') h
   where (h ->> 'match_id')::uuid = p_match
$$;

-- Live matches today: Team A Aman (captain), Priya, Isha, Sachin; Team B Neha (captain), Karan,
-- Rohan, Meera. S is scored; U1 and U2 aren't.
create function pg_temp.live(p_id uuid) returns void language sql as $$
  insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at)
  values (p_id, pg_temp.pid('Aman'), now(), 'Stats ground', 'live', pg_temp.pid('Aman'),
          pg_temp.pid('Neha'), now());
  insert into public.match_participants (match_id, player_id, team)
  select p_id, pg_temp.pid(n), t
    from (values ('Aman', 'A'), ('Priya', 'A'), ('Isha', 'A'), ('Sachin', 'A'),
                 ('Neha', 'B'), ('Karan', 'B'), ('Rohan', 'B'), ('Meera', 'B')) v(n, t);
$$;
create function pg_temp.s() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000d051'::uuid $$;
create function pg_temp.u1() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000d0a1'::uuid $$;
create function pg_temp.u2() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000d0a2'::uuid $$;
select pg_temp.live(pg_temp.s());
select pg_temp.live(pg_temp.u1());
select pg_temp.live(pg_temp.u2());

-- Innings 1, Team A, 1 over from Neha: Aman 4, Aman 1, Priya 6, Priya caught by Karan (Isha in),
-- a wide, Isha 2, Isha 0. 14/1.
select pg_temp.act_as('Aman');
select public.start_innings(pg_temp.s(), 'A', 1, pg_temp.pid('Aman'), pg_temp.pid('Priya'), pg_temp.pid('Neha'));
select public.record_ball(pg_temp.s(), 4);
select public.record_ball(pg_temp.s(), 1);
select public.record_ball(pg_temp.s(), 6);
select public.record_ball(pg_temp.s(), 0, null, 0, 'caught', null, pg_temp.pid('Karan'), pg_temp.pid('Isha'));
select public.record_ball(pg_temp.s(), 0, 'wide', 0);
select public.record_ball(pg_temp.s(), 2);
select public.record_ball(pg_temp.s(), 0);
-- Innings 2, Team B, 1 over from Aman: Neha 1, Karan bowled (Rohan in), Rohan 4, 0, 0, 1. 6/1.
select public.start_innings(pg_temp.s(), 'B', 1, pg_temp.pid('Neha'), pg_temp.pid('Karan'), pg_temp.pid('Aman'));
select public.record_ball(pg_temp.s(), 1);
select public.record_ball(pg_temp.s(), 0, null, 0, 'bowled', null, null, pg_temp.pid('Rohan'));
select public.record_ball(pg_temp.s(), 4);
select public.record_ball(pg_temp.s(), 0);
select public.record_ball(pg_temp.s(), 0);
select public.record_ball(pg_temp.s(), 1);

-- ---------------------------------------------------------------- RES-02, RES-01, RES-04, RES-03
select public.mark_over(pg_temp.s(), 'B');
select is((select winner from public.matches where id = pg_temp.s()), null,
  'RES-02 a winner sent with End match is never stored');
select is(pg_temp.result('Aman', pg_temp.s()) ->> 'result', 'won',
  'RES-02 the score decides: Team A 14/1 beat 6/1');

select public.mark_over(pg_temp.u1(), 'B');
select is((select winner from public.matches where id = pg_temp.u1()), null,
  'RES-01 an unscored match stores no winner, whatever is sent');
select is(pg_temp.result('Aman', pg_temp.u1()), 'null'::jsonb, 'RES-01 no score: no result for Team A');
select is(pg_temp.result('Neha', pg_temp.u1()), 'null'::jsonb, 'RES-01 no score: no result for Team B');

select lives_ok($$ select public.mark_over(pg_temp.u2(), 'C') $$,
  'RES-04 an older app sending any winner still ends the match');
select is((select winner from public.matches where id = pg_temp.u2()), null,
  'RES-04 and nothing is stored');
select is(pg_temp.result('Aman', pg_temp.u2()), 'null'::jsonb, 'RES-03 unscored: no result');

-- ---------------------------------------------------------------- STAT-04 results
select is(pg_temp.st('Aman') ->> 'played', '3', 'STAT-04 Aman played 3');
select is(array[pg_temp.st('Aman') ->> 'won', pg_temp.st('Aman') ->> 'lost', pg_temp.st('Aman') ->> 'tied'],
  array['1', '0', '0'], 'STAT-04 Aman won 1: only the scored match has a result');
select is(array[pg_temp.st('Neha') ->> 'won', pg_temp.st('Neha') ->> 'lost'],
  array['0', '1'], 'STAT-04 Neha lost the scored match; a manual winner counts for nothing');

-- ---------------------------------------------------------------- STAT-01 batting
select is(pg_temp.st('Aman') -> 'batting',
  jsonb_build_object('innings', 1, 'runs', 5, 'balls', 2, 'fours', 1, 'sixes', 0, 'outs', 0,
                     'highest', 5, 'average', null, 'strike_rate', 250.00),
  'STAT-01 Aman: 5 not out off 2, a four');
select is(pg_temp.st('Priya') -> 'batting' ->> 'runs', '6', 'STAT-01 Priya 6');
select is(pg_temp.st('Priya') -> 'batting' ->> 'sixes', '1', 'STAT-01 Priya hit a six');
select is(pg_temp.st('Priya') -> 'batting' ->> 'average', '6.00', 'STAT-01 Priya averages 6 (out once)');
select is(pg_temp.st('Priya') -> 'batting' ->> 'strike_rate', '300.00', 'STAT-01 Priya strike rate 300');
select is(pg_temp.st('Isha') -> 'batting' ->> 'balls', '2', 'STAT-01 a wide is not a ball faced');
select is(pg_temp.st('Karan') -> 'batting' ->> 'outs', '1', 'STAT-01 Karan out once');
select is(pg_temp.st('Karan') -> 'batting' ->> 'average', '0.00', 'STAT-01 Karan averages 0');
select is(pg_temp.st('Sachin') -> 'batting' ->> 'innings', '0', 'STAT-01 Sachin never batted');

-- ---------------------------------------------------------------- STAT-02 bowling
select is(pg_temp.st('Neha') -> 'bowling',
  jsonb_build_object('balls', 6, 'runs', 14, 'wickets', 1, 'economy', 14.00,
                     'best', jsonb_build_object('wickets', 1, 'runs', 14)),
  'STAT-02 Neha: 1 over, 14 runs with the wide, 1 wicket (the catch)');
select is(pg_temp.st('Aman') -> 'bowling' ->> 'economy', '6.00', 'STAT-02 Aman economy 6');
select is(pg_temp.st('Aman') -> 'bowling' -> 'best',
  jsonb_build_object('wickets', 1, 'runs', 6), 'STAT-02 Aman best 1/6');
select is(pg_temp.st('Meera') -> 'bowling' ->> 'balls', '0', 'STAT-02 Meera never bowled');
select is(pg_temp.st('Meera') -> 'bowling' -> 'best', 'null'::jsonb, 'STAT-02 no best without bowling');

-- ---------------------------------------------------------------- STAT-03 fielding
select is(pg_temp.st('Karan') -> 'fielding',
  jsonb_build_object('catches', 1, 'run_outs', 0, 'stumpings', 0), 'STAT-03 Karan took a catch');

-- ---------------------------------------------------------------- recent results
select is(
  (select r -> 'score' ->> 'result' from jsonb_array_elements(public.get_recent_results(20)) r
    where (r ->> 'match_id')::uuid = pg_temp.s()),
  'won', 'RES-02 recent results show the scored match from Team A''s side');
select is(
  (select r ->> 'captain_b' from jsonb_array_elements(public.get_recent_results(20)) r
    where (r ->> 'match_id')::uuid = pg_temp.u1()),
  'Neha', 'RES-01 recent results name the captains');

-- ---------------------------------------------------------------- STAT-05, STAT-06
select is(public.get_player_stats('00000000-0000-0000-0000-0000000fffff'), null,
  'STAT-05 an unknown player has no stats');
select is(array(select jsonb_object_keys(pg_temp.st('Aman')) order by 1),
  array['batting', 'bowling', 'display_name', 'fielding', 'history', 'lost', 'played',
        'player_id', 'tied', 'won'],
  'STAT-06 stats carry only these keys');
select ok(pg_temp.st('Aman')::text !~* '(rating|rater|vote|overall|tier|season0)',
  'STAT-06 no rating, rater, vote or overall data anywhere in the stats');
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000dead","role":"authenticated"}', true);
select throws_ok($$ select public.get_player_stats(pg_temp.pid('Aman')) $$, 'P0001', 'NOT_SIGNED_IN',
  'STAT-05 an unclaimed session gets NOT_SIGNED_IN');

select * from finish();
rollback;
