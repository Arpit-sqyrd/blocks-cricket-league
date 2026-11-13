-- Task 42 (Phase 6g, play first): with ratings off there is nothing to balance on, so two
-- captains pick their teams in turns, the way it's done at the ground. Anyone in the match taps
-- the picks (one phone is enough). The app tosses for first pick; after that the smaller side
-- picks (A, B, A, B…), so an odd player out goes to the side with fewer. With ratings on,
-- nothing changes: make_teams still balances.

alter table public.matches
  add column first_pick char(1) check (first_pick in ('A', 'B'));
comment on column public.matches.first_pick is
  'Ratings off: the side that won the toss and picks first. Null when teams are balanced.';
alter table public.match_participants add column picked_at timestamptz;
comment on column public.match_participants.picked_at is
  'Ratings off: when a captain picked this player (undo_pick takes back the latest).';

-- Players in the match not on a side yet (the pool). Zero once picking is done.
create function private.picks_left(p_match_id uuid)
returns integer
language sql
stable
set search_path = public, private
as $$
  select count(*)::integer from public.match_participants
   where match_id = p_match_id and left_at is null and team is null
$$;
revoke all on function private.picks_left(uuid) from public, anon, authenticated;

-- Whose pick it is: the smaller side; level → the toss winner.
create function private.pick_turn(p_match_id uuid)
returns char(1)
language sql
stable
set search_path = public, private
as $$
  select case when c.a < c.b then 'A' when c.b < c.a then 'B' else coalesce(m.first_pick, 'A') end
    from public.matches m,
         (select count(*) filter (where team = 'A') as a, count(*) filter (where team = 'B') as b
            from public.match_participants
           where match_id = p_match_id and left_at is null) c
   where m.id = p_match_id
$$;
revoke all on function private.pick_turn(uuid) from public, anon, authenticated;

-- New captains (make_teams, a captain leaving, play again with new teams). Ratings on: a fresh
-- balanced split, as before. Ratings off: the captains take their sides, a new toss, and
-- everyone else goes back to the pool.
create or replace function private.set_captains(p_match_id uuid, p_captain_a uuid, p_captain_b uuid)
returns void
language plpgsql
set search_path = public, private
as $$
declare
  v_on boolean := private.ratings_on();
begin
  update public.matches
     set captain_a = p_captain_a, captain_b = p_captain_b, keeps_captains = false,
         first_pick = case when v_on then null when random() < 0.5 then 'A' else 'B' end
   where id = p_match_id;
  update public.match_participants set team = null, picked_at = null where match_id = p_match_id;
  if v_on then
    perform private.balance_teams(p_match_id);
  else
    update public.match_participants
       set team = case when player_id = p_captain_a then 'A' else 'B' end
     where match_id = p_match_id and left_at is null and player_id in (p_captain_a, p_captain_b);
  end if;
end;
$$;
revoke all on function private.set_captains(uuid, uuid, uuid) from public, anon, authenticated;

-- Everyone in the match hears "teams are out" once: when teams are balanced, at teams_set;
-- when picking, after the last pick (pick_player).
create function private.push_teams_made(p_match_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
begin
  if exists (select 1 from public.notification_outbox
              where kind = 'teams_made' and payload ->> 'match_id' = p_match_id::text) then
    return;
  end if;
  insert into public.notification_outbox (player_id, kind, payload)
  select mp.player_id, 'teams_made', jsonb_build_object('match_id', m.id, 'starts_at', m.starts_at)
    from public.match_participants mp join public.matches m on m.id = mp.match_id
   where mp.match_id = p_match_id and mp.left_at is null;
end;
$$;
revoke all on function private.push_teams_made(uuid) from public, anon, authenticated;

create or replace function private.push_match_status()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if old.status = 'proposed' and new.status = 'teams_set' and private.ratings_on() then
    perform private.push_teams_made(new.id);
  end if;
  return new;
end;
$$;

-- Pick a player for the side whose turn it is. Any participant, ratings off, teams_set.
create function public.pick_player(p_match_id uuid, p_player_id uuid)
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
  if v_match.id is null or v_match.status <> 'teams_set' or private.ratings_on() then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  if not exists (select 1 from public.match_participants
                  where match_id = p_match_id and player_id = p_player_id
                    and left_at is null and team is null) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;

  update public.match_participants
     set team = private.pick_turn(p_match_id), picked_at = clock_timestamp()
   where match_id = p_match_id and player_id = p_player_id;

  if private.picks_left(p_match_id) = 0 then
    perform private.push_teams_made(p_match_id);
  end if;
end;
$$;
revoke all on function public.pick_player(uuid, uuid) from public, anon;
grant execute on function public.pick_player(uuid, uuid) to authenticated;

-- Take back the latest pick: that player goes back to the pool.
create function public.undo_pick(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_last uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'teams_set' or private.ratings_on() then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  select player_id into v_last from public.match_participants
   where match_id = p_match_id and left_at is null and team is not null and picked_at is not null
   order by picked_at desc limit 1;
  if v_last is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.match_participants set team = null, picked_at = null
   where match_id = p_match_id and player_id = v_last;
end;
$$;
revoke all on function public.undo_pick(uuid) from public, anon;
grant execute on function public.undo_pick(uuid) to authenticated;

-- As in 20261114100000_match_flow.sql, plus: nobody may be left to pick.
create or replace function public.start_match(p_match_id uuid)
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
  if v_match.id is null or v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_match_day(v_match);
  perform private.require_players(p_match_id);
  if private.picks_left(p_match_id) > 0 then
    raise exception using errcode = 'P0001', message = 'PICKS_LEFT';
  end if;

  update public.matches
     set status = 'live', started_at = now(), captaincy_counted = not keeps_captains
   where id = p_match_id;
  if not v_match.keeps_captains then
    update public.players set captain_count = captain_count + 1
     where id in (v_match.captain_a, v_match.captain_b);
  end if;
end;
$$;

-- As in 20261114100000_match_flow.sql, plus: no moves until everyone is picked.
create or replace function public.move_player(p_match_id uuid, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'teams_set' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_participant(p_match_id, p_player_id);
  if p_player_id in (v_match.captain_a, v_match.captain_b) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if private.picks_left(p_match_id) > 0 then
    raise exception using errcode = 'P0001', message = 'PICKS_LEFT';
  end if;
  update public.match_participants
     set team = case team when 'A' then 'B' else 'A' end
   where match_id = p_match_id and player_id = p_player_id;
  return private.team_balance(p_match_id);
end;
$$;

-- As in 20261114100000_match_flow.sql, but a joiner at teams_set is balanced in only with ratings
-- on; with ratings off they join the pool and a captain picks them.
create or replace function public.join_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_was_active boolean;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  select left_at is null into v_was_active
    from public.match_participants where match_id = p_match_id and player_id = v_me;
  if coalesce(v_was_active, false) then
    return;
  end if;
  if (select value from public.app_config where key = 'rating_gate') = 'hard'
     and private.is_pending(v_me, p_match_id) then
    raise exception using errcode = 'P0001', message = 'RATING_PENDING';
  end if;

  insert into public.match_participants (match_id, player_id, joined_at)
  values (p_match_id, v_me, now())
  on conflict (match_id, player_id)
  do update set left_at = null, team = null, picked_at = null, joined_at = now();

  if v_match.status = 'teams_set' and private.ratings_on() then
    perform private.backfill_player(p_match_id, v_me);
  end if;
end;
$$;
