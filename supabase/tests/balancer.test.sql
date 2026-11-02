-- BAL: the team balancer (Task 14). 22 synthetic rated players live only inside this transaction:
-- overall spread 5.0–9.5 like an office league, each skill within a point of the player's level.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

-- ---------------------------------------------------------------- synthetic players
insert into public.players (display_name, pin_hash)
select 'BAL p' || lpad(i::text, 2, '0'), 'x' from generate_series(1, 22) i;

insert into public.skill_ratings (player_id, skill, rating)
select p.id, sk.skill,
       round(least(10, greatest(1,
         5 + (abs(hashtext('base' || i)) % 450) / 100.0
           + ((abs(hashtext(sk.skill::text || i)) % 200) - 100) / 100.0))::numeric, 2)
  from generate_series(1, 22) i
  join public.players p on p.display_name = 'BAL p' || lpad(i::text, 2, '0')
  cross join unnest(enum_range(null::public.skill)) as sk(skill);

create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;

-- A match of the first n synthetic players, captains p01 (A) and p02 (B), balanced and timed.
create function pg_temp.new_match(p_n integer, p_status public.match_status default 'matchup_vote')
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b)
  values (pg_temp.pid('BAL p01'), now() + interval '1 day', 'BAL ' || p_n, p_status,
          pg_temp.pid('BAL p01'), pg_temp.pid('BAL p02'))
  returning id into v_id;
  insert into public.match_participants (match_id, player_id)
  select v_id, pg_temp.pid('BAL p' || lpad(i::text, 2, '0')) from generate_series(1, p_n) i;
  return v_id;
end $$;

-- Per-skill team averages after balancing.
create function pg_temp.split(p_match uuid)
returns table (n_a bigint, n_b bigint, d_bat double precision, d_bowl double precision,
               d_field double precision)
language sql stable as $$
  select count(*) filter (where team = 'A'), count(*) filter (where team = 'B'),
         avg(bat) filter (where team = 'A') - avg(bat) filter (where team = 'B'),
         avg(bowl) filter (where team = 'A') - avg(bowl) filter (where team = 'B'),
         avg(field) filter (where team = 'A') - avg(field) filter (where team = 'B')
    from private.balance_values(p_match)
$$;

create temp table trials (n int, match_id uuid, ms double precision) on commit drop;
do $$
declare v_id uuid; v_t0 timestamptz;
begin
  for n in 10 .. 22 loop
    v_id := pg_temp.new_match(n);
    v_t0 := clock_timestamp();
    perform private.balance_teams(v_id);
    insert into trials values (n, v_id, extract(epoch from clock_timestamp() - v_t0) * 1000);
  end loop;
end $$;

-- ---------------------------------------------------------------- fixture roster
create temp table fx on commit drop as select pg_temp.new_match(0) as id;
update public.matches set captain_a = pg_temp.pid('Sachin'), captain_b = pg_temp.pid('Isha')
 where id = (select id from fx);
insert into public.match_participants (match_id, player_id)
select (select id from fx), pg_temp.pid(n)
  from unnest(array['Sachin', 'Isha', 'Aman', 'Priya', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram', 'Dev']) n;
select private.balance_teams((select id from fx));
select results_eq(
  $$ select n_a, n_b from pg_temp.split((select id from fx)) $$,
  $$ values (5::bigint, 5::bigint) $$, 'BAL-01 10 players split 5 v 5');
select results_eq(
  $$ select (select team from public.match_participants
              where match_id = (select id from fx) and player_id = pg_temp.pid('Sachin')),
            (select team from public.match_participants
              where match_id = (select id from fx) and player_id = pg_temp.pid('Isha')) $$,
  $$ values ('A'::char(1), 'B'::char(1)) $$, 'BAL-01 captains on opposite teams');

-- ---------------------------------------------------------------- quality and speed
select is((select count(*) from trials), 13::bigint, 'BAL-02 balanced every size from 10 to 22');
select is_empty($$
  select t.n, s.d_bat, s.d_bowl, s.d_field
    from trials t cross join lateral pg_temp.split(t.match_id) s
   where greatest(abs(s.d_bat), abs(s.d_bowl), abs(s.d_field)) > 0.5
$$, 'BAL-02 every skill''s team averages within 0.5, for 10 to 22 players');
select is_empty($$
  select t.n from trials t cross join lateral pg_temp.split(t.match_id) s
   where abs(s.n_a - s.n_b) > 1 or s.n_a + s.n_b <> t.n
$$, 'BAL-02 everyone placed, sides differ by at most one');
select is_empty($$
  select t.n from trials t
   where (select team from public.match_participants
           where match_id = t.match_id and player_id = pg_temp.pid('BAL p01')) <> 'A'
      or (select team from public.match_participants
           where match_id = t.match_id and player_id = pg_temp.pid('BAL p02')) <> 'B'
$$, 'BAL-02 captains stay on their sides');
create temp table first_split on commit drop as
  select player_id, team from public.match_participants where match_id = (select match_id from trials where n = 16);
select private.balance_teams((select match_id from trials where n = 16));
select is_empty($$
  select f.player_id from first_split f
    join public.match_participants mp
      on mp.match_id = (select match_id from trials where n = 16) and mp.player_id = f.player_id
   where mp.team is distinct from f.team
$$, 'BAL-02 the same players always get the same teams');
select cmp_ok((select ms from trials where n = 22)::numeric, '<', 500::numeric,
  'BAL-03 22 players balance in under 500 ms');

-- ---------------------------------------------------------------- uneven sides
select results_eq(
  $$ select greatest(n_a, n_b), least(n_a, n_b)
       from pg_temp.split((select match_id from trials where n = 11)) $$,
  $$ values (6::bigint, 5::bigint) $$, 'BAL-04 11 players split 6 v 5');
select ok(
  (select (case when n_a < n_b then 1 else -1 end) * (d_bat + d_bowl + d_field) / 3
            between 0.15 and 0.45
     from pg_temp.split((select match_id from trials where n = 11))),
  'BAL-04 the smaller side averages 0.3 ± 0.15 higher');

-- ---------------------------------------------------------------- backfill
create temp table before_join on commit drop as
  select player_id, team from public.match_participants
   where match_id = (select match_id from trials where n = 12);
update public.matches set status = 'teams_set' where id = (select match_id from trials where n = 12);
insert into public.match_participants (match_id, player_id)
values ((select match_id from trials where n = 12), pg_temp.pid('BAL p13'));
select private.backfill_player((select match_id from trials where n = 12), pg_temp.pid('BAL p13'));
select is_empty($$
  select b.player_id from before_join b
    join public.match_participants mp
      on mp.match_id = (select match_id from trials where n = 12) and mp.player_id = b.player_id
   where mp.team is distinct from b.team
$$, 'BAL-05 nobody else changes team when a 13th joins');
select ok(
  (with v as (select * from private.balance_values((select match_id from trials where n = 12))),
        me as (select team as chosen, array[bat, bowl, field] as x
                 from v where player_id = pg_temp.pid('BAL p13')),
        o as (select array[sum(bat) filter (where team = 'A'), sum(bowl) filter (where team = 'A'),
                           sum(field) filter (where team = 'A')] as a,
                     array[sum(bat) filter (where team = 'B'), sum(bowl) filter (where team = 'B'),
                           sum(field) filter (where team = 'B')] as b,
                     (count(*) filter (where team = 'A'))::int as na,
                     (count(*) filter (where team = 'B'))::int as nb
                from v where player_id <> pg_temp.pid('BAL p13')),
        g as (select me.chosen,
                     private.balance_gap(array[o.a[1] + me.x[1], o.a[2] + me.x[2], o.a[3] + me.x[3]],
                                         o.na + 1, o.b, o.nb, 0.3) as on_a,
                     private.balance_gap(o.a, o.na,
                                         array[o.b[1] + me.x[1], o.b[2] + me.x[2], o.b[3] + me.x[3]],
                                         o.nb + 1, 0.3) as on_b
                from o, me)
   select case chosen when 'A' then on_a <= on_b else on_b <= on_a end from g),
  'BAL-05 the 13th goes to the side that leaves the smaller gap');

-- ---------------------------------------------------------------- unrated joiner
insert into public.players (display_name, pin_hash) values ('BAL rookie', 'x');
insert into public.match_participants (match_id, player_id)
values ((select match_id from trials where n = 12), pg_temp.pid('BAL rookie'));
select results_eq(
  $$ select bat, bowl, field from private.balance_values((select match_id from trials where n = 12))
      where player_id = pg_temp.pid('BAL rookie') $$,
  $$ select v, v, v from (select value::double precision as v from public.app_config
                           where key = 'league_mean') x $$,
  'BAL-06 a player with no ratings counts as the league mean in every skill');

-- ---------------------------------------------------------------- leaver
insert into auth.users (id, aud, role)
values ('00000000-0000-0000-0000-0000000ba105', 'authenticated', 'authenticated');
insert into public.player_sessions (auth_uid, player_id)
values ('00000000-0000-0000-0000-0000000ba105', pg_temp.pid('BAL p05'));
create temp table before_leave on commit drop as
  select player_id, team from public.match_participants
   where match_id = (select match_id from trials where n = 12) and player_id <> pg_temp.pid('BAL p05');
grant select on before_leave, trials to authenticated;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000ba105","role":"authenticated"}', true);
select public.leave_match((select match_id from trials where n = 12));
reset role;
select is_empty($$
  select b.player_id from before_leave b
    join public.match_participants mp
      on mp.match_id = (select match_id from trials where n = 12) and mp.player_id = b.player_id
   where mp.team is distinct from b.team
$$, 'BAL-07 a leaver at teams_set moves nobody else');
select results_eq(
  $$ select team, left_at is not null from public.match_participants
      where match_id = (select match_id from trials where n = 12) and player_id = pg_temp.pid('BAL p05') $$,
  $$ values (null::char(1), true) $$, 'BAL-07 the leaver is off the team');

select * from finish();
rollback;
