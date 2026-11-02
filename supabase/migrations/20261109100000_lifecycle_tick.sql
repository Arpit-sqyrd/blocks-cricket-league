-- Task 17: ready check, match over, play again, and the tick() job (docs/PLAN.md → state machine
-- and "Match days"). tick() runs every 5 minutes and is idempotent: each rule re-checks status.

create function private.require_captain(p_match public.matches, p_player_id uuid)
returns void
language plpgsql
immutable
as $$
begin
  if p_player_id is distinct from p_match.captain_a and p_player_id is distinct from p_match.captain_b then
    raise exception using errcode = 'P0001', message = 'NOT_CAPTAIN';
  end if;
end;
$$;
revoke all on function private.require_captain(public.matches, uuid) from public, anon, authenticated;

create function private.active_count(p_match_id uuid)
returns integer
language sql
stable
set search_path = public, private
as $$
  select count(*)::integer from public.match_participants where match_id = p_match_id and left_at is null;
$$;
revoke all on function private.active_count(uuid) from public, anon, authenticated;

-- teams_set → live: the roster locks (joining and leaving stop) and pending trades are void.
create function private.go_live(p_match_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
begin
  update public.matches set status = 'live', started_at = now()
   where id = p_match_id and status = 'teams_set';
  update public.trades set status = 'void', resolved_at = now()
   where match_id = p_match_id and status = 'pending';
end;
$$;
revoke all on function private.go_live(uuid) from public, anon, authenticated;

-- Ready check: each captain presses once; when both have, the match goes live. Refused while
-- fewer than min_players are in (MR-08).
create function public.press_start(p_match_id uuid)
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
  perform private.require_captain(v_match, v_me);
  if v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if private.active_count(p_match_id) < private.config_numeric('min_players') then
    raise exception using errcode = 'P0001', message = 'NOT_ENOUGH_PLAYERS';
  end if;

  update public.matches
     set a_start_at = case when v_me = captain_a then coalesce(a_start_at, now()) else a_start_at end,
         b_start_at = case when v_me = captain_b then coalesce(b_start_at, now()) else b_start_at end
   where id = p_match_id
  returning * into v_match;
  if v_match.a_start_at is not null and v_match.b_start_at is not null then
    perform private.go_live(p_match_id);
  end if;
end;
$$;
revoke all on function public.press_start(uuid) from public, anon;
grant execute on function public.press_start(uuid) to authenticated;

-- live → over: the rating window opens. The rating push waits for each player's last game of the
-- day (Task 18).
create function public.mark_over(p_match_id uuid)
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
  perform private.require_captain(v_match, v_me);
  if v_match.status <> 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.matches set status = 'over', over_at = now() where id = p_match_id;
end;
$$;
revoke all on function public.mark_over(uuid) from public, anon;
grant execute on function public.mark_over(uuid) to authenticated;

-- The next game of the day, for 2 hours after over: everyone from the locked roster is in. Same
-- sides copies captains and teams straight to teams_set (no new captaincy); new sides opens a
-- 5-minute captain vote.
create function public.play_again(p_match_id uuid, p_new_sides boolean)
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
  perform private.require_captain(v_match, v_me);
  if v_match.status <> 'over' or now() > v_match.over_at + interval '2 hours' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;

  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b, vote_closes_at)
  values (v_me, now(), v_match.venue,
          case when p_new_sides then 'matchup_vote' else 'teams_set' end::public.match_status,
          case when p_new_sides then null else v_match.captain_a end,
          case when p_new_sides then null else v_match.captain_b end,
          case when p_new_sides then now() + interval '5 minutes' end)
  returning id into v_id;

  insert into public.match_participants (match_id, player_id, team, joined_at)
  select v_id, player_id, case when p_new_sides then null else team end, now()
    from public.match_participants
   where match_id = p_match_id and left_at is null;

  if p_new_sides then
    perform private.suggest_matchups(v_id);
  end if;
  return v_id;
end;
$$;
revoke all on function public.play_again(uuid, boolean) from public, anon;
grant execute on function public.play_again(uuid, boolean) to authenticated;

-- Which game of its match day this is (1, 2, 3), for "Game 2 today".
create function private.game_of_day(p_match_id uuid)
returns integer
language sql
stable
set search_path = public, private
as $$
  select count(*)::integer
    from public.matches o, public.matches m
   where m.id = p_match_id and o.status <> 'cancelled'
     and private.match_day(o.starts_at) = private.match_day(m.starts_at)
     and (o.starts_at, o.id) <= (m.starts_at, m.id);
$$;
revoke all on function private.game_of_day(uuid) from public, anon, authenticated;

create or replace function public.get_team_balance(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return private.team_balance(p_match_id) || jsonb_build_object(
    'game_of_day', private.game_of_day(p_match_id),
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object('player_id', mp.player_id, 'overall', l.overall)), '[]'::jsonb)
        from public.match_participants mp
        cross join private.current_snapshots() s
        left join public.leaderboard_snapshots l
               on l.snapshot_at = s.current_at and l.player_id = mp.player_id
       where mp.match_id = p_match_id and mp.left_at is null));
end;
$$;

-- ---------------------------------------------------------------- tick()
-- Each rule only moves rows still in the state it expects, so a second call does nothing.
create or replace function public.tick()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_id uuid;
  v_closed integer;
begin
  perform private.reveal_season0();

  -- Requests that never reached the quorum by their start time.
  update public.matches set status = 'cancelled'
   where status = 'proposed' and starts_at <= now();

  perform private.close_due_matchup_votes();

  -- One captain pressed start 15 minutes ago and the other never did.
  for v_id in
    select id from public.matches
     where status = 'teams_set'
       and least(coalesce(a_start_at, 'infinity'), coalesce(b_start_at, 'infinity')) <= now() - interval '15 minutes'
       and private.active_count(id) >= private.config_numeric('min_players')
  loop
    perform private.go_live(v_id);
  end loop;

  update public.matches set status = 'over', over_at = now()
   where status = 'live' and started_at <= now() - interval '3 hours';

  update public.matches set status = 'closed', closed_at = now()
   where status = 'over' and over_at <= now() - interval '48 hours';
  get diagnostics v_closed = row_count;
  if v_closed > 0 then
    perform public.recompute_ratings();
  end if;
end;
$$;

select cron.schedule('tick', '*/5 * * * *', 'select public.tick()');
