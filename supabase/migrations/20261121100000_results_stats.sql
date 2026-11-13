-- Task 43 (Phase 6g, play first): every match gets a result, and every player gets stats from
-- the live score. End match asks "Who won?" when nobody kept score; a live score always wins
-- over that answer. Stats are public match facts only (rosters, results, balls): no rating,
-- rater or vote data ever reaches them (ANON-* and STAT-06).

alter table public.matches
  add column winner text check (winner in ('A', 'B', 'tie'));
comment on column public.matches.winner is
  'Who won when the match had no live score: A, B or tie (null = not answered). The score wins.';

-- live → over, by anyone in the match, with the answer to "Who won?" when nothing was scored.
drop function public.mark_over(uuid);
create function public.mark_over(p_match_id uuid, p_winner text default null)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  if p_winner is not null and p_winner not in ('A', 'B', 'tie') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.matches
     set status = 'over', over_at = now(),
         winner = case when exists (select 1 from public.innings where match_id = p_match_id)
                       then null else p_winner end
   where id = p_match_id;
end;
$$;
revoke all on function public.mark_over(uuid, text) from public, anon;
grant execute on function public.mark_over(uuid, text) to authenticated;

-- As in 20261118100000_profile_scores.sql, plus: with no live score, the answer to "Who won?"
-- gives the result (and no runs).
create or replace function private.match_score_for(p_match_id uuid, p_team char(1))
returns jsonb
language sql
stable
set search_path = public, private
as $$
  with inn as (
    select i.batting_team, i.ended_at, t.runs, t.wickets, t.legal_balls
      from public.innings i, private.innings_totals(i.id) t
     where i.match_id = p_match_id),
  mine as (select * from inn where batting_team = p_team),
  theirs as (select * from inn where batting_team <> p_team),
  answered as (select winner from public.matches where id = p_match_id)
  select case
    when p_team is null then null
    when not exists (select 1 from inn) then
      case when (select winner from answered) is null then null
           else jsonb_build_object(
             'runs', null, 'wickets', null, 'balls', null,
             'opp_runs', null, 'opp_wickets', null, 'opp_balls', null,
             'result', case when (select winner from answered) = 'tie' then 'tie'
                            when (select winner from answered) = p_team then 'won'
                            else 'lost' end)
      end
    else jsonb_build_object(
      'runs', (select runs from mine), 'wickets', (select wickets from mine),
      'balls', (select legal_balls from mine),
      'opp_runs', (select runs from theirs), 'opp_wickets', (select wickets from theirs),
      'opp_balls', (select legal_balls from theirs),
      'result', case
        when (select count(*) from inn where ended_at is not null) < 2 then null
        when (select runs from mine) > (select runs from theirs) then 'won'
        when (select runs from mine) < (select runs from theirs) then 'lost'
        else 'tie' end)
  end
$$;
revoke all on function private.match_score_for(uuid, char) from public, anon, authenticated;

-- A player's record from finished matches (over or closed). Counting:
--   played: matches they were in; won / lost / tied: from the result (score, else the answer).
--   batting (scored matches): innings = innings they were at the crease; balls = faced
--     (wides aren't); outs; highest = most runs in one innings; average = runs / outs;
--     strike rate = runs per 100 balls.
--   bowling: balls = legal balls; runs = everything off their bowling (extras included);
--     wickets = bowled, caught, stumped (not run outs); economy = runs per 6 balls; best =
--     most wickets in an innings, fewest runs for them.
--   fielding: catches, run outs and stumpings they were the fielder for.
create function public.get_player_stats(p_player_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_name text;
  v_out jsonb;
begin
  perform private.current_player_id();
  select display_name into v_name from public.players where id = p_player_id;
  if v_name is null then
    return null;
  end if;

  with played as (
    select m.id, coalesce(m.started_at, m.starts_at) as played_at, mp.team, m.captain_a, m.captain_b
      from public.matches m
      join public.match_participants mp
        on mp.match_id = m.id and mp.player_id = p_player_id and mp.left_at is null
     where m.status in ('over', 'closed')),
  res as (select p.*, private.match_score_for(p.id, p.team) as score from played p),
  b as (
    select bl.*
      from public.balls bl
      join public.innings i on i.id = bl.innings_id
      join played p on p.id = i.match_id),
  bat_inn as (
    select innings_id, coalesce(sum(runs) filter (where batter_id = p_player_id), 0) as runs
      from b where p_player_id in (batter_id, non_striker_id)
     group by innings_id),
  bowl_inn as (
    select innings_id,
           count(*) filter (where wicket in ('bowled', 'caught', 'stumped')) as wickets,
           sum(runs + extra_runs) as runs
      from b where bowler_id = p_player_id
     group by innings_id),
  bat as (
    select coalesce(sum(runs) filter (where batter_id = p_player_id), 0)::integer as runs,
           (count(*) filter (where batter_id = p_player_id and extra is distinct from 'wide'))::integer as balls,
           (count(*) filter (where batter_id = p_player_id and runs = 4))::integer as fours,
           (count(*) filter (where batter_id = p_player_id and runs = 6))::integer as sixes,
           (count(*) filter (where out_id = p_player_id))::integer as outs
      from b),
  bowl as (
    select (count(*) filter (where legal))::integer as balls,
           coalesce(sum(runs + extra_runs), 0)::integer as runs,
           (count(*) filter (where wicket in ('bowled', 'caught', 'stumped')))::integer as wickets
      from b where bowler_id = p_player_id),
  field as (
    select (count(*) filter (where wicket = 'caught'))::integer as catches,
           (count(*) filter (where wicket = 'run_out'))::integer as run_outs,
           (count(*) filter (where wicket = 'stumped'))::integer as stumpings
      from b where fielder_id = p_player_id)
  select jsonb_build_object(
    'player_id', p_player_id,
    'display_name', v_name,
    'played', (select count(*) from played),
    'won', (select count(*) from res where score ->> 'result' = 'won'),
    'lost', (select count(*) from res where score ->> 'result' = 'lost'),
    'tied', (select count(*) from res where score ->> 'result' = 'tie'),
    'batting', (select jsonb_build_object(
        'innings', (select count(*) from bat_inn),
        'runs', bat.runs, 'balls', bat.balls, 'fours', bat.fours, 'sixes', bat.sixes,
        'outs', bat.outs,
        'highest', (select max(runs) from bat_inn),
        'average', case when bat.outs > 0 then round(bat.runs::numeric / bat.outs, 2) end,
        'strike_rate', case when bat.balls > 0 then round(bat.runs::numeric * 100 / bat.balls, 2) end)
      from bat),
    'bowling', (select jsonb_build_object(
        'balls', bowl.balls, 'runs', bowl.runs, 'wickets', bowl.wickets,
        'economy', case when bowl.balls > 0 then round(bowl.runs::numeric * 6 / bowl.balls, 2) end,
        'best', (select jsonb_build_object('wickets', wickets, 'runs', runs)
                   from bowl_inn order by wickets desc, runs asc limit 1))
      from bowl),
    'fielding', (select jsonb_build_object(
        'catches', field.catches, 'run_outs', field.run_outs, 'stumpings', field.stumpings)
      from field),
    'history', (select coalesce(jsonb_agg(jsonb_build_object(
        'match_id', r.id, 'played_at', r.played_at, 'team', r.team,
        'captain', (select c.display_name from public.players c
                     where c.id = case r.team when 'A' then r.captain_a when 'B' then r.captain_b end),
        'score', r.score) order by r.played_at desc), '[]'::jsonb)
      from res r))
    into v_out;
  return v_out;
end;
$$;
revoke all on function public.get_player_stats(uuid) from public, anon;
grant execute on function public.get_player_stats(uuid) to authenticated;

-- The latest finished matches for Home, newest first: the captains and the result from Team A's
-- side (score when kept, else the answer to "Who won?").
create function public.get_recent_results(p_limit integer default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at desc), '[]'::jsonb)
      from (select m.id as match_id, m.starts_at, m.venue,
                   (select display_name from public.players where id = m.captain_a) as captain_a,
                   (select display_name from public.players where id = m.captain_b) as captain_b,
                   private.match_score_for(m.id, 'A') as score
              from public.matches m
             where m.status in ('over', 'closed')
             order by m.starts_at desc
             limit greatest(1, least(coalesce(p_limit, 5), 20))) x);
end;
$$;
revoke all on function public.get_recent_results(integer) from public, anon;
grant execute on function public.get_recent_results(integer) to authenticated;
