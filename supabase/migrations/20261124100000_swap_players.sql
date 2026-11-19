-- Task 47 (match day, simplified): "Swap Players" on the Teams are set screen swaps two players on
-- opposite sides in one step, so the sides are never briefly uneven (two move_player calls would
-- make 4 v 2 for a moment, and a second phone could start in between). Same rules as move_player:
-- any participant, teams_set only, never a captain, never while picks are left.

create function public.swap_players(p_match_id uuid, p_player_a uuid, p_player_b uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_team_a char(1);
  v_team_b char(1);
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_participant(p_match_id, p_player_a);
  perform private.require_participant(p_match_id, p_player_b);
  if p_player_a in (v_match.captain_a, v_match.captain_b)
     or p_player_b in (v_match.captain_a, v_match.captain_b) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if private.picks_left(p_match_id) > 0 then
    raise exception using errcode = 'P0001', message = 'PICKS_LEFT';
  end if;
  select team into v_team_a from public.match_participants
   where match_id = p_match_id and player_id = p_player_a;
  select team into v_team_b from public.match_participants
   where match_id = p_match_id and player_id = p_player_b;
  if v_team_a is null or v_team_b is null or v_team_a = v_team_b then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.match_participants
     set team = case player_id when p_player_a then v_team_b else v_team_a end
   where match_id = p_match_id and player_id in (p_player_a, p_player_b);
  return private.team_balance(p_match_id);
end;
$$;
revoke all on function public.swap_players(uuid, uuid, uuid) from public, anon;
grant execute on function public.swap_players(uuid, uuid, uuid) to authenticated;
