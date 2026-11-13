-- PICK: captains pick in turns (Task 42, Phase 6g). Ratings are switched off inside this
-- transaction. Sessions: auth uid = md5(name).
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Kabir', 'Vikram');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Kabir', 'Vikram');

create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;
create function pg_temp.name_of(p_id uuid) returns text language sql stable as $$
  select display_name from public.players where id = p_id
$$;
create function pg_temp.team_of(p_match uuid, p_name text) returns text language sql stable as $$
  select team::text from public.match_participants where match_id = p_match and player_id = pg_temp.pid(p_name)
$$;
create function pg_temp.side_size(p_match uuid, p_team text) returns bigint language sql stable as $$
  select count(*) from public.match_participants
   where match_id = p_match and left_at is null and team = p_team
$$;
create function pg_temp.pool(p_match uuid) returns bigint language sql stable as $$
  select count(*) from public.match_participants
   where match_id = p_match and left_at is null and team is null
$$;
create function pg_temp.pushes(p_match uuid) returns bigint language sql stable as $$
  select count(*) from public.notification_outbox
   where kind = 'teams_made' and payload ->> 'match_id' = p_match::text
$$;
create function pg_temp.other(p_team text) returns text language sql immutable as $$
  select case p_team when 'A' then 'B' else 'A' end
$$;

update public.app_config set value = 'false' where key = 'ratings_enabled';

-- A match today with 7 in.
insert into public.matches (id, proposed_by, starts_at, venue)
values ('00000000-0000-0000-0000-00000000e001', pg_temp.pid('Aman'), now(), 'Pick ground');
insert into public.match_participants (match_id, player_id, joined_at)
select '00000000-0000-0000-0000-00000000e001', pg_temp.pid(n), now()
  from unnest(array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan']) n;
create function pg_temp.m() returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-00000000e001'::uuid
$$;
create function pg_temp.first() returns text language sql stable as $$
  select first_pick::text from public.matches where id = pg_temp.m()
$$;

-- ---------------------------------------------------------------- PICK-01
select pg_temp.act_as('Aman');
select public.make_teams(pg_temp.m(), pg_temp.pid('Aman'), pg_temp.pid('Priya'));
select is((select status::text from public.matches where id = pg_temp.m()), 'teams_set',
  'PICK-01 make teams goes to teams_set');
select is(pg_temp.team_of(pg_temp.m(), 'Aman') || pg_temp.team_of(pg_temp.m(), 'Priya'), 'AB',
  'PICK-01 the captains take their sides');
select is(pg_temp.pool(pg_temp.m()), 5::bigint, 'PICK-01 everyone else is left to pick');
select ok(pg_temp.first() in ('A', 'B'), 'PICK-01 the toss is stored');
select is(pg_temp.pushes(pg_temp.m()), 0::bigint, 'PICK-01 no "teams are out" until the picks are done');

-- ---------------------------------------------------------------- PICK-06, PICK-02
select pg_temp.act_as('Vikram');
select throws_ok($$ select public.pick_player(pg_temp.m(), pg_temp.pid('Isha')) $$,
  'P0001', 'NOT_A_PARTICIPANT', 'PICK-06 someone not in the match cannot pick');
select pg_temp.act_as('Rohan');
select public.pick_player(pg_temp.m(), pg_temp.pid('Isha'));
select is(pg_temp.team_of(pg_temp.m(), 'Isha'), pg_temp.first(),
  'PICK-02 the first pick goes to the side that won the toss');
select public.pick_player(pg_temp.m(), pg_temp.pid('Sachin'));
select is(pg_temp.team_of(pg_temp.m(), 'Sachin'), pg_temp.other(pg_temp.first()),
  'PICK-02 then the other side picks');
select throws_ok($$ select public.pick_player(pg_temp.m(), pg_temp.pid('Isha')) $$,
  'P0001', 'INVALID_TRANSITION', 'PICK-06 an already picked player cannot be picked again');

-- ---------------------------------------------------------------- PICK-03, PICK-04
select throws_ok($$ select public.start_match(pg_temp.m()) $$, 'P0001', 'PICKS_LEFT',
  'PICK-03 the match cannot start while players are left to pick');
select throws_ok($$ select public.move_player(pg_temp.m(), pg_temp.pid('Isha')) $$, 'P0001', 'PICKS_LEFT',
  'PICK-04 no moves while picking');

-- ---------------------------------------------------------------- PICK-05
select public.undo_pick(pg_temp.m());
select is(pg_temp.team_of(pg_temp.m(), 'Sachin'), null, 'PICK-05 undo puts the latest pick back');
select public.pick_player(pg_temp.m(), pg_temp.pid('Sachin'));
select is(pg_temp.team_of(pg_temp.m(), 'Sachin'), pg_temp.other(pg_temp.first()),
  'PICK-05 picking again goes to the same side');

-- ---------------------------------------------------------------- PICK-07
select pg_temp.act_as('Kabir');
select public.join_match(pg_temp.m());
select is(pg_temp.team_of(pg_temp.m(), 'Kabir'), null, 'PICK-07 a late joiner goes into the pool');
select public.leave_match(pg_temp.m());

-- ---------------------------------------------------------------- PICK-08 (7 players)
select pg_temp.act_as('Neha');
select public.pick_player(pg_temp.m(), pg_temp.pid('Neha'));
select public.pick_player(pg_temp.m(), pg_temp.pid('Karan'));
select public.pick_player(pg_temp.m(), pg_temp.pid('Rohan'));
select is(array[pg_temp.side_size(pg_temp.m(), pg_temp.first()), pg_temp.side_size(pg_temp.m(), pg_temp.other(pg_temp.first()))],
  array[4::bigint, 3::bigint], 'PICK-08 seven players split 4 v 3');
select is(pg_temp.pushes(pg_temp.m()), 7::bigint, 'PICK-08 the last pick tells everyone teams are out');
select public.undo_pick(pg_temp.m());
select public.pick_player(pg_temp.m(), pg_temp.pid('Rohan'));
select is(pg_temp.pushes(pg_temp.m()), 7::bigint, 'PICK-08 an undo and a re-pick send nothing new');

-- ---------------------------------------------------------------- PICK-04 (after), start
select lives_ok($$ select public.move_player(pg_temp.m(), pg_temp.pid('Isha')) $$,
  'PICK-04 moves work once everyone is picked');
select public.move_player(pg_temp.m(), pg_temp.pid('Isha'));
select lives_ok($$ select public.start_match(pg_temp.m()) $$, 'PICK-03 with everyone picked the match starts');

-- ---------------------------------------------------------------- PICK-10
select public.mark_over(pg_temp.m());
create temp table again (kind text, id uuid) on commit drop;
grant all on again to authenticated;
insert into again select 'new', public.play_again(pg_temp.m(), true);
insert into again select 'same', public.play_again(pg_temp.m(), false);
select is(pg_temp.pool((select id from again where kind = 'new')), 5::bigint,
  'PICK-10 play again with new teams starts a fresh pick');
select is(pg_temp.pool((select id from again where kind = 'same')), 0::bigint,
  'PICK-10 play again with the same teams has nobody to pick');

-- ---------------------------------------------------------------- PICK-09
create temp table cap on commit drop as
  select captain_a, captain_b from public.matches where id = (select id from again where kind = 'new');
select pg_temp.act_as(pg_temp.name_of((select captain_a from cap)));
select public.leave_match((select id from again where kind = 'new'));
select is(pg_temp.pool((select id from again where kind = 'new')), 4::bigint,
  'PICK-09 a captain leaving clears the picks: 6 left, 2 new captains, 4 to pick');
select ok((select captain_a from cap) not in
            (select unnest(array[captain_a, captain_b]) from public.matches
              where id = (select id from again where kind = 'new')),
  'PICK-09 the captain who left is replaced');

-- ---------------------------------------------------------------- PICK-11
update public.app_config set value = 'true' where key = 'ratings_enabled';
select pg_temp.act_as('Aman');
select throws_ok(
  format('select public.pick_player(%L, %L)', (select id from again where kind = 'new'),
         (select player_id from public.match_participants
           where match_id = (select id from again where kind = 'new') and left_at is null and team is null
           limit 1)),
  'P0001', 'INVALID_TRANSITION', 'PICK-11 picking is only for when ratings are off');

select * from finish();
rollback;
