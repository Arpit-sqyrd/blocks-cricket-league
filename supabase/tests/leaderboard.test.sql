-- LB: leaderboard and profile (Task 12) on the Task 9 fixture, plus S0-05 and ANON-06/07.
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

-- ---------------------------------------------------------------- fixtures (as postgres)
update public.app_config set value = (now() + interval '1 day')::text where key = 'season0_reveal_at';

\set ratings_fixture_included 1
\ir fixtures/ratings.sql

do $$ begin perform public.recompute_ratings(); end $$;

insert into auth.users (id, aud, role) values
  ('00000000-0000-0000-0000-00000000ac01', 'authenticated', 'authenticated');
insert into public.player_sessions (auth_uid, player_id)
select '00000000-0000-0000-0000-00000000ac01', id from public.players where display_name = 'Sachin';

-- Expected order per tab, from the fixture's hand-computed ratings (ties by name).
create temp table want_order on commit drop as
  select 'overall' as tab, array_agg(display_name order by score desc, display_name) as names
    from (select display_name, round(avg(rating), 2) as score
            from private.expected_ratings group by display_name) o
  union all
  select skill::text, array_agg(display_name order by rating desc, display_name)
    from private.expected_ratings group by skill;
grant select on want_order to authenticated;
create temp table want_aman_bat on commit drop as
  select rating from private.expected_ratings where display_name = 'Aman' and skill = 'bat';
grant select on want_aman_bat to authenticated;

create temp table ids on commit drop as select id, display_name from public.players;
grant select on ids to authenticated;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ac01","role":"authenticated"}', true);

-- ---------------------------------------------------------------- before the reveal
select is(public.get_leaderboard() -> 'rows', '[]'::jsonb, 'S0-05 rankings are empty before the reveal');
select is(public.get_profile((select id from ids where display_name = 'Aman')) -> 'ratings', 'null'::jsonb,
  'S0-05 a profile shows no ratings before the reveal');
select is(public.get_profile((select id from ids where display_name = 'Aman')) -> 'trend', '[]'::jsonb,
  'S0-05 a profile shows no trend before the reveal');
select is(
  (select count(*) from jsonb_array_elements(
     public.get_profile((select id from ids where display_name = 'Aman')) -> 'history') h
    where h -> 'bat' <> 'null'::jsonb),
  0::bigint, 'S0-05 match history shows no scores before the reveal');

reset role;
update public.app_config set value = (now() - interval '1 minute')::text where key = 'season0_reveal_at';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ac01","role":"authenticated"}', true);

-- ---------------------------------------------------------------- leaderboard
select is(
  (select array_agg(r ->> 'display_name' order by ord)
     from jsonb_array_elements(public.get_leaderboard(t.tab) -> 'rows') with ordinality as x(r, ord)),
  t.names, format('LB-01 %s tab sorted like the fixture', t.tab))
  from want_order t order by t.tab;
select is(jsonb_array_length(public.get_leaderboard() -> 'rows'), 12, 'LB-01 12 rows on the Overall tab');
select is(
  (select array_agg(r ->> 'display_name') from jsonb_array_elements(public.get_leaderboard('bat') -> 'rows') r
    where (r ->> 'provisional')::boolean),
  array['Isha'], 'LB-02 only Isha (2 matches, 4 Season 0 raters) is provisional');
select is(
  (select r -> 'rated_matches' from jsonb_array_elements(public.get_leaderboard() -> 'rows') r
    where r ->> 'display_name' = 'Isha'),
  '2'::jsonb, 'LB-02 Isha shows 2 rated matches');
select is(
  (select array_agg(distinct k order by k) from jsonb_array_elements(public.get_leaderboard() -> 'rows') r,
     jsonb_object_keys(r) k),
  array['display_name', 'movement', 'player_id', 'provisional', 'rank', 'rated_matches', 'score'],
  'ANON-07 leaderboard rows carry no rater or individual rating');
select is(
  (select count(*) from jsonb_array_elements(public.get_leaderboard() -> 'rows') r
    where r -> 'movement' <> 'null'::jsonb),
  0::bigint, 'LB-03 no movement with only one snapshot');
select throws_ok($$ select public.get_leaderboard('batting') $$, '22023', 'BAD_SKILL',
  'LB-01 an unknown tab is rejected');

-- A previous snapshot where the top two overall were the other way round.
reset role;
insert into public.leaderboard_snapshots
  (snapshot_at, player_id, bat, bowl, field, overall, overall_rank, rated_matches, provisional)
select l.snapshot_at - interval '7 days', l.player_id, l.bat, l.bowl, l.field, l.overall,
       case l.overall_rank when 1 then 2 when 2 then 1 else l.overall_rank end,
       l.rated_matches, l.provisional
  from public.leaderboard_snapshots l;
create temp table top2 on commit drop as
  select player_id, overall_rank from public.leaderboard_snapshots
   where snapshot_at = (select max(snapshot_at) from public.leaderboard_snapshots) and overall_rank <= 2;
grant select on top2 to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ac01","role":"authenticated"}', true);

select is(
  (select array_agg((r ->> 'movement')::int order by (r ->> 'rank')::int)
     from jsonb_array_elements(public.get_leaderboard() -> 'rows') r
    where (r ->> 'player_id')::uuid in (select player_id from top2)),
  array[1, -1], 'LB-03 the new number one moved up 1, the old one down 1');
select is(
  (select count(*) from jsonb_array_elements(public.get_leaderboard() -> 'rows') r
    where (r ->> 'movement')::int <> 0 and (r ->> 'player_id')::uuid not in (select player_id from top2)),
  0::bigint, 'LB-03 everyone else shows no movement');
select is(
  (select count(*) from jsonb_array_elements(public.get_leaderboard('bat') -> 'rows') r
    where r -> 'movement' <> 'null'::jsonb),
  0::bigint, 'LB-03 movement shows on the Overall tab only');

-- ---------------------------------------------------------------- profile
create temp table aman on commit drop as
  select public.get_profile((select id from ids where display_name = 'Aman')) as p;

select is((select (p -> 'ratings' ->> 'bat')::numeric from aman),
  (select rating from want_aman_bat),
  'LB-04 profile batting rating matches the fixture');
select is((select p -> 'ratings' -> 'delta' ->> 'bat' from aman), '0.00',
  'LB-04 delta since the previous snapshot');
select is((select jsonb_array_length(p -> 'trend') from aman), 5,
  'LB-04 Aman''s trend has his 5 rated matches');
select ok(
  (select bool_and((a.e ->> 'played_at')::timestamptz < (b.e ->> 'played_at')::timestamptz)
     from aman,
          jsonb_array_elements(p -> 'trend') with ordinality a(e, i)
     join jsonb_array_elements(p -> 'trend') with ordinality b(e, j) on j = i + 1),
  'LB-04 the trend runs oldest to newest');
select is((select jsonb_array_length(p -> 'history') from aman), 5,
  'LB-04 match history lists all 5 closed matches');
select is(
  (select array_agg(distinct k order by k) from aman, jsonb_array_elements(p -> 'history') h,
     jsonb_object_keys(h) k),
  array['bat', 'bowl', 'captain', 'field', 'match_id', 'played_at', 'raters', 'score', 'team'],
  'ANON-07 history rows carry no rater ids or individual ratings');
select is(public.get_profile('00000000-0000-0000-0000-0000000fffff'), null,
  'LB-05 unknown player: no profile');

reset role;
insert into public.players (display_name, pin_hash) values ('LB Newcomer', 'x');
insert into ids select id, display_name from public.players where display_name = 'LB Newcomer';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ac01","role":"authenticated"}', true);
select is(
  (select jsonb_build_array(p -> 'ratings', p -> 'trend', p -> 'history')
     from (select public.get_profile((select id from ids where display_name = 'LB Newcomer')) as p) x),
  '[null, [], []]'::jsonb, 'LB-05 a player with no matches gets empty sections, not an error');

-- ---------------------------------------------------------------- ANON-06 small-n hiding
-- Leave only 3 batting raters for Neha in match 1, then recompute.
reset role;
delete from public.match_ratings r
 using public.players p
 where p.id = r.ratee_id and p.display_name = 'Neha' and r.skill = 'bat'
   and r.match_id = 'f9000000-0000-4000-8000-000000000001'
   and r.id not in (select r2.id from public.match_ratings r2 join public.players p2 on p2.id = r2.ratee_id
                     where p2.display_name = 'Neha' and r2.skill = 'bat'
                       and r2.match_id = 'f9000000-0000-4000-8000-000000000001'
                     order by r2.id limit 3);
do $$ begin perform public.recompute_ratings(); end $$;
select is(
  (select count(*) from public.match_skill_scores s join public.players p on p.id = s.player_id
    where p.display_name = 'Neha' and s.skill = 'bat' and s.match_id = 'f9000000-0000-4000-8000-000000000001'),
  0::bigint, 'ANON-06 3 raters is too few: no match score is stored, so none reaches her rating');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000ac01","role":"authenticated"}', true);
create temp table neha_m1 on commit drop as
  select h from jsonb_array_elements(
           public.get_profile((select id from ids where display_name = 'Neha')) -> 'history') h
   where h ->> 'match_id' = 'f9000000-0000-4000-8000-000000000001';
select is((select h -> 'bat' from neha_m1), 'null'::jsonb,
  'ANON-06 a 3-rater match score is hidden');
select isnt((select h -> 'field' from neha_m1), 'null'::jsonb,
  'ANON-06 the same match''s fielding (more raters) still shows');

select * from finish();
rollback;
