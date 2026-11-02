-- Task 13: match requests. Anyone proposes; anyone joins or leaves until the match goes live; the
-- min_players-th join moves it to the captain vote. "Can't make it" is a participant row with
-- left_at set, so a player who never joined can still say no and the screen can count them.

alter table public.matches add column vote_closes_at timestamptz;

insert into public.app_config (key, value) values ('league_tz', 'Asia/Kolkata')
on conflict (key) do nothing;

-- The calendar date of a moment in the league's time zone (docs/PLAN.md → "Match days"). Never
-- use starts_at::date, which is the UTC date.
create function private.match_day(p_at timestamptz)
returns date
language sql
stable
set search_path = public, private
as $$
  select (p_at at time zone coalesce(
            (select value from public.app_config where key = 'league_tz'), 'Asia/Kolkata'))::date;
$$;
revoke all on function private.match_day(timestamptz) from public, anon, authenticated;

-- Stubs filled in later: Task 15 suggests captain pairs, Task 14 places a late joiner.
create function private.suggest_matchups(p_match_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
begin
  null; -- implemented in Task 15
end;
$$;
revoke all on function private.suggest_matchups(uuid) from public, anon, authenticated;

create function private.backfill_player(p_match_id uuid, p_player_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
begin
  null; -- implemented in Task 14
end;
$$;
revoke all on function private.backfill_player(uuid, uuid) from public, anon, authenticated;

create function public.propose_match(p_starts_at timestamptz, p_venue text)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_id uuid;
begin
  if p_starts_at is null or p_starts_at <= now() then
    raise exception using errcode = 'P0001', message = 'START_IN_PAST';
  end if;
  -- Proposing does not join the proposer.
  insert into public.matches (proposed_by, starts_at, venue)
  values (v_me, p_starts_at, btrim(p_venue))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.propose_match(timestamptz, text) from public, anon;
grant execute on function public.propose_match(timestamptz, text) to authenticated;

-- I'm in. Idempotent. The match row is locked first, so two joins racing at 9 can't both see 9
-- and the transition happens once. Joining after the vote opens is fine; at teams_set the
-- joiner is placed by backfill_player. The hard rating gate arrives in Task 18.
create function public.join_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_was_active boolean;
  v_count integer;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'matchup_vote', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  select left_at is null into v_was_active
    from public.match_participants where match_id = p_match_id and player_id = v_me;
  if coalesce(v_was_active, false) then
    return;
  end if;

  insert into public.match_participants (match_id, player_id, joined_at)
  values (p_match_id, v_me, now())
  on conflict (match_id, player_id)
  do update set left_at = null, team = null, joined_at = now();

  if v_match.status = 'proposed' then
    select count(*) into v_count
      from public.match_participants where match_id = p_match_id and left_at is null;
    if v_count >= private.config_numeric('min_players') then
      update public.matches
         set status = 'matchup_vote', vote_closes_at = starts_at - interval '1 hour'
       where id = p_match_id;
      perform private.suggest_matchups(p_match_id);
    end if;
  elsif v_match.status = 'teams_set' then
    perform private.backfill_player(p_match_id, v_me);
  end if;
end;
$$;
revoke all on function public.join_match(uuid) from public, anon;
grant execute on function public.join_match(uuid) to authenticated;

-- Can't make it. Works whether or not the caller had joined; their team slot is freed and
-- nobody is moved to fill it (captains can trade). Dropping below min_players after the vote
-- opened keeps the status; press_start refuses until the count is back (Task 17).
create function public.leave_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_status public.match_status;
begin
  select status into v_status from public.matches where id = p_match_id for update;
  if v_status is null or v_status not in ('proposed', 'matchup_vote', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  insert into public.match_participants (match_id, player_id, joined_at, left_at)
  values (p_match_id, v_me, now(), now())
  on conflict (match_id, player_id)
  do update set left_at = coalesce(public.match_participants.left_at, now()), team = null;
end;
$$;
revoke all on function public.leave_match(uuid) from public, anon;
grant execute on function public.leave_match(uuid) to authenticated;

create function public.cancel_match(p_match_id uuid)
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
  if v_match.status <> 'proposed' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.matches set status = 'cancelled' where id = p_match_id;
end;
$$;
revoke all on function public.cancel_match(uuid) from public, anon;
grant execute on function public.cancel_match(uuid) to authenticated;
