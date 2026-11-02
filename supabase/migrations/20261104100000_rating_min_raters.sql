-- A match score now needs 4 raters, not 3 (decision 2026-11-02, Jerry). With 3, a newcomer's
-- rating after one match is the plain mean of those 3 scores, so two raters comparing notes could
-- work out the third's. Season 0 priors still need 3. pipeline.mjs: MIN_MATCH_RATERS.

-- trimmed_mean with an explicit minimum; the one-argument form keeps the Season 0 minimum of 3.
create function private.trimmed_mean(p_scores numeric[], p_min integer)
returns numeric
language sql
immutable
as $$
  with s as (
    select v, row_number() over (order by v) as i, count(*) over () as n
      from unnest(p_scores) as v
     where v is not null
  ), t as (
    select v, i, n, case when n >= 8 then 2 when n >= 5 then 1 else 0 end as cut from s
  )
  select case when max(n) >= p_min then avg(v) filter (where i > cut and i <= n - cut) end from t;
$$;
revoke all on function private.trimmed_mean(numeric[], integer) from public, anon, authenticated;

create or replace function private.trimmed_mean(p_scores numeric[])
returns numeric
language sql
immutable
as $$
  select private.trimmed_mean(p_scores, 3);
$$;

-- As in 20261101100000_recompute_ratings.sql, with the 4-rater minimum on the trimmed mean.
create or replace function private.match_scores_raw(p_league_mean numeric, p_shrink numeric)
returns table (match_id uuid, player_id uuid, skill public.skill, score numeric, raters integer)
language sql
stable
set search_path = public, private
as $$
  with closed_ratings as (
    select mr.match_id, mr.rater_id, mr.ratee_id, mr.skill, mr.score::numeric as score
      from public.match_ratings mr
      join public.matches m on m.id = mr.match_id
     where m.status = 'closed'
  ), straight as (
    select c.match_id, c.rater_id, c.skill
      from closed_ratings c
     group by c.match_id, c.rater_id, c.skill
    having private.is_straight_line(array_agg(c.score))
  ), surviving as (
    select c.*
      from closed_ratings c
     where not exists (
       select 1 from straight s
        where s.match_id = c.match_id and s.rater_id = c.rater_id and s.skill = c.skill)
  ), offsets as (
    select s.rater_id,
           private.rater_offset(avg(s.score), count(*)::integer, p_league_mean, p_shrink) as off
      from surviving s
     group by s.rater_id
  ), grouped as (
    select s.match_id, s.ratee_id, s.skill,
           private.trimmed_mean(array_agg(s.score - o.off), 4) as score,
           count(*)::integer as raters
      from surviving s
      join offsets o on o.rater_id = s.rater_id
     group by s.match_id, s.ratee_id, s.skill
  )
  select g.match_id, g.ratee_id, g.skill, g.score, g.raters
    from grouped g
   where g.score is not null;
$$;
