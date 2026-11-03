-- Task 30 (Phase 6b): the simpler match flow (docs/PLAN.md → "High-level flow"; design
-- docs/superpowers/specs/2026-11-03-match-flow-revamp-design.md). No quorum, captain vote, trades
-- or two-captain ready check: from min_players (now 6) anyone in the match makes teams, moves
-- players, starts (with a 5-minute undo) and marks it over. The matchup and trade tables stay,
-- unused, so history still reads; matchup_vote is never entered again.

update public.app_config set value = '6' where key = 'min_players';

alter table public.matches
  add column keeps_captains boolean not null default false,
  add column captaincy_counted boolean not null default false;
comment on column public.matches.keeps_captains is
  'A same-sides play again: going live adds no captaincy. make_teams clears it.';
comment on column public.matches.captaincy_counted is
  'Going live added a captaincy to both captains, so undo_start takes it back.';

-- ---------------------------------------------------------------- retired
drop function public.nominate_matchup(uuid, uuid, uuid);
drop function public.vote_matchup(uuid, uuid);
drop function public.get_matchup_state(uuid);
drop function public.preview_trade(uuid, uuid, uuid);
drop function public.propose_trade(uuid, uuid, uuid);
drop function public.respond_trade(uuid, boolean);
drop function public.withdraw_trade(uuid);
drop function public.press_start(uuid);
drop function private.close_due_matchup_votes();
drop function private.close_matchup_vote(uuid, boolean);
drop function private.check_trade(public.matches, char, uuid, uuid);
drop function private.go_live(uuid);
drop function private.require_captain(public.matches, uuid);

drop trigger match_participants_push_more_needed on public.match_participants;
drop function private.push_more_needed();

-- Teams out: every participant hears once, the first time the match reaches teams_set. A
-- play-again match is created in teams_set (no update), so it sends nothing: everyone is there.
create or replace function private.push_match_status()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if old.status = 'proposed' and new.status = 'teams_set' then
    insert into public.notification_outbox (player_id, kind, payload)
    select mp.player_id, 'teams_made', jsonb_build_object('match_id', new.id, 'starts_at', new.starts_at)
      from public.match_participants mp
     where mp.match_id = new.id and mp.left_at is null;
  end if;
  return new;
end;
$$;

-- Whatever exists by deploy time (production had no matches on 2026-11-03): an open vote goes
-- back to proposed, half-pressed ready checks are cleared, pending trades are void. Nothing is
-- deleted.
update public.matches set status = 'proposed', vote_closes_at = null where status = 'matchup_vote';
update public.matches set a_start_at = null, b_start_at = null
 where a_start_at is not null or b_start_at is not null;
update public.trades set status = 'void', resolved_at = now() where status = 'pending';

-- ---------------------------------------------------------------- captains

-- Up to 3 captain pairs, closest first (private.pair_score: overall gap, recent captaincies,
-- recent pairings), no player in two pairs. Players with a pending rating for this match are left
-- out unless p_all. Player 1 of a pair (the lower id) captains A. Computed, never stored.
create function private.captain_pairs(p_match_id uuid, p_all boolean default false)
returns table (captain_a uuid, captain_b uuid)
language plpgsql
stable
set search_path = public, private
as $$
declare
  v_pair record;
  v_used uuid[] := '{}';
  v_made integer := 0;
begin
  for v_pair in
    with eligible as (
      select mp.player_id from public.match_participants mp
       where mp.match_id = p_match_id and mp.left_at is null
         and (p_all or not private.is_pending(mp.player_id, p_match_id))
    )
    select a.player_id as p1, b.player_id as p2
      from eligible a join eligible b on a.player_id < b.player_id
     order by private.pair_score(p_match_id, a.player_id, b.player_id),
              hashtext(p_match_id::text || a.player_id::text || b.player_id::text)
  loop
    continue when v_pair.p1 = any (v_used) or v_pair.p2 = any (v_used);
    captain_a := v_pair.p1;
    captain_b := v_pair.p2;
    return next;
    v_used := v_used || v_pair.p1 || v_pair.p2;
    v_made := v_made + 1;
    exit when v_made = 3;
  end loop;
end;
$$;
revoke all on function private.captain_pairs(uuid, boolean) from public, anon, authenticated;

-- The pair make_teams uses when nobody picks: the top suggestion, or, when fewer than two
-- players are eligible, the closest pair among everyone in the match. No row with fewer than 2.
create function private.top_captains(p_match_id uuid)
returns table (captain_a uuid, captain_b uuid)
language sql
stable
set search_path = public, private
as $$
  select * from (select * from private.captain_pairs(p_match_id) limit 1) s
  union all
  select * from (select * from private.captain_pairs(p_match_id, true) limit 1) e
   where not exists (select 1 from private.captain_pairs(p_match_id))
  limit 1;
$$;
revoke all on function private.top_captains(uuid) from public, anon, authenticated;

-- New captains and a fresh split: manual moves are reset and the match no longer copies the
-- previous game's sides.
create function private.set_captains(p_match_id uuid, p_captain_a uuid, p_captain_b uuid)
returns void
language plpgsql
set search_path = public, private
as $$
begin
  update public.matches set captain_a = p_captain_a, captain_b = p_captain_b, keeps_captains = false
   where id = p_match_id;
  update public.match_participants set team = null where match_id = p_match_id;
  perform private.balance_teams(p_match_id);
end;
$$;
revoke all on function private.set_captains(uuid, uuid, uuid) from public, anon, authenticated;

-- make_teams and start_match work only on the match's own day in league time.
create function private.require_match_day(p_match public.matches)
returns void
language plpgsql
stable
set search_path = public, private
as $$
begin
  if private.match_day(now()) <> private.match_day(p_match.starts_at) then
    raise exception using errcode = 'P0001', message = 'NOT_MATCH_DAY';
  end if;
end;
$$;
revoke all on function private.require_match_day(public.matches) from public, anon, authenticated;

create function private.require_players(p_match_id uuid)
returns void
language plpgsql
stable
set search_path = public, private
as $$
begin
  if private.active_count(p_match_id) < private.config_numeric('min_players') then
    raise exception using errcode = 'P0001', message = 'NOT_ENOUGH_PLAYERS';
  end if;
end;
$$;
revoke all on function private.require_players(uuid) from public, anon, authenticated;

-- The suggestion chips on the Match screen: [{ captain_a, captain_b }], ids only.
create function public.suggest_captains(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return (select coalesce(jsonb_agg(jsonb_build_object('captain_a', c.captain_a, 'captain_b', c.captain_b)),
                          '[]'::jsonb)
            from private.captain_pairs(p_match_id) c);
end;
$$;
revoke all on function public.suggest_captains(uuid) from public, anon;
grant execute on function public.suggest_captains(uuid) to authenticated;

-- ---------------------------------------------------------------- RPCs

-- Make (or remake) teams. Any participant, from min_players in, on the match day. With no
-- captains given, the top suggestion; otherwise any two players in the match. Always a fresh
-- split. The first time, proposed → teams_set (and the teams_made push).
create function public.make_teams(p_match_id uuid, p_captain_a uuid default null, p_captain_b uuid default null)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_a uuid;
  v_b uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_match_day(v_match);
  perform private.require_players(p_match_id);

  if p_captain_a is null and p_captain_b is null then
    select t.captain_a, t.captain_b into v_a, v_b from private.top_captains(p_match_id) t;
  elsif p_captain_a is null or p_captain_b is null or p_captain_a = p_captain_b then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  else
    perform private.require_participant(p_match_id, p_captain_a);
    perform private.require_participant(p_match_id, p_captain_b);
    v_a := p_captain_a;
    v_b := p_captain_b;
  end if;

  perform private.set_captains(p_match_id, v_a, v_b);
  update public.matches set status = 'teams_set' where id = p_match_id and status = 'proposed';
end;
$$;
revoke all on function public.make_teams(uuid, uuid, uuid) from public, anon;
grant execute on function public.make_teams(uuid, uuid, uuid) to authenticated;

-- Tap a player to move them to the other side. Captains stay put; sides may become uneven.
-- Returns the new balance (team averages only).
create function public.move_player(p_match_id uuid, p_player_id uuid)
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
  update public.match_participants
     set team = case team when 'A' then 'B' else 'A' end
   where match_id = p_match_id and player_id = p_player_id;
  return private.team_balance(p_match_id);
end;
$$;
revoke all on function public.move_player(uuid, uuid) from public, anon;
grant execute on function public.move_player(uuid, uuid) to authenticated;

-- teams_set → live. The roster locks. The captains gain a captaincy, except in a same-sides play
-- again, so suggestions keep rotating.
create function public.start_match(p_match_id uuid)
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

  update public.matches
     set status = 'live', started_at = now(), captaincy_counted = not keeps_captains
   where id = p_match_id;
  if not v_match.keeps_captains then
    update public.players set captain_count = captain_count + 1
     where id in (v_match.captain_a, v_match.captain_b);
  end if;
end;
$$;
revoke all on function public.start_match(uuid) from public, anon;
grant execute on function public.start_match(uuid) to authenticated;

-- live → teams_set within 5 minutes of the start, teams and captains kept; the captaincy is
-- taken back.
create function public.undo_start(p_match_id uuid)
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
  if now() > v_match.started_at + interval '5 minutes' then
    raise exception using errcode = 'P0001', message = 'UNDO_EXPIRED';
  end if;

  if v_match.captaincy_counted then
    update public.players set captain_count = greatest(captain_count - 1, 0)
     where id in (v_match.captain_a, v_match.captain_b);
  end if;
  update public.matches set status = 'teams_set', started_at = null, captaincy_counted = false
   where id = p_match_id;
end;
$$;
revoke all on function public.undo_start(uuid) from public, anon;
grant execute on function public.undo_start(uuid) to authenticated;

-- live → over, by anyone in the match. The rating push still waits for each player's last game
-- of the day.
create or replace function public.mark_over(p_match_id uuid)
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
  update public.matches set status = 'over', over_at = now() where id = p_match_id;
end;
$$;

-- The next game of the day, for 2 hours after over, by anyone who played: everyone from the
-- locked roster is in, straight to teams_set. Same sides copies captains and teams (no new
-- captaincy when it goes live); new sides takes the top suggestion and a fresh split.
create or replace function public.play_again(p_match_id uuid, p_new_sides boolean)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_id uuid;
  v_a uuid;
  v_b uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'over' or now() > v_match.over_at + interval '2 hours' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);

  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b, keeps_captains)
  values (v_me, now(), v_match.venue, 'teams_set',
          case when p_new_sides then null else v_match.captain_a end,
          case when p_new_sides then null else v_match.captain_b end,
          not p_new_sides)
  returning id into v_id;

  insert into public.match_participants (match_id, player_id, team, joined_at)
  select v_id, player_id, case when p_new_sides then null else team end, now()
    from public.match_participants
   where match_id = p_match_id and left_at is null;

  if p_new_sides then
    select t.captain_a, t.captain_b into v_a, v_b from private.top_captains(v_id) t;
    if v_a is null then
      raise exception using errcode = 'P0001', message = 'NOT_ENOUGH_PLAYERS';
    end if;
    perform private.set_captains(v_id, v_a, v_b);
  end if;
  return v_id;
end;
$$;

-- Propose and join. A start up to 30 minutes ago is fine ("Now" at the ground). The proposer is
-- held to the hard rating gate like any joiner.
create or replace function public.propose_match(p_starts_at timestamptz, p_venue text)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_id uuid;
begin
  if p_starts_at is null or p_starts_at < now() - interval '30 minutes' then
    raise exception using errcode = 'P0001', message = 'START_IN_PAST';
  end if;
  insert into public.matches (proposed_by, starts_at, venue)
  values (v_me, p_starts_at, btrim(p_venue))
  returning id into v_id;
  if (select value from public.app_config where key = 'rating_gate') = 'hard'
     and private.is_pending(v_me, v_id) then
    raise exception using errcode = 'P0001', message = 'RATING_PENDING';
  end if;
  insert into public.match_participants (match_id, player_id, joined_at) values (v_id, v_me, now());
  return v_id;
end;
$$;

-- I'm in. Idempotent. No quorum transition any more; at teams_set the joiner is placed by
-- backfill_player, nobody else moves.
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
  do update set left_at = null, team = null, joined_at = now();

  if v_match.status = 'teams_set' then
    perform private.backfill_player(p_match_id, v_me);
  end if;
end;
$$;

-- Can't make it. Works whether or not the caller had joined. A non-captain just goes; nobody
-- moves to fill their place. A captain leaving at teams_set is replaced by the next suggestion
-- with a fresh split; with fewer than 2 players left there is no pair, so the match goes back to
-- proposed.
create or replace function public.leave_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_a uuid;
  v_b uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  insert into public.match_participants (match_id, player_id, joined_at, left_at)
  values (p_match_id, v_me, now(), now())
  on conflict (match_id, player_id)
  do update set left_at = coalesce(public.match_participants.left_at, now()), team = null;

  if v_match.status = 'teams_set' and v_me in (v_match.captain_a, v_match.captain_b) then
    select t.captain_a, t.captain_b into v_a, v_b from private.top_captains(p_match_id) t;
    if v_a is null then
      update public.match_participants set team = null where match_id = p_match_id;
      update public.matches set captain_a = null, captain_b = null, keeps_captains = false,
                                status = 'proposed'
       where id = p_match_id;
    else
      perform private.set_captains(p_match_id, v_a, v_b);
    end if;
  end if;
end;
$$;

-- The proposer calls it off, before the start.
create or replace function public.cancel_match(p_match_id uuid)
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
  if v_match.id is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if v_match.proposed_by <> v_me then
    raise exception using errcode = 'P0001', message = 'NOT_PROPOSER';
  end if;
  if v_match.status not in ('proposed', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.matches set status = 'cancelled' where id = p_match_id;
end;
$$;

-- No more captain vote to wait for, and test_mode no longer reaches the app (Switch player is
-- gone; the flag only guards the reset scripts).
create or replace function public.get_public_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return (
    select jsonb_build_object(
      'season0_reveal_at', (max(value) filter (where key = 'season0_reveal_at'))::timestamptz,
      'min_players', (max(value) filter (where key = 'min_players'))::integer)
      from public.app_config
     where key in ('season0_reveal_at', 'min_players'));
end;
$$;

-- suggest_matchups was only called by the old join_match and play_again.
drop function private.suggest_matchups(uuid);

-- ---------------------------------------------------------------- tick()
-- As in 20261111100000_push_events.sql, without the vote close and the single-press start.
-- People arrive late and make teams at the ground, so a proposed match waits 2 hours past its
-- start; teams nobody starts are called off 3 hours after it.
create or replace function public.tick()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_closed integer;
begin
  perform private.reveal_season0();

  update public.matches set status = 'cancelled'
   where status = 'proposed' and starts_at <= now() - interval '2 hours';
  update public.matches set status = 'cancelled'
   where status = 'teams_set' and starts_at <= now() - interval '3 hours';

  update public.matches set status = 'over', over_at = now()
   where status = 'live' and started_at <= now() - interval '3 hours';

  update public.matches set status = 'closed', closed_at = now()
   where status = 'over' and over_at <= now() - interval '48 hours';
  get diagnostics v_closed = row_count;
  if v_closed > 0 then
    perform public.recompute_ratings();
  end if;

  perform private.queue_rating_pushes();
  perform private.queue_rating_closing();
end;
$$;
