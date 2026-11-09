-- BAL: the team balancer (Task 14). 22 synthetic rated players live only inside this transaction:
-- overall spread 5.0–9.5 like an office league, each skill within a point of the player's level.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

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

-- ---------------------------------------------------------------- Task 36: kinds of players
-- Explicit rosters, checked two ways: the balancer's split is the best one there is (every split
-- tried, captains fixed, sides within one), and every skill lands within 0.5 of the target
-- (equal when sides are equal; the short side 0.3 stronger, small_team_bonus, when not).

create function pg_temp.player(p_name text, p_bat numeric, p_bowl numeric, p_field numeric)
returns void language plpgsql as $$
declare v_id uuid;
begin
  insert into public.players (display_name, pin_hash) values (p_name, 'x') returning id into v_id;
  if p_bat is not null then
    insert into public.skill_ratings (player_id, skill, rating)
    values (v_id, 'bat', p_bat), (v_id, 'bowl', p_bowl), (v_id, 'field', p_field);
  end if;
end $$;

-- A teams_set match of these players with these captains, balanced.
create function pg_temp.roster_match(p_names text[], p_cap_a text, p_cap_b text)
returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b)
  values (pg_temp.pid(p_cap_a), now() + interval '1 day', 'BAL kinds', 'teams_set',
          pg_temp.pid(p_cap_a), pg_temp.pid(p_cap_b))
  returning id into v_id;
  insert into public.match_participants (match_id, player_id)
  select v_id, pg_temp.pid(n) from unnest(p_names) n;
  perform private.balance_teams(v_id);
  return v_id;
end $$;

create function pg_temp.bonus() returns double precision language sql stable as $$
  select coalesce(private.config_numeric('small_team_bonus'), 0)::double precision
$$;

-- The objective of the split the balancer chose.
create function pg_temp.gap_of(p_match uuid) returns double precision language sql stable as $$
  select private.balance_gap(
           array[sum(bat) filter (where team = 'A'), sum(bowl) filter (where team = 'A'),
                 sum(field) filter (where team = 'A')],
           (count(*) filter (where team = 'A'))::int,
           array[sum(bat) filter (where team = 'B'), sum(bowl) filter (where team = 'B'),
                 sum(field) filter (where team = 'B')],
           (count(*) filter (where team = 'B'))::int,
           pg_temp.bonus())
    from private.balance_values(p_match)
$$;

-- The best objective over every split with the captains fixed and sides within one.
create function pg_temp.best_gap(p_match uuid) returns double precision language sql stable as $$
  with m as (select captain_a, captain_b from public.matches where id = p_match),
  bv as (select * from private.balance_values(p_match)),
  free as (select bv.*, (row_number() over (order by bv.player_id) - 1)::int as k
             from bv, m where bv.player_id not in (m.captain_a, m.captain_b)),
  masks as (select generate_series(0, (1 << (select count(*)::int from free)) - 1) as mask),
  sides as (
    select mk.mask, x.side, sum(x.bat) as bat, sum(x.bowl) as bowl, sum(x.field) as field,
           count(*)::int as n
      from masks mk
      cross join lateral (
        select 'A' as side, bat, bowl, field from bv, m where bv.player_id = m.captain_a
        union all
        select 'B', bat, bowl, field from bv, m where bv.player_id = m.captain_b
        union all
        select case when (mk.mask >> f.k) & 1 = 1 then 'A' else 'B' end, f.bat, f.bowl, f.field
          from free f) x
     group by mk.mask, x.side)
  select min(private.balance_gap(array[a.bat, a.bowl, a.field], a.n,
                                 array[b.bat, b.bowl, b.field], b.n, pg_temp.bonus()))
    from sides a join sides b on a.mask = b.mask and a.side = 'A' and b.side = 'B'
   where abs(a.n - b.n) <= 1
$$;

-- How far the worst skill is from its target.
create function pg_temp.off_target(p_match uuid) returns double precision language sql stable as $$
  select greatest(abs(d_bat - t), abs(d_bowl - t), abs(d_field - t))
    from pg_temp.split(p_match) s,
         lateral (select sign((s.n_b - s.n_a)::double precision) * pg_temp.bonus() as t) x
$$;

-- BAL-10 small games: a spread from 9.0 to 5.0 with uneven skills; captains a close pair (as
-- suggest_captains picks) and, the worst case, the two best.
select pg_temp.player(n, bat, bowl, field)
  from (values ('BK S1', 9.0, 8.5, 8.8), ('BK S2', 8.6, 8.9, 8.2), ('BK S3', 8.0, 7.2, 7.8),
               ('BK S4', 7.5, 8.1, 7.4), ('BK S5', 7.0, 6.4, 7.2), ('BK S6', 6.6, 7.3, 6.5),
               ('BK S7', 6.0, 5.5, 6.4), ('BK S8', 5.5, 6.2, 5.9), ('BK S9', 5.0, 4.8, 5.6),
               ('BK S10', 6.2, 6.0, 6.3)) v(n, bat, bowl, field);
create temp table small on commit drop as
  select n, caps, pg_temp.roster_match(
           array(select 'BK S' || i from generate_series(1, n) i), caps[1], caps[2]) as match_id
    from generate_series(6, 9) n,
         (values (array['BK S3', 'BK S4']), (array['BK S1', 'BK S2'])) c(caps);
select is_empty($$
  select n, caps, pg_temp.gap_of(match_id), pg_temp.best_gap(match_id) from small
   where pg_temp.gap_of(match_id) > pg_temp.best_gap(match_id) + 1e-6
$$, 'BAL-10 6 to 9 players: the balancer finds the best split there is');
select is_empty($$
  select n, caps, pg_temp.off_target(match_id), s.* from small, pg_temp.split(match_id) s
   where pg_temp.off_target(match_id) > 0.5
$$, 'BAL-10 6 to 9 players: every skill within 0.5 of its target');

-- BAL-11 specialists: 3 bowlers who can't bat, 3 batters who can't bowl, 4 all-rounders.
select pg_temp.player(n, bat, bowl, field)
  from (values ('BK AR1', 7.5, 7.4, 7.6), ('BK AR2', 7.2, 7.6, 7.0), ('BK AR3', 6.8, 6.9, 7.1),
               ('BK AR4', 6.5, 6.6, 6.8), ('BK BW1', 4.0, 9.0, 6.5), ('BK BW2', 4.5, 8.6, 6.0),
               ('BK BW3', 4.2, 8.2, 6.8), ('BK BT1', 9.0, 4.0, 7.0), ('BK BT2', 8.6, 4.5, 6.4),
               ('BK BT3', 8.2, 4.2, 6.6)) v(n, bat, bowl, field);
create temp table spec on commit drop as
  select pg_temp.roster_match(array['BK AR1', 'BK AR2', 'BK AR3', 'BK AR4', 'BK BW1', 'BK BW2',
                                    'BK BW3', 'BK BT1', 'BK BT2', 'BK BT3'], 'BK AR1', 'BK AR2') as id;
select ok(pg_temp.gap_of((select id from spec)) <= pg_temp.best_gap((select id from spec)) + 1e-6,
  'BAL-11 specialists: the best split there is');
select cmp_ok(pg_temp.off_target((select id from spec))::numeric, '<=', 0.5,
  'BAL-11 specialists: every skill within 0.5');
select is_empty($$
  select t.team from (values ('A'::char(1)), ('B')) t(team)
   where not exists (select 1 from public.match_participants mp join public.players p on p.id = mp.player_id
                      where mp.match_id = (select id from spec) and mp.team = t.team and p.display_name like 'BK BW%')
      or not exists (select 1 from public.match_participants mp join public.players p on p.id = mp.player_id
                      where mp.match_id = (select id from spec) and mp.team = t.team and p.display_name like 'BK BT%')
$$, 'BAL-11 both sides get a specialist bowler and a specialist batter');

-- BAL-12 nobody rated yet (before the Season 0 reveal): everyone is the league mean.
select pg_temp.player('BK U' || i, null, null, null) from generate_series(1, 10) i;
create temp table unrated on commit drop as
  select pg_temp.roster_match(array(select 'BK U' || i from generate_series(1, 10) i),
                              'BK U1', 'BK U2') as id;
select results_eq($$ select n_a, n_b from pg_temp.split((select id from unrated)) $$,
  $$ values (5::bigint, 5::bigint) $$, 'BAL-12 nobody rated: 5 v 5');
select is(pg_temp.gap_of((select id from unrated)), 0::double precision,
  'BAL-12 nobody rated: every split looks even, so the split carries no information');
create temp table unrated_first on commit drop as
  select player_id, team from public.match_participants where match_id = (select id from unrated);
select private.balance_teams((select id from unrated));
select is_empty($$
  select player_id, team from unrated_first
  except select player_id, team from public.match_participants where match_id = (select id from unrated)
$$, 'BAL-12 nobody rated: the split is reproducible');

-- BAL-13 "Pick any two" chooses the two strongest of a 10.
create temp table strong on commit drop as
  select pg_temp.roster_match(array(select 'BK S' || i from generate_series(1, 10) i),
                              'BK S1', 'BK S2') as id;
select ok(pg_temp.gap_of((select id from strong)) <= pg_temp.best_gap((select id from strong)) + 1e-6,
  'BAL-13 two strongest captains: the best split there is');
select cmp_ok(pg_temp.off_target((select id from strong))::numeric, '<=', 0.5,
  'BAL-13 two strongest captains: every skill still within 0.5');
select results_eq(
  $$ select (select team from public.match_participants where match_id = (select id from strong) and player_id = pg_temp.pid('BK S1')),
            (select team from public.match_participants where match_id = (select id from strong) and player_id = pg_temp.pid('BK S2')) $$,
  $$ values ('A'::char(1), 'B'::char(1)) $$, 'BAL-13 the captains lead opposite sides');
select * from finish();
rollback;
