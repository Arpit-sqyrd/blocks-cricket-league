-- Task 16: captain trades and team balance. A captain offers one of theirs for one of the other
-- side's; the other captain accepts or rejects. Captains can't be traded; one pending trade per
-- match. Balance numbers are team aggregates only.

-- Per-team skill averages, the plain gap Σ_skill |avgA − avgB| and "% even"
-- (max(0, round(100 − evenness_k × gap))), optionally with two players swapped (a preview).
create function private.team_balance(p_match_id uuid, p_swap_a uuid default null, p_swap_b uuid default null)
returns jsonb
language sql
stable
set search_path = public, private
as $$
  with v as (
    select player_id, bat, bowl, field,
           case when player_id = p_swap_a then 'B' when player_id = p_swap_b then 'A' else team end as side
      from private.balance_values(p_match_id)
  ), t as (
    select avg(bat) filter (where side = 'A') as a_bat, avg(bowl) filter (where side = 'A') as a_bowl,
           avg(field) filter (where side = 'A') as a_field,
           avg(bat) filter (where side = 'B') as b_bat, avg(bowl) filter (where side = 'B') as b_bowl,
           avg(field) filter (where side = 'B') as b_field
      from v
  ), g as (
    select t.*, abs(a_bat - b_bat) + abs(a_bowl - b_bowl) + abs(a_field - b_field) as gap from t
  )
  select jsonb_build_object(
           'a', jsonb_build_object('bat', round(a_bat::numeric, 2), 'bowl', round(a_bowl::numeric, 2),
                                   'field', round(a_field::numeric, 2)),
           'b', jsonb_build_object('bat', round(b_bat::numeric, 2), 'bowl', round(b_bowl::numeric, 2),
                                   'field', round(b_field::numeric, 2)),
           'gap', round(gap::numeric, 2),
           'evenness', case when gap is not null then greatest(0, round(100 - coalesce(
                         private.config_numeric('evenness_k'), 15) * gap::numeric))::integer end)
    from g;
$$;
revoke all on function private.team_balance(uuid, uuid, uuid) from public, anon, authenticated;

-- Team averages, % even and each player's overall from the latest leaderboard snapshot (NULL when
-- unrated) for the Teams screen. Aggregates and public ratings only.
create function public.get_team_balance(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return private.team_balance(p_match_id) || jsonb_build_object(
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object('player_id', mp.player_id, 'overall', l.overall)), '[]'::jsonb)
        from public.match_participants mp
        cross join private.current_snapshots() s
        left join public.leaderboard_snapshots l
               on l.snapshot_at = s.current_at and l.player_id = mp.player_id
       where mp.match_id = p_match_id and mp.left_at is null));
end;
$$;
revoke all on function public.get_team_balance(uuid) from public, anon;
grant execute on function public.get_team_balance(uuid) to authenticated;

-- Checks a give/get pair for this match: give on p_side, get on the other, neither a captain.
create function private.check_trade(p_match public.matches, p_side char(1), p_give uuid, p_get uuid)
returns void
language plpgsql
stable
set search_path = public, private
as $$
begin
  if p_give in (p_match.captain_a, p_match.captain_b) or p_get in (p_match.captain_a, p_match.captain_b)
     or not exists (select 1 from public.match_participants
                     where match_id = p_match.id and player_id = p_give and left_at is null and team = p_side)
     or not exists (select 1 from public.match_participants
                     where match_id = p_match.id and player_id = p_get and left_at is null
                       and team = case p_side when 'A' then 'B' else 'A' end) then
    raise exception using errcode = 'P0001', message = 'BAD_TRADE';
  end if;
end;
$$;
revoke all on function private.check_trade(public.matches, char, uuid, uuid) from public, anon, authenticated;

create function public.preview_trade(p_match_id uuid, p_give uuid, p_get uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_match public.matches%rowtype;
  v_side char(1);
begin
  perform private.current_player_id();
  select * into v_match from public.matches where id = p_match_id;
  select team into v_side from public.match_participants
   where match_id = p_match_id and player_id = p_give and left_at is null;
  perform private.check_trade(v_match, coalesce(v_side, 'A'), p_give, p_get);
  return jsonb_build_object(
    'before', private.team_balance(p_match_id) -> 'evenness',
    'after', private.team_balance(p_match_id,
                                  case v_side when 'A' then p_give else p_get end,
                                  case v_side when 'A' then p_get else p_give end) -> 'evenness');
end;
$$;
revoke all on function public.preview_trade(uuid, uuid, uuid) from public, anon;
grant execute on function public.preview_trade(uuid, uuid, uuid) to authenticated;

create function public.propose_trade(p_match_id uuid, p_give uuid, p_get uuid)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_id uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_me is distinct from v_match.captain_a and v_me is distinct from v_match.captain_b then
    raise exception using errcode = 'P0001', message = 'NOT_CAPTAIN';
  end if;
  if v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.check_trade(v_match, case when v_me = v_match.captain_a then 'A' else 'B' end,
                              p_give, p_get);
  if exists (select 1 from public.trades where match_id = p_match_id and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'TRADE_PENDING';
  end if;
  insert into public.trades (match_id, proposed_by, give_player, get_player)
  values (p_match_id, v_me, p_give, p_get)
  returning id into v_id;
  insert into public.notification_outbox (player_id, kind, payload)
  values (case when v_me = v_match.captain_a then v_match.captain_b else v_match.captain_a end,
          'trade_proposed', jsonb_build_object('match_id', p_match_id, 'trade_id', v_id));
  return v_id;
end;
$$;
revoke all on function public.propose_trade(uuid, uuid, uuid) from public, anon;
grant execute on function public.propose_trade(uuid, uuid, uuid) to authenticated;

-- The other captain accepts (the two players swap sides) or rejects. A trade whose players have
-- since left or moved is void.
create function public.respond_trade(p_trade_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_trade public.trades%rowtype;
  v_match public.matches%rowtype;
  v_side char(1);
begin
  select * into v_trade from public.trades where id = p_trade_id for update;
  select * into v_match from public.matches where id = v_trade.match_id for update;
  if v_trade.id is null
     or v_me not in (v_match.captain_a, v_match.captain_b) or v_me = v_trade.proposed_by then
    raise exception using errcode = 'P0001', message = 'NOT_CAPTAIN';
  end if;
  if v_trade.status <> 'pending' or v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;

  if not p_accept then
    update public.trades set status = 'rejected', resolved_at = now() where id = p_trade_id;
    return;
  end if;

  v_side := case when v_trade.proposed_by = v_match.captain_a then 'A' else 'B' end;
  begin
    perform private.check_trade(v_match, v_side, v_trade.give_player, v_trade.get_player);
  exception when others then
    update public.trades set status = 'void', resolved_at = now() where id = p_trade_id;
    return;
  end;
  update public.match_participants
     set team = case when player_id = v_trade.give_player then (case v_side when 'A' then 'B' else 'A' end)
                     else v_side end
   where match_id = v_trade.match_id and player_id in (v_trade.give_player, v_trade.get_player);
  update public.trades set status = 'accepted', resolved_at = now() where id = p_trade_id;
end;
$$;
revoke all on function public.respond_trade(uuid, boolean) from public, anon;
grant execute on function public.respond_trade(uuid, boolean) to authenticated;

create function public.withdraw_trade(p_trade_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_trade public.trades%rowtype;
begin
  select * into v_trade from public.trades where id = p_trade_id for update;
  if v_trade.id is null or v_trade.proposed_by <> v_me then
    raise exception using errcode = 'P0001', message = 'NOT_CAPTAIN';
  end if;
  if v_trade.status <> 'pending' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.trades set status = 'withdrawn', resolved_at = now() where id = p_trade_id;
end;
$$;
revoke all on function public.withdraw_trade(uuid) from public, anon;
grant execute on function public.withdraw_trade(uuid) to authenticated;
