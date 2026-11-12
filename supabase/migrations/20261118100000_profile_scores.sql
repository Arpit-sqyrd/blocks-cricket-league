-- Match history is about the match, not ratings (Jerry, 2026-11-12): each history row gains the
-- match score from the live score, seen from the player's team. The per-match ratings stay in
-- the entry for the Form chart (trend) but the history list no longer shows them.
-- score: null when nobody scored the match or the player had no team; otherwise
--   { runs, wickets, balls }            for the player's team (null side if it didn't bat)
--   { opp_runs, opp_wickets, opp_balls } for the other team
--   result: 'won' | 'lost' | 'tie' | null (null until both innings are done)
-- Public match facts only: no rating, vote or rater data (ANON-07).

create function private.match_score_for(p_match_id uuid, p_team char(1))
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

create or replace function private.profile_history(p_player_id uuid)
returns table (played_at timestamptz, scored boolean, entry jsonb)
language sql
stable
set search_path = public, private
as $$
  select coalesce(m.started_at, m.starts_at),
         exists (select 1 from public.match_skill_scores s
                  where s.match_id = m.id and s.player_id = p_player_id),
         jsonb_build_object(
           'match_id', m.id,
           'played_at', coalesce(m.started_at, m.starts_at),
           'team', mp.team,
           'captain', (select c.display_name from public.players c
                        where c.id = case mp.team when 'A' then m.captain_a
                                                  when 'B' then m.captain_b end),
           'score', private.match_score_for(m.id, mp.team),
           'raters', (select max(s.raters) from public.match_skill_scores s
                       where s.match_id = m.id and s.player_id = p_player_id),
           'bat', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'bat' and s.raters >= 4),
           'bowl', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'bowl' and s.raters >= 4),
           'field', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'field' and s.raters >= 4))
    from public.matches m
    join public.match_participants mp
      on mp.match_id = m.id and mp.player_id = p_player_id and mp.left_at is null
   where m.status = 'closed';
$$;
revoke all on function private.profile_history(uuid) from public, anon, authenticated;
