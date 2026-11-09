-- Copy plan (docs/copy-plan.md, approved 2026-11-10): teams go by their captain's name, so a
-- profile's match history says "Team Aman" instead of "Team A". Adds `captain` (the display name
-- of the captain of the player's team in that match) to each history row. Only a public name:
-- no rating, vote or rater data (ANON-07 lists the allowed keys).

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
