-- Task 41 (Phase 6g, play first; docs/superpowers/specs/2026-11-13-play-first-design.md).
-- One setting switches ratings off: Season 0, post-match ratings, the rating gate, stale
-- rankings, the reveal and the rating pushes. Nothing is deleted; turning the setting back on
-- restores everything. Production starts with ratings off. CI turns them on after the reset so
-- the existing rating suites keep testing that mode (ratings_off.test.sql tests this one).

insert into public.app_config (key, value) values ('ratings_enabled', 'false')
on conflict (key) do nothing;

-- Off unless the setting says 'true'.
create function private.ratings_on()
returns boolean
language sql
stable
set search_path = public, private
as $$
  select coalesce((select value from public.app_config where key = 'ratings_enabled'), 'false') = 'true'
$$;
revoke all on function private.ratings_on() from public, anon, authenticated;

-- Nobody is pending while ratings are off. pending_rating feeds get_pending_rating, is_pending
-- (the hard gate, captain eligibility) and the stale-rankings rule, so one wrapper covers them all.
alter function private.pending_rating(uuid, uuid) rename to pending_rating_raw;
create function private.pending_rating(p_player_id uuid, p_for_match uuid default null)
returns table (match_id uuid, remaining integer, games integer)
language sql
stable
set search_path = public, private
as $$
  select * from private.pending_rating_raw(p_player_id, p_for_match) where private.ratings_on()
$$;
revoke all on function private.pending_rating(uuid, uuid) from public, anon, authenticated;

-- Rating RPCs refuse while off. The originals move to private, unchanged, behind a check.
alter function public.submit_match_ratings(uuid, uuid, jsonb) set schema private;
revoke all on function private.submit_match_ratings(uuid, uuid, jsonb) from public, anon, authenticated;
create function public.submit_match_ratings(p_match_id uuid, p_ratee_id uuid, p_ratings jsonb)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  if not private.ratings_on() then
    raise exception using errcode = 'P0001', message = 'RATINGS_OFF';
  end if;
  perform private.submit_match_ratings(p_match_id, p_ratee_id, p_ratings);
end;
$$;
revoke all on function public.submit_match_ratings(uuid, uuid, jsonb) from public, anon;
grant execute on function public.submit_match_ratings(uuid, uuid, jsonb) to authenticated;

alter function public.submit_season0(uuid, public.skill, smallint) set schema private;
revoke all on function private.submit_season0(uuid, public.skill, smallint) from public, anon, authenticated;
create function public.submit_season0(p_ratee_id uuid, p_skill public.skill, p_tier smallint)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  if not private.ratings_on() then
    raise exception using errcode = 'P0001', message = 'RATINGS_OFF';
  end if;
  perform private.submit_season0(p_ratee_id, p_skill, p_tier);
end;
$$;
revoke all on function public.submit_season0(uuid, public.skill, smallint) from public, anon;
grant execute on function public.submit_season0(uuid, public.skill, smallint) to authenticated;

-- The app reads the switch.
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
      'min_players', (max(value) filter (where key = 'min_players'))::integer,
      'ratings_enabled', private.ratings_on())
      from public.app_config
     where key in ('season0_reveal_at', 'min_players'));
end;
$$;

-- As in 20261114100000_match_flow.sql. While ratings are off: no reveal, no recompute, no rating
-- pushes; matches are still cancelled, ended and closed on the same clock.
create or replace function public.tick()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_closed integer;
  v_on boolean := private.ratings_on();
begin
  if v_on then
    perform private.reveal_season0();
  end if;

  update public.matches set status = 'cancelled'
   where status = 'proposed' and starts_at <= now() - interval '2 hours';
  update public.matches set status = 'cancelled'
   where status = 'teams_set' and starts_at <= now() - interval '3 hours';

  update public.matches set status = 'over', over_at = now()
   where status = 'live' and started_at <= now() - interval '3 hours';

  update public.matches set status = 'closed', closed_at = now()
   where status = 'over' and over_at <= now() - interval '48 hours';
  get diagnostics v_closed = row_count;
  if v_closed > 0 and v_on then
    perform public.recompute_ratings();
  end if;

  if v_on then
    perform private.queue_rating_pushes();
    perform private.queue_rating_closing();
  end if;
end;
$$;
