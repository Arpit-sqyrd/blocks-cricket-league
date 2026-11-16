-- Results come only from the match (Jerry, 2026-11-16: "Win/Loss is decided by match result,
-- not by someone"). This reverses the "Who won?" answer from 20261121100000_results_stats.sql:
--   - mark_over keeps its (match, winner) signature so older app versions still work, but never
--     stores a winner.
--   - match_score_for, and so get_player_stats, get_recent_results and profile history, read the
--     result from the live score only. A match nobody scored has no result.
-- matches.winner stays, with any values already in it, but nothing reads or writes it any more.

comment on column public.matches.winner is
  'Unused since 20261122100000_results_from_score.sql: results come only from the live score.';

create or replace function public.mark_over(p_match_id uuid, p_winner text default null)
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
  -- p_winner is accepted from older clients and ignored.
  update public.matches set status = 'over', over_at = now() where id = p_match_id;
end;
$$;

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
  theirs as (select * from inn where batting_team <> p_team)
  select case
    when p_team is null or not exists (select 1 from inn) then null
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
