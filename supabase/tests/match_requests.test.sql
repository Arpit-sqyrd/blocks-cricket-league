-- MR: match requests and joining (Task 13). Each fixture player gets a session whose auth uid is
-- md5(name); pg_temp.act_as(name) switches the request's claims to that player.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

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
select is((select count(*) from public.match_participants where match_id = (select id from m)),
  0::bigint, 'MR-01 proposing does not join the proposer');
select throws_ok($$ select public.propose_match(now() - interval '1 day', 'Ground 2') $$,
  'P0001', 'START_IN_PAST', 'MR-02 a start time in the past is rejected');
select throws_ok($$ select public.propose_match(now() + interval '1 day', '   ') $$,
  '23514', null, 'MR-01 a blank venue is rejected');

-- ---------------------------------------------------------------- join and leave
select pg_temp.act_as('Aman');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-03 join');
select is((select left_at from public.match_participants
            where match_id = (select id from m) and player_id = public.my_player_id()), null,
  'MR-03 the joiner is in');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-04 joining twice is fine');
select is((select count(*) from public.match_participants where match_id = (select id from m)),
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

-- ---------------------------------------------------------------- quorum
-- Aman is in; 8 more make 9.
do $$
declare n text;
begin
  foreach n in array array['Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;
select is((select status::text from public.matches where id = (select id from m)), 'proposed',
  'MR-05 still proposed at 9');
select pg_temp.act_as('Arjun');
select public.join_match((select id from m));
select results_eq(
  $$ select status::text, vote_closes_at = starts_at - interval '1 hour'
       from public.matches where id = (select id from m) $$,
  $$ values ('matchup_vote', true) $$,
  'MR-05 the 10th join opens the captain vote, closing an hour before the start');
create temp table closes on commit drop as
  select vote_closes_at from public.matches where id = (select id from m);
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-05 a retried 10th join');
select pg_temp.act_as('Dev');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-06 joining at matchup_vote');
select is((select vote_closes_at from public.matches where id = (select id from m)),
  (select vote_closes_at from closes), 'MR-05 later joins don''t transition again');
select is((select count(*) from public.match_participants
            where match_id = (select id from m) and left_at is null), 11::bigint,
  'MR-05 11 players in');

-- ---------------------------------------------------------------- after scheduling
select pg_temp.act_as('Dev');
select public.leave_match((select id from m));
select pg_temp.act_as('Arjun');
select public.leave_match((select id from m));
select is((select status::text from public.matches where id = (select id from m)), 'matchup_vote',
  'MR-08 dropping below 10 keeps the status');

reset role;
update public.matches set status = 'teams_set' where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Arjun');
select lives_ok($$ select public.join_match((select id from m)) $$, 'MR-06 joining at teams_set');

reset role;
update public.matches set status = 'live' where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Dev');
select throws_ok($$ select public.join_match((select id from m)) $$, 'P0001', 'MATCH_NOT_JOINABLE',
  'MR-07 no joining once live');

-- ---------------------------------------------------------------- cancel
select pg_temp.act_as('Karan');
delete from m;
insert into m select public.propose_match(now() + interval '2 days', 'Ground 1');
select pg_temp.act_as('Priya');
select throws_ok($$ select public.cancel_match((select id from m)) $$, 'P0001', 'NOT_PROPOSER',
  'MR-09 only the proposer can cancel');
select pg_temp.act_as('Karan');
select public.cancel_match((select id from m));
select is((select status::text from public.matches where id = (select id from m)), 'cancelled',
  'MR-09 the proposer cancels');

select * from finish();
rollback;
