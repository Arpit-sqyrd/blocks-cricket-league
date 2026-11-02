-- S0 and RANK-21: the Season 0 reveal (Task 11). private.reveal_season0() freezes league_mean and
-- runs the first recompute exactly once. Task 17 calls it from tick().
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from public.players where display_name = p_name
$$;

update public.app_config set value = (now() + interval '1 day')::text where key = 'season0_reveal_at';
delete from public.app_config where key = 'season0_computed_at';

-- Tiers 4, 3, 3, 2 only: Aman and Neha each have two Season 0 raters for batting.
insert into public.season0_ratings (rater_id, ratee_id, skill, tier) values
  (pg_temp.pid('Sachin'), pg_temp.pid('Aman'), 'bat', 4),
  (pg_temp.pid('Priya'),  pg_temp.pid('Aman'), 'bat', 3),
  (pg_temp.pid('Sachin'), pg_temp.pid('Neha'), 'bat', 3),
  (pg_temp.pid('Priya'),  pg_temp.pid('Neha'), 'bat', 2),
  (pg_temp.pid('Karan'),  pg_temp.pid('Neha'), 'bat', null);

select is(private.reveal_season0(), false, 'S0-06 nothing happens before the reveal time');
select is((select value from public.app_config where key = 'league_mean'), '6.5',
  'S0-06 league_mean untouched before the reveal');

update public.app_config set value = (now() - interval '1 minute')::text where key = 'season0_reveal_at';

select is(private.reveal_season0(), true, 'S0-06 the reveal runs once its time has passed');
select is((select value::numeric from public.app_config where key = 'league_mean'), 7.375,
  'RANK-21 league_mean is the Season 0 average (NULL excluded): 7.375');
select isnt((select value from public.app_config where key = 'season0_computed_at'), null,
  'S0-06 season0_computed_at recorded');
select is((select count(*) from public.leaderboard_snapshots), 12::bigint,
  'S0-06 the reveal recomputed and took a snapshot');
select is(private.reveal_season0(), false, 'S0-06 a second call does nothing');

-- Two Season 0 raters is too few for a prior: no rating until a match, never a league average.
select is((select rating from public.skill_ratings
            where player_id = pg_temp.pid('Aman') and skill = 'bat'), null,
  'S0-07 two Season 0 raters: no prior, so no rating yet');

-- A closed match where Aman's batting averages 9.
insert into public.matches (id, proposed_by, starts_at, venue, status, started_at, over_at, closed_at)
values ('00000000-0000-0000-0000-0000000011d1', pg_temp.pid('Sachin'), now() - interval '3 days',
        'Ground', 'closed', now() - interval '3 days', now() - interval '3 days', now() - interval '1 day');
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-0000000011d1', pg_temp.pid(n), t
  from (values ('Aman', 'A'), ('Sachin', 'A'), ('Priya', 'B'), ('Karan', 'B')) v(n, t);
insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)
select '00000000-0000-0000-0000-0000000011d1', pg_temp.pid(r), pg_temp.pid('Aman'), 'bat', s
  from (values ('Sachin', 9), ('Priya', 10), ('Karan', 8)) v(r, s);

do $$ begin perform public.recompute_ratings(); end $$;

select is((select value::numeric from public.app_config where key = 'league_mean'), 7.375,
  'RANK-21 league_mean stays 7.375 after match ratings averaging 9');
select is(
  (select s.rating from public.skill_ratings s where s.player_id = pg_temp.pid('Aman') and s.skill = 'bat'),
  (select m.score from public.match_skill_scores m
    where m.player_id = pg_temp.pid('Aman') and m.skill = 'bat'),
  'S0-07 with no prior, the rating is the match score alone');

select * from finish();
rollback;
