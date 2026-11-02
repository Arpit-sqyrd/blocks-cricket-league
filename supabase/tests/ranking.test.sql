-- RANK: the ranking engine (Task 10). Pure helpers first, then recompute_ratings() on the Task 9
-- fixture. RANK-25 (simulated seasons) lives in fixtures/sim_*.sql.
begin;
create extension if not exists pgtap with schema extensions;

select plan(37);

-- ---------------------------------------------------------------- pure helpers
select is(round(private.rater_offset(9.0, 40, 6.5, 10), 2), 2.00, 'RANK-01 generous offset');
select is(round(private.rater_offset(4.5, 40, 6.5, 10), 2), -1.60, 'RANK-02 harsh offset');
select is(round(private.rater_offset(9.0, 2, 6.5, 10), 2), 0.42, 'RANK-03 few ratings shrink');
select is(round(private.trimmed_mean(array[10, 10, 8, 7, 7, 6, 6, 2]), 2), 7.00,
  'RANK-04 trim two at n >= 8');
select is(round(private.trimmed_mean(array[9, 8, 7, 6, 1]), 2), 7.00, 'RANK-05 trim at exactly 5');
select is(round(private.trimmed_mean(array[9, 7, 6, 4]), 2), 6.50, 'RANK-06 plain mean at n = 4');
select is(private.trimmed_mean(array[8, 7]), null, 'RANK-07 too few raters');
select is(private.trimmed_mean(array[9, 8, 7], 4), null, 'RANK-07 a match score needs 4 raters');
select is(round(private.trimmed_mean(array[10, 10, 8, 7, 6, 5, 2]), 2), 7.20,
  'RANK-23 trim one at n = 7');
select is(round(private.blend(7.0, array[8.5, 8.0], array[0, 1], 3, 0.85, 0.93), 2), 7.53,
  'RANK-08 prior blend');
select is(round(private.blend(7.0, '{}', '{}', 3, 0.85, 0.93), 2), 7.00, 'RANK-09 no matches yet');
select is(round(private.blend(null, array[8.0, 6.0], array[0, 1], 3, 0.85, 0.93), 2), 7.08,
  'RANK-10 no prior: match scores alone');
select is(private.blend(null, '{}', '{}', 3, 0.85, 0.93), null,
  'RANK-10 no prior and no matches: NULL');
select is(
  round(private.blend(7.0, array_fill(9.0, array[10]),
                      array(select generate_series(0, 9)), 3, 0.85, 0.93), 2),
  8.57, 'RANK-22 Season 0 fades');
select is(
  array[private.is_straight_line(array[7, 7, 7, 7]), private.is_straight_line(array[7, 7, 7]),
        private.is_straight_line(array[7, 7, 7, 8])],
  array[true, false, false], 'RANK-11 straight-line detection');
select is(
  round(private.trimmed_mean(array[private.tier_value(4::smallint), private.tier_value(3::smallint),
                                   private.tier_value(3::smallint), private.tier_value(null)]), 2),
  8.17, 'RANK-12 Season 0 tier map, NULL excluded');
select is(round(private.overall_of(array[7.8, 6.9, 7.5]), 2), 7.40, 'RANK-17 overall');
select is(round(private.overall_of(array[7.8, null, 7.5]), 2), 7.65,
  'RANK-24 overall with an unrated skill');
select is(
  array[private.is_provisional(2, 4), private.is_provisional(3, 0), private.is_provisional(0, 5)],
  array[true, false, false], 'RANK-18 provisional rule');

-- ---------------------------------------------------------------- the Task 9 fixture
\set ratings_fixture_included 1
\ir fixtures/ratings.sql

do $$ begin perform public.recompute_ratings(); end $$;

select is_empty($$
  select e.display_name, e.skill, e.rating, s.rating
    from private.expected_ratings e
    left join public.skill_ratings s using (player_id, skill)
   where s.rating is null or abs(e.rating - s.rating) > 0.01
$$, 'RANK-19 every skill rating within 0.01 of the expected value');
select is_empty($$
  select e.display_name, e.skill
    from private.expected_ratings e
    join public.skill_ratings s using (player_id, skill)
   where (e.rated_matches, e.season0_raters, e.provisional)
         is distinct from (s.rated_matches, s.season0_raters, s.provisional)
$$, 'RANK-19 rated matches, Season 0 raters and provisional as expected');
select is_empty($$
  select e.match_id, e.display_name, e.skill, e.score, m.score, e.raters, m.raters
    from private.expected_match_scores e
    left join public.match_skill_scores m using (match_id, player_id, skill)
   where m.score is null or abs(e.score - m.score) > 0.01 or e.raters <> m.raters
$$, 'RANK-19 every match score within 0.01, same rater counts');
select is((select count(*) from public.match_skill_scores),
          (select count(*) from private.expected_match_scores),
          'RANK-19 no match scores beyond the expected ones');

-- Rohan's all-7s batting in match 3 is dropped; his bowling there still counts.
select is(
  (select m.raters from public.match_skill_scores m join public.players p on p.id = m.player_id
    where p.display_name = 'Karan' and m.skill = 'bat'
      and m.match_id = 'f9000000-0000-4000-8000-000000000003'),
  (select count(*)::integer from public.match_ratings r
     join public.players e on e.id = r.ratee_id join public.players w on w.id = r.rater_id
    where e.display_name = 'Karan' and r.skill = 'bat' and w.display_name <> 'Rohan'
      and r.match_id = 'f9000000-0000-4000-8000-000000000003'),
  'RANK-15 straight-lined batting ignored');
select is(
  (select m.raters from public.match_skill_scores m join public.players p on p.id = m.player_id
    where p.display_name = 'Karan' and m.skill = 'bowl'
      and m.match_id = 'f9000000-0000-4000-8000-000000000003'),
  (select count(*)::integer from public.match_ratings r join public.players e on e.id = r.ratee_id
    where e.display_name = 'Karan' and r.skill = 'bowl'
      and r.match_id = 'f9000000-0000-4000-8000-000000000003'),
  'RANK-15 the straight-liner''s bowling still counts');
select is(
  (select count(*) from public.match_skill_scores m join public.players p on p.id = m.player_id
    where p.display_name = 'Kabir' and m.skill = 'bowl'
      and m.match_id = 'f9000000-0000-4000-8000-000000000005'),
  0::bigint, 'RANK-07 two raters: no match score in the full recompute');
-- Skips are absent rows, never zeros: every rater count is the real number of scores.
select is_empty($$
  select m.match_id, m.player_id, m.skill
    from public.match_skill_scores m
   where m.score < 1
      or m.raters > (select count(*) from public.match_ratings r
                      where r.match_id = m.match_id and r.ratee_id = m.player_id
                        and r.skill = m.skill)
$$, 'RANK-16 skips excluded, not counted as zero');
select is((select round(value::numeric, 4) from public.app_config where key = 'league_mean'),
  7.4737, 'RANK-21 recompute leaves league_mean (the Season 0 anchor) unchanged');

select is(
  (select count(*) from public.leaderboard_snapshots), 12::bigint,
  'RANK-19 one snapshot row per active player');
select is_empty($$
  select l.player_id
    from public.leaderboard_snapshots l
   where l.overall is distinct from round(private.overall_of(array[l.bat, l.bowl, l.field]), 2)
      or l.overall_rank is distinct from
         (select count(*) + 1 from public.leaderboard_snapshots o
           where o.snapshot_at = l.snapshot_at and o.overall > l.overall)
$$, 'RANK-17 snapshot overall is the mean of the skills, ranked high to low');

-- ---------------------------------------------------------------- determinism
create temp table first_run on commit drop as
  select player_id, skill, rating, rated_matches, season0_raters, provisional
    from public.skill_ratings;
create temp table first_scores on commit drop as select * from public.match_skill_scores;
do $$ begin perform public.recompute_ratings(); end $$;
select is_empty($$
  (select player_id, skill, rating, rated_matches, season0_raters, provisional
     from public.skill_ratings
   except select * from first_run)
  union all
  (select * from first_run
   except select player_id, skill, rating, rated_matches, season0_raters, provisional
     from public.skill_ratings)
$$, 'RANK-20 recompute twice: identical skill ratings');
select is_empty($$
  (select * from public.match_skill_scores except select * from first_scores)
  union all
  (select * from first_scores except select * from public.match_skill_scores)
$$, 'RANK-20 recompute twice: identical match scores');

-- ---------------------------------------------------------------- calibration robustness
-- Take one rater's match ratings out, recompute, compare, put them back.
create temp table held_out (like public.match_ratings) on commit drop;

insert into held_out select r.* from public.match_ratings r
  join public.players p on p.id = r.rater_id where p.display_name = 'Vikram';
delete from public.match_ratings where id in (select id from held_out);
do $$ begin perform public.recompute_ratings(); end $$;
select cmp_ok(
  (select max(abs(f.rating - s.rating)) from first_run f
     join public.skill_ratings s using (player_id, skill)),
  '<=', 0.1, 'RANK-13 the generous rater moves no rating by more than 0.1');
insert into public.match_ratings select * from held_out;
truncate held_out;

insert into held_out select r.* from public.match_ratings r
  join public.players p on p.id = r.rater_id where p.display_name = 'Meera';
delete from public.match_ratings where id in (select id from held_out);
do $$ begin perform public.recompute_ratings(); end $$;
select cmp_ok(
  (select max(abs(f.rating - s.rating)) from first_run f
     join public.skill_ratings s using (player_id, skill)),
  '<=', 0.1, 'RANK-14 the harsh rater moves no rating by more than 0.1');
insert into public.match_ratings select * from held_out;

-- ---------------------------------------------------------------- no prior, no matches
-- A player who joined after Season 0 and hasn't played has no rating, no overall and no rank.
insert into public.players (display_name, pin_hash) values ('Rank Newcomer', 'x');
do $$ begin perform public.recompute_ratings(); end $$;
select is(
  (select array_agg(s.rating) from public.skill_ratings s join public.players p on p.id = s.player_id
    where p.display_name = 'Rank Newcomer'),
  array[null, null, null]::numeric[], 'RANK-10 newcomer with no Season 0 and no matches: NULL');
select is(
  (select array[l.overall, l.overall_rank] from public.leaderboard_snapshots l
     join public.players p on p.id = l.player_id
    where p.display_name = 'Rank Newcomer' and l.snapshot_at = now()),
  array[null, null]::numeric[], 'RANK-24 no rated skill: no overall, no rank');
select is_empty($$
  select f.player_id from first_run f join public.skill_ratings s using (player_id, skill)
   where abs(f.rating - s.rating) > 0.000001
$$, 'RANK-20 an unrated newcomer changes nobody else''s rating');

select * from finish();
rollback;
