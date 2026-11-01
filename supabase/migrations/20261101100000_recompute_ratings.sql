-- Task 10: the ranking engine. Implements docs/PLAN.md → "Ranking pipeline" and its "Precise
-- definitions". supabase/tests/fixtures/pipeline.mjs computes the same numbers independently;
-- RANK-19 and RANK-25 check this SQL against it. Any later migration that changes rating logic is
-- named *_rating* so sim.yml re-runs the simulated seasons.

insert into public.app_config (key, value) values
  ('league_mean', '6.5'),     -- replaced by the Season 0 average at the reveal (Task 11)
  ('season0_decay', '0.93')
on conflict (key) do nothing;

-- A skill with neither a Season 0 prior nor a match score has no rating yet.
alter table public.skill_ratings alter column rating drop not null;

-- ---------------------------------------------------------------- pure helpers

create function private.config_numeric(p_key text)
returns numeric
language sql
stable
set search_path = public, private
as $$
  select value::numeric from public.app_config where key = p_key;
$$;

-- Season 0 tiers: 1 = 1–3, 2 = 4–6, 3 = 7–8, 4 = 9–10. NULL ("not sure") stays NULL.
create function private.tier_value(p_tier smallint)
returns numeric
language sql
immutable
as $$
  select case p_tier when 1 then 2.0 when 2 then 5.0 when 3 then 7.5 when 4 then 9.5 end;
$$;

-- How far a rater's average sits from the league's, shrunk toward 0 when they've rated little.
create function private.rater_offset(p_mean numeric, p_n integer, p_league_mean numeric, p_shrink numeric)
returns numeric
language sql
immutable
as $$
  select (p_mean - p_league_mean) * p_n / (p_n + p_shrink);
$$;

-- NULL below 3 scores; plain mean at 3–4; drop one at each end at 5–7, two at 8 or more.
create function private.trimmed_mean(p_scores numeric[])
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
  select case when max(n) >= 3 then avg(v) filter (where i > cut and i <= n - cut) end from t;
$$;

-- (w₀·prior + Σ wᵢ·sᵢ) / (w₀ + Σ wᵢ) with wᵢ = decay^kᵢ and w₀ = prior_weight × season0_decay^n,
-- n = number of scores. No prior means w₀ = 0; with no prior and no scores the result is NULL.
create function private.blend(
  p_prior numeric, p_scores numeric[], p_ks integer[],
  p_prior_weight numeric, p_decay numeric, p_season0_decay numeric
)
returns numeric
language sql
immutable
as $$
  with m as (
    select coalesce(sum(power(p_decay, k) * s), 0) as num,
           coalesce(sum(power(p_decay, k)), 0) as den,
           count(*) as n
      from unnest(p_scores, p_ks) as u(s, k)
  ), w as (
    select num, den,
           case when p_prior is null then 0 else p_prior_weight * power(p_season0_decay, n) end as w0
      from m
  )
  select case when w0 + den > 0 then (w0 * coalesce(p_prior, 0) + num) / (w0 + den) end from w;
$$;

-- A rater's scores for one skill in one match, identical across 4 or more ratees (e.g. all 7s).
create function private.is_straight_line(p_scores numeric[])
returns boolean
language sql
immutable
as $$
  select cardinality(p_scores) >= 4 and min(v) = max(v) from unnest(p_scores) as v;
$$;

-- Overall = mean of the skills that have a rating; NULL when none do.
create function private.overall_of(p_ratings numeric[])
returns numeric
language sql
immutable
as $$
  select avg(v) from unnest(p_ratings) as v;
$$;

-- Provisional until 3 rated matches or 5 Season 0 raters.
create function private.is_provisional(p_rated_matches integer, p_season0_raters integer)
returns boolean
language sql
immutable
as $$
  select p_rated_matches < 3 and p_season0_raters < 5;
$$;

-- ---------------------------------------------------------------- pipeline stages

-- Per (match, player, skill) score from closed matches: straight-line filter on raw scores,
-- then each rater's offset over everything of theirs that survived, then the trimmed mean of
-- calibrated scores (n ≥ 3). Only closed matches count: a match still in its 48-hour window
-- would otherwise show partial results, and late ratings for closed matches are picked up by
-- the next recompute. raters = calibrated scores before trimming. Unrounded.
create function private.match_scores_raw(p_league_mean numeric, p_shrink numeric)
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
           private.trimmed_mean(array_agg(s.score - o.off)) as score,
           count(*)::integer as raters
      from surviving s
      join offsets o on o.rater_id = s.rater_id
     group by s.match_id, s.ratee_id, s.skill
  )
  select g.match_id, g.ratee_id, g.skill, g.score, g.raters
    from grouped g
   where g.score is not null;
$$;

-- Per (player, skill) Season 0 prior: tier map, each rater's offset within Season 0, trimmed
-- mean (NULL below 3 raters, which means no prior).
create function private.season0_priors(p_league_mean numeric, p_shrink numeric)
returns table (player_id uuid, skill public.skill, prior numeric)
language sql
stable
set search_path = public, private
as $$
  with s0 as (
    select r.rater_id, r.ratee_id, r.skill, private.tier_value(r.tier) as v
      from public.season0_ratings r
     where r.tier is not null
  ), offsets as (
    select s.rater_id,
           private.rater_offset(avg(s.v), count(*)::integer, p_league_mean, p_shrink) as off
      from s0 s
     group by s.rater_id
  )
  select s.ratee_id, s.skill, private.trimmed_mean(array_agg(s.v - o.off))
    from s0 s
    join offsets o on o.rater_id = s.rater_id
   group by s.ratee_id, s.skill;
$$;

revoke all on function private.config_numeric(text) from public, anon, authenticated;
revoke all on function private.tier_value(smallint) from public, anon, authenticated;
revoke all on function private.rater_offset(numeric, integer, numeric, numeric) from public, anon, authenticated;
revoke all on function private.trimmed_mean(numeric[]) from public, anon, authenticated;
revoke all on function private.blend(numeric, numeric[], integer[], numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function private.is_straight_line(numeric[]) from public, anon, authenticated;
revoke all on function private.overall_of(numeric[]) from public, anon, authenticated;
revoke all on function private.is_provisional(integer, integer) from public, anon, authenticated;
revoke all on function private.match_scores_raw(numeric, numeric) from public, anon, authenticated;
revoke all on function private.season0_priors(numeric, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------- recompute_ratings()

-- Rewrites match_skill_scores and skill_ratings from scratch, then records a leaderboard
-- snapshot, all in the caller's transaction. Deterministic: same data, same results. The
-- `create or replace` keeps the revokes from the Task 3 stub.
create or replace function public.recompute_ratings()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_league_mean   numeric := private.config_numeric('league_mean');
  v_shrink        numeric := private.config_numeric('offset_shrink');
  v_prior_weight  numeric := private.config_numeric('prior_weight');
  v_decay         numeric := private.config_numeric('decay');
  v_season0_decay numeric := private.config_numeric('season0_decay');
begin
  -- One recompute at a time (tick and the Season 0 reveal can both call it).
  perform pg_advisory_xact_lock(hashtext('public.recompute_ratings'));

  delete from public.match_skill_scores where true;

  with raw as (
    select * from private.match_scores_raw(v_league_mean, v_shrink)
  ), saved as (
    -- A data-modifying CTE runs exactly once whether or not it is referenced.
    insert into public.match_skill_scores (match_id, player_id, skill, score, raters)
    select r.match_id, r.player_id, r.skill, round(r.score, 2), r.raters from raw r
    returning 1
  ), ordered as (
    -- k = later matches in which the player has a score for the same skill.
    select r.player_id, r.skill, r.score,
           (count(*) over (partition by r.player_id, r.skill
                           order by coalesce(m.started_at, m.starts_at), r.match_id
                           rows between 1 following and unbounded following))::integer as k
      from raw r
      join public.matches m on m.id = r.match_id
  ), priors as (
    select * from private.season0_priors(v_league_mean, v_shrink)
  ), counts as (
    select p.id as player_id,
           (select count(distinct r.match_id) from raw r where r.player_id = p.id)::integer as rated_matches,
           (select count(distinct s.rater_id) from public.season0_ratings s
             where s.ratee_id = p.id and s.tier is not null)::integer as season0_raters
      from public.players p
  ), blended as (
    select c.player_id, sk.skill, c.rated_matches, c.season0_raters,
           private.blend(
             pr.prior,
             coalesce((select array_agg(o.score order by o.k desc) from ordered o
                        where o.player_id = c.player_id and o.skill = sk.skill), '{}'),
             coalesce((select array_agg(o.k order by o.k desc) from ordered o
                        where o.player_id = c.player_id and o.skill = sk.skill), '{}'),
             v_prior_weight, v_decay, v_season0_decay) as rating
      from counts c
      cross join unnest(enum_range(null::public.skill)) as sk(skill)
      left join priors pr on pr.player_id = c.player_id and pr.skill = sk.skill
  )
  insert into public.skill_ratings
    (player_id, skill, rating, rated_matches, season0_raters, provisional, updated_at)
  select b.player_id, b.skill, round(b.rating, 2), b.rated_matches, b.season0_raters,
         private.is_provisional(b.rated_matches, b.season0_raters), now()
    from blended b
  on conflict (player_id, skill) do update
     set rating = excluded.rating,
         rated_matches = excluded.rated_matches,
         season0_raters = excluded.season0_raters,
         provisional = excluded.provisional,
         updated_at = excluded.updated_at;

  -- Overall = mean of the rated skills; players with none get no overall and no rank.
  insert into public.leaderboard_snapshots
    (snapshot_at, player_id, bat, bowl, field, overall, overall_rank, rated_matches, provisional)
  select now(), s.player_id, s.bat, s.bowl, s.field, s.overall,
         case when s.overall is not null
              then rank() over (order by s.overall desc nulls last) end,
         s.rated_matches, s.provisional
    from (
      select k.*, round(private.overall_of(array[k.bat, k.bowl, k.field]), 2) as overall
        from (
          select sr.player_id,
                 max(sr.rating) filter (where sr.skill = 'bat') as bat,
                 max(sr.rating) filter (where sr.skill = 'bowl') as bowl,
                 max(sr.rating) filter (where sr.skill = 'field') as field,
                 max(sr.rated_matches) as rated_matches,
                 bool_and(sr.provisional) as provisional
            from public.skill_ratings sr
            join public.players p on p.id = sr.player_id and p.active
           group by sr.player_id
        ) k
    ) s
  on conflict (snapshot_at, player_id) do update
     set bat = excluded.bat, bowl = excluded.bowl, field = excluded.field,
         overall = excluded.overall, overall_rank = excluded.overall_rank,
         rated_matches = excluded.rated_matches, provisional = excluded.provisional;
end;
$$;
