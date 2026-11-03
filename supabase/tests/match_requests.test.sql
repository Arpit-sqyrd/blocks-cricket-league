-- MR: match requests and joining (Tasks 13, 30). Each fixture player gets a session whose auth
-- uid is md5(name); pg_temp.act_as(name) switches the request's claims to that player.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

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

-- What the tests read back, captured as postgres (players and participants aren't all readable).
create temp table m (id uuid) on commit drop;
grant all on m to authenticated;

set local role authenticated;

-- ---------------------------------------------------------------- propose
select pg_temp.act_as('Karan');
insert into m select public.propose_match(now() + interval '1 day', '  Ground 2 ');
select results_eq(
  $$ select status::text, venue from public.matches where id = (select id from m) $$,
  $$ values ('proposed', 'Ground 2') $$,
  'MR-01 a proposed match, venue trimmed');
select results_eq(
  $$ select player_id, left_at is null from public.match_participants where match_id = (select id from m) $$,
  $$ values (pg_temp.pid('Karan'), true) $$,
  'MR-01 proposing joins the proposer');
select throws_ok($$ select public.propose_match(now() + interval '1 day', '   ') $$,
  '23514', null, 'MR-01 a blank venue is rejected');
select lives_ok($$ select public.propose_match(now() - interval '29 minutes', 'Ground 2') $$,
  'MR-02 a start 29 minutes ago is fine ("Now" at the ground)');
select throws_ok($$ select public.propose_match(now() - interval '31 minutes', 'Ground 2') $$,
  'P0001', 'START_IN_PAST', 'MR-02 a start 31 minutes ago is rejected');

-- ---------------------------------------------------------------- join and leave
select pg_temp.act_as('Aman');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-03 join');
select is((select left_at from public.match_participants
            where match_id = (select id from m) and player_id = public.my_player_id()), null,
  'MR-03 the joiner is in');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-04 joining twice is fine');
select is((select count(*) from public.match_participants
            where match_id = (select id from m) and player_id = public.my_player_id()),
  1::bigint, 'MR-04 still one participant row');
select lives_ok($$ select public.leave_match((select id from m)) $$, 'MR-03 leave');
select isnt((select left_at from public.match_participants
              where match_id = (select id from m) and player_id = public.my_player_id()), null,
  'MR-03 leaving sets left_at');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-03 rejoin after leaving');

select pg_temp.act_as('Kabir');
select lives_ok($$ select public.leave_match((select id from m)) $$,
  'MR-03 "Can''t make it" works without having joined');
select is((select count(*) from public.match_participants
            where match_id = (select id from m) and left_at is not null), 1::bigint,
  'MR-03 and is recorded as a no');

-- ---------------------------------------------------------------- no quorum gate
-- Karan and Aman are in; 8 more make 10.
do $$
declare n text;
begin
  foreach n in array array['Priya', 'Isha', 'Sachin', 'Neha', 'Rohan', 'Meera', 'Vikram', 'Arjun'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;
reset role;
select results_eq(
  $$ select status::text, (select count(*) from public.match_participants
                             where match_id = (select id from m) and left_at is null)
       from public.matches where id = (select id from m) $$,
  $$ values ('proposed', 10::bigint) $$,
  'MR-05 10 in and still proposed: no quorum transition');
select is_empty($$ select 1 from public.matchup_options where match_id = (select id from m) $$,
  'MR-05 no matchup options are created');

-- ---------------------------------------------------------------- after teams are made
update public.matches set starts_at = now() where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Rohan');
select public.make_teams((select id from m));
select pg_temp.act_as('Dev');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-06 joining at teams_set');
reset role;
select isnt((select team from public.match_participants
              where match_id = (select id from m) and player_id = pg_temp.pid('Dev')), null,
  'MR-06 the late joiner is placed on a side');

-- Down to 6, then 5: status and teams are kept; start is refused.
set local role authenticated;
do $$
declare n text;
begin
  foreach n in array array['Isha', 'Sachin', 'Neha', 'Meera', 'Vikram', 'Dev'] loop
    perform pg_temp.act_as(n);
    perform public.leave_match((select id from m));
  end loop;
end $$;
reset role;
select results_eq(
  $$ select status::text, (select count(*) from public.match_participants
                             where match_id = (select id from m) and left_at is null and team is not null)
       from public.matches where id = (select id from m) $$,
  $$ values ('teams_set', 5::bigint) $$,
  'MR-08 dropping below 6 keeps the status and the teams');
set local role authenticated;
select pg_temp.act_as('Karan');
select throws_ok($$ select public.start_match((select id from m)) $$, 'P0001', 'NOT_ENOUGH_PLAYERS',
  'MR-08 start_match is refused below 6');

reset role;
update public.matches set status = 'live' where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Dev');
select throws_ok($$ select public.join_match((select id from m)) $$, 'P0001', 'MATCH_NOT_JOINABLE',
  'MR-07 no joining once live');

-- ---------------------------------------------------------------- cancel
select pg_temp.act_as('Karan');
select throws_ok($$ select public.cancel_match((select id from m)) $$, 'P0001', 'INVALID_TRANSITION',
  'MR-09 a live match cannot be cancelled');
delete from m;
insert into m select public.propose_match(now() + interval '2 days', 'Ground 1');
select pg_temp.act_as('Priya');
select throws_ok($$ select public.cancel_match((select id from m)) $$, 'P0001', 'NOT_PROPOSER',
  'MR-09 only the proposer can cancel');
select pg_temp.act_as('Karan');
select public.cancel_match((select id from m));
select is((select status::text from public.matches where id = (select id from m)), 'cancelled',
  'MR-09 the proposer cancels a proposed match');

-- A teams_set match can be cancelled too.
reset role;
delete from m;
insert into m (id) values (gen_random_uuid());
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b)
values ((select id from m), pg_temp.pid('Karan'), now(), 'Box', 'teams_set', pg_temp.pid('Karan'), pg_temp.pid('Aman'));
set local role authenticated;
select pg_temp.act_as('Karan');
select public.cancel_match((select id from m));
select is((select status::text from public.matches where id = (select id from m)), 'cancelled',
  'MR-09 the proposer cancels a teams_set match');

select * from finish();
rollback;
