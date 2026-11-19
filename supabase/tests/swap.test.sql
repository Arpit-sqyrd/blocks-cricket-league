-- SWAP: "Swap Players" on Teams are set (Task 47). Ratings off inside this transaction, so teams
-- come from captains picking. Sessions: auth uid = md5(name).
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Vikram');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Vikram');

create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;
create function pg_temp.m() returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-00000000e501'::uuid
$$;
create function pg_temp.team_of(p_name text) returns text language sql stable as $$
  select team::text from public.match_participants where match_id = pg_temp.m() and player_id = pg_temp.pid(p_name)
$$;
create function pg_temp.sizes() returns bigint[] language sql stable as $$
  select array[count(*) filter (where team = 'A'), count(*) filter (where team = 'B')]
    from public.match_participants where match_id = pg_temp.m() and left_at is null
$$;
-- Some non-captain on a side.
create function pg_temp.one_on(p_team text) returns text language sql stable as $$
  select p.display_name from public.match_participants mp join public.players p on p.id = mp.player_id
    join public.matches m on m.id = mp.match_id
   where mp.match_id = pg_temp.m() and mp.team = p_team and mp.left_at is null
     and mp.player_id not in (m.captain_a, m.captain_b)
   order by p.display_name limit 1
$$;

update public.app_config set value = 'false' where key = 'ratings_enabled';

-- A match today with 6 in; Aman and Priya captain.
insert into public.matches (id, proposed_by, starts_at, venue)
values (pg_temp.m(), pg_temp.pid('Aman'), now(), 'Swap ground');
insert into public.match_participants (match_id, player_id, joined_at)
select pg_temp.m(), pg_temp.pid(n), now()
  from unnest(array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan']) n;
select pg_temp.act_as('Aman');
select public.make_teams(pg_temp.m(), pg_temp.pid('Aman'), pg_temp.pid('Priya'));

-- ---------------------------------------------------------------- SWAP-03 not while picking
select throws_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid('Isha'), pg_temp.pid('Sachin')) $$,
  'P0001', 'PICKS_LEFT', 'SWAP-03 no swapping while players are left to pick');

-- Pick everyone.
select public.pick_player(pg_temp.m(), pg_temp.pid('Isha'));
select public.pick_player(pg_temp.m(), pg_temp.pid('Sachin'));
select public.pick_player(pg_temp.m(), pg_temp.pid('Neha'));
select public.pick_player(pg_temp.m(), pg_temp.pid('Karan'));
create temp table before_swap as select pg_temp.one_on('A') as a, pg_temp.one_on('B') as b;

-- ---------------------------------------------------------------- SWAP-01
select pg_temp.act_as('Neha');
select lives_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid((select a from before_swap)),
                                              pg_temp.pid((select b from before_swap))) $$,
  'SWAP-01 anyone in the match can swap two players');
select is(pg_temp.team_of((select a from before_swap)), 'B', 'SWAP-01 the first player crosses to B');
select is(pg_temp.team_of((select b from before_swap)), 'A', 'SWAP-01 the second player crosses to A');
select is(pg_temp.sizes(), array[3::bigint, 3::bigint], 'SWAP-01 the sides stay the same size');

-- ---------------------------------------------------------------- SWAP-02
select throws_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid('Aman'), pg_temp.pid((select a from before_swap))) $$,
  'P0001', 'INVALID_TRANSITION', 'SWAP-02 a captain cannot be swapped');
create temp table same_side as
  select array_agg(mp.player_id order by mp.player_id) as ids
    from public.match_participants mp join public.matches m on m.id = mp.match_id
   where mp.match_id = pg_temp.m() and mp.team = 'A' and mp.left_at is null
     and mp.player_id not in (m.captain_a, m.captain_b);
select throws_ok($$ select public.swap_players(pg_temp.m(), (select ids[1] from same_side), (select ids[2] from same_side)) $$,
  'P0001', 'INVALID_TRANSITION', 'SWAP-02 two players on the same side cannot be swapped');
select pg_temp.act_as('Vikram');
select throws_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid('Isha'), pg_temp.pid('Sachin')) $$,
  'P0001', 'NOT_A_PARTICIPANT', 'SWAP-02 someone not in the match cannot swap');

-- ---------------------------------------------------------------- SWAP-03 not after the start
select pg_temp.act_as('Aman');
select public.start_match(pg_temp.m());
select throws_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid('Isha'), pg_temp.pid('Sachin')) $$,
  'P0001', 'INVALID_TRANSITION', 'SWAP-03 no swapping once the match has started');

-- ---------------------------------------------------------------- AUTH-06
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000ab06","role":"authenticated"}', true);
select throws_ok($$ select public.swap_players(pg_temp.m(), pg_temp.pid('Isha'), pg_temp.pid('Sachin')) $$,
  'P0001', 'NOT_SIGNED_IN', 'AUTH-06 an unclaimed session cannot swap');

select * from finish();
rollback;
