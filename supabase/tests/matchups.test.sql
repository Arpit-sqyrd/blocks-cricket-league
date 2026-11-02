-- CAP: captain matchups (Task 15). Sessions: auth uid = md5(name); pg_temp.act_as switches.
begin;
create extension if not exists pgtap with schema extensions;

select plan(33);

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

-- The match under test, tomorrow 6 PM IST; Kabir has an unrated game an hour earlier that day.
create temp table m (id uuid) on commit drop;
grant all on m to authenticated;
set local role authenticated;
select pg_temp.act_as('Karan');
insert into m select public.propose_match(now() + interval '1 day', 'Box arena');
reset role;
update public.matches
   set starts_at = ((now() at time zone 'Asia/Kolkata')::date + 1 + time '18:00') at time zone 'Asia/Kolkata'
 where id = (select id from m);
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b)
select '00000000-0000-0000-0000-00000000ca02', pg_temp.pid('Kabir'), starts_at - interval '1 hour', 'Box arena',
       'over', pg_temp.pid('Kabir'), pg_temp.pid('Meera')
  from public.matches where id = (select id from m);
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-00000000ca02', pg_temp.pid(n), t
  from (values ('Kabir', 'A'), ('Meera', 'B')) v(n, t);

select ok(private.is_pending(pg_temp.pid('Isha'), (select id from m)), 'setup: Isha is pending');
select ok(private.is_pending(pg_temp.pid('Kabir'), null)
          and not private.is_pending(pg_temp.pid('Kabir'), (select id from m)),
  'setup: Kabir is pending only from a game earlier the same day');

set local role authenticated;
do $$
declare n text;
begin
  foreach n in array array['Sachin', 'Aman', 'Priya', 'Arjun', 'Neha', 'Dev', 'Karan', 'Isha', 'Vikram', 'Kabir'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;

-- ---------------------------------------------------------------- suggestions
select is((select count(*) from public.matchup_options where match_id = (select id from m) and source = 'suggested'),
  3::bigint, 'CAP-01 the 10th join creates 3 suggested options');
select is_empty($$
  select p from public.matchup_options o, unnest(array[o.player_1, o.player_2]) p
   where o.match_id = (select id from m) group by p having count(*) > 1
$$, 'CAP-01 no player appears in two suggestions');
select is_empty($$
  select 1 from public.matchup_options where match_id = (select id from m)
     and least(player_1, player_2) = least(pg_temp.pid('Aman'), pg_temp.pid('Priya'))
     and greatest(player_1, player_2) = greatest(pg_temp.pid('Aman'), pg_temp.pid('Priya'))
$$, 'CAP-02 Aman vs Priya (captained 2 days ago) is not suggested');
select is_empty($$
  select 1 from public.matchup_options where match_id = (select id from m)
     and pg_temp.pid('Karan') in (player_1, player_2) and pg_temp.pid('Kabir') in (player_1, player_2)
$$, 'CAP-03 Karan (7.1) vs Kabir (5.6) is not suggested while closer pairs exist');
select is_empty($$
  select 1 from public.matchup_options where match_id = (select id from m)
     and pg_temp.pid('Isha') in (player_1, player_2)
$$, 'CAP-07c a pending player is never in a suggested pair');
select ok(exists (select 1 from public.matchup_options where match_id = (select id from m)
                   and pg_temp.pid('Arjun') in (player_1, player_2) and pg_temp.pid('Neha') in (player_1, player_2)),
  'CAP-03 the closest fresh pair (Arjun 8.0 vs Neha 7.9) is suggested');
reset role;
select lives_ok($$ select private.suggest_matchups((select id from m)) $$, 'MR-05 suggesting again');
select is((select count(*) from public.matchup_options where match_id = (select id from m)), 3::bigint,
  'MR-05 a second suggest adds nothing');
set local role authenticated;

-- ---------------------------------------------------------------- nominations
select pg_temp.act_as('Dev');
select lives_ok($$ select public.nominate_matchup((select id from m), pg_temp.pid('Vikram'), pg_temp.pid('Kabir')) $$,
  'CAP-04 nominate; a player pending only from earlier today can be nominated');
select is((select source || ':' || (nominated_by = pg_temp.pid('Dev'))::text from public.matchup_options
            where match_id = (select id from m) and source = 'nominated'), 'nominated:true',
  'CAP-04 stored as nominated by Dev');
select throws_ok($$ select public.nominate_matchup((select id from m), pg_temp.pid('Rohan'), pg_temp.pid('Kabir')) $$,
  'P0001', 'NOT_A_PARTICIPANT', 'CAP-05 a non-participant cannot be nominated');
select throws_ok($$ select public.nominate_matchup((select id from m), pg_temp.pid('Kabir'), pg_temp.pid('Vikram')) $$,
  'P0001', 'MATCHUP_EXISTS', 'CAP-05 the same pair reversed is rejected');
select throws_ok($$ select public.nominate_matchup((select id from m), pg_temp.pid('Isha'), pg_temp.pid('Priya')) $$,
  'P0001', 'RATING_PENDING', 'CAP-07c a pending player cannot be nominated');
select public.nominate_matchup((select id from m), pg_temp.pid('Priya'), pg_temp.pid('Vikram'));
select public.nominate_matchup((select id from m), pg_temp.pid('Priya'), pg_temp.pid('Kabir'));
select throws_ok($$ select public.nominate_matchup((select id from m), pg_temp.pid('Priya'), pg_temp.pid('Dev')) $$,
  'P0001', 'MATCHUP_FULL', 'CAP-05 a 7th option is rejected');

-- ---------------------------------------------------------------- voting
create temp table opt on commit drop as
  select o.id, (select string_agg(i.name, '-' order by i.name) from ids i where i.id in (o.player_1, o.player_2)) as pair
    from public.matchup_options o where o.match_id = (select id from m);
grant select on opt to authenticated;

select pg_temp.act_as('Vikram');
select is((select count(*) from jsonb_array_elements(public.get_matchup_state((select id from m)) -> 'options') x
            where x -> 'votes' <> 'null'::jsonb), 0::bigint, 'CAP-08 counts hidden before you vote');
select pg_temp.act_as('Dev');
select public.vote_matchup((select id from m), (select id from opt where pair = 'Arjun-Neha'));
select public.vote_matchup((select id from m), (select id from opt where pair = 'Aman-Sachin'));
reset role;
select is((select count(*) from public.matchup_votes where match_id = (select id from m)), 1::bigint,
  'CAP-06 changing a vote keeps one vote row');
select is((select option_id from public.matchup_votes where match_id = (select id from m)),
  (select id from opt where pair = 'Aman-Sachin'), 'CAP-06 pointing at the new choice');
set local role authenticated;
select pg_temp.act_as('Dev');
select is((select (x ->> 'votes')::int from jsonb_array_elements(public.get_matchup_state((select id from m)) -> 'options') x
            where (x ->> 'id')::uuid = (select id from opt where pair = 'Aman-Sachin')), 1,
  'CAP-08 counts show once you have voted');
select is(
  (select array_agg(distinct k order by k) from jsonb_array_elements(public.get_matchup_state((select id from m)) -> 'options') x,
     jsonb_object_keys(x) k),
  array['id', 'last_faced_at', 'overall_1', 'overall_2', 'player_1', 'player_2', 'recent_captaincies', 'source', 'votes'],
  'CAP-08 nothing says who voted for what');
select pg_temp.act_as('Sachin');
select throws_ok($$ select public.vote_matchup((select id from m), (select id from opt where pair = 'Aman-Sachin')) $$,
  'P0001', 'OWN_PAIR', 'CAP-07 you cannot vote for a pair you are in');
select pg_temp.act_as('Isha');
select throws_ok($$ select public.vote_matchup((select id from m), (select id from opt where pair = 'Arjun-Neha')) $$,
  'P0001', 'RATING_PENDING', 'CAP-07b a pending player cannot vote');

-- 9 eligible (Isha is pending), so the 6th vote (5.4 needed) closes it.
do $$
declare n text;
begin
  foreach n in array array['Vikram', 'Karan', 'Neha', 'Priya'] loop
    perform pg_temp.act_as(n);
    perform public.vote_matchup((select id from m), (select id from opt where pair = 'Aman-Sachin'));
  end loop;
end $$;
select is((select status::text from public.matches where id = (select id from m)), 'matchup_vote',
  'CAP-09 still open after 5 of 9 eligible votes');
select pg_temp.act_as('Kabir');
select lives_ok($$ select public.vote_matchup((select id from m), (select id from opt where pair = 'Arjun-Neha')) $$,
  'CAP-09 a player pending only from earlier today votes normally');
reset role;
select results_eq(
  $$ select status::text, (select string_agg(i.name, '-' order by i.name) from ids i where i.id in (captain_a, captain_b))
       from public.matches where id = (select id from m) $$,
  $$ values ('teams_set', 'Aman-Sachin') $$, 'CAP-09/13 the 6th vote closes it; the winning pair captains');
select is((select array_agg(captain_count order by display_name) from public.players
            where display_name in ('Aman', 'Sachin')), array[1, 1], 'CAP-13 both captains gain a captaincy');
select is((select count(*) from public.match_participants
            where match_id = (select id from m) and left_at is null and team is null), 0::bigint,
  'CAP-13 teams are split');

-- ---------------------------------------------------------------- a captain drops out
insert into public.trades (match_id, proposed_by, give_player, get_player)
select (select id from m), captain_a,
       (select player_id from public.match_participants where match_id = (select id from m) and team = 'A'
           and player_id not in (captain_a, captain_b) limit 1),
       (select player_id from public.match_participants where match_id = (select id from m) and team = 'B'
           and player_id not in (captain_a, captain_b) limit 1)
  from public.matches where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Sachin');
select public.leave_match((select id from m));
reset role;
select results_eq(
  $$ select (select string_agg(i.name, '-' order by i.name) from ids i where i.id in (captain_a, captain_b))
       from public.matches where id = (select id from m) $$,
  $$ values ('Arjun-Neha') $$, 'CAP-14 the best remaining option without Sachin takes over');
select results_eq(
  $$ select (select status from public.trades where match_id = (select id from m)),
            (select count(*) from public.notification_outbox where kind = 'captain'
               and payload ->> 'match_id' = (select id from m)::text
               and player_id in (pg_temp.pid('Arjun'), pg_temp.pid('Neha'))),
            (select count(*) from public.match_participants
              where match_id = (select id from m) and left_at is null and team is null) $$,
  $$ values ('void', 2::bigint, 0::bigint) $$, 'CAP-14 trade void, new captains told, teams re-split');

-- ---------------------------------------------------------------- time close, no votes, tie
create function pg_temp.vote_match(p_closes timestamptz) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.matches (proposed_by, starts_at, venue, status, vote_closes_at)
  values (pg_temp.pid('Dev'), now() + interval '2 hours', 'T', 'matchup_vote', p_closes) returning id into v;
  insert into public.match_participants (match_id, player_id)
  select v, pg_temp.pid(n) from unnest(array['Sachin', 'Aman', 'Priya', 'Arjun', 'Neha', 'Dev', 'Karan', 'Meera', 'Vikram', 'Rohan']) n;
  insert into public.matchup_options (match_id, player_1, player_2, source, pair_score) values
    (v, pg_temp.pid('Neha'), pg_temp.pid('Arjun'), 'suggested', 0.9),
    (v, pg_temp.pid('Karan'), pg_temp.pid('Dev'), 'suggested', 0.4),
    (v, pg_temp.pid('Meera'), pg_temp.pid('Rohan'), 'suggested', 0.6);
  return v;
end $$;
create temp table t2 on commit drop as select pg_temp.vote_match(now() + interval '30 minutes') as id;
create temp table t3 on commit drop as select pg_temp.vote_match(now() - interval '1 minute') as id;
select is(private.close_due_matchup_votes(), 1, 'CAP-10 the time rule closes only the vote that is due');
select results_eq(
  $$ select status::text, (select string_agg(i.name, '-' order by i.name) from ids i where i.id in (captain_a, captain_b))
       from public.matches where id = (select id from t3) $$,
  $$ values ('teams_set', 'Dev-Karan') $$, 'CAP-12 with no votes the top suggestion wins');

-- Tie: one vote each for Neha-Arjun and Meera-Rohan; Meera and Rohan have captained less.
update public.players set captain_count = 5 where display_name in ('Neha', 'Arjun');
insert into public.matchup_votes (match_id, voter_id, option_id)
select (select id from t2), pg_temp.pid(v), o.id
  from (values ('Sachin', 'Neha'), ('Aman', 'Meera')) x(v, p)
  join public.matchup_options o on o.match_id = (select id from t2) and o.player_1 = pg_temp.pid(x.p);
select private.close_matchup_vote((select id from t2), true);
select results_eq(
  $$ select (select string_agg(i.name, '-' order by i.name) from ids i where i.id in (captain_a, captain_b))
       from public.matches where id = (select id from t2) $$,
  $$ values ('Meera-Rohan') $$, 'CAP-11 a tie goes to the pair with fewer captaincies');

select * from finish();
rollback;
