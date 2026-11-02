-- Task 11: Season 0. Every active player tiers every other player per skill until
-- season0_reveal_at; then private.reveal_season0() freezes league_mean and runs the first
-- recompute. Task 17 calls it from tick().

-- Is Season 0 still open? Open until season0_reveal_at, or indefinitely while it is unset.
create function private.season0_open()
returns boolean
language sql
stable
set search_path = public, private
as $$
  select coalesce(now() < (select value::timestamptz from public.app_config
                            where key = 'season0_reveal_at'), true);
$$;
revoke all on function private.season0_open() from public, anon, authenticated;

-- Save one tier (1–4) or "not sure" (NULL) for another player. Each tap saves on its own.
create function public.submit_season0(p_ratee_id uuid, p_skill public.skill, p_tier smallint)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  if not private.season0_open() then
    raise exception using errcode = 'P0001', message = 'RATING_WINDOW_CLOSED';
  end if;
  if p_ratee_id = v_me then
    raise exception using errcode = 'P0001', message = 'SELF_RATING';
  end if;
  if not exists (select 1 from public.players where id = p_ratee_id and active) then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;

  insert into public.season0_ratings (rater_id, ratee_id, skill, tier, updated_at)
  values (v_me, p_ratee_id, p_skill, p_tier, now())
  on conflict (rater_id, ratee_id, skill)
  do update set tier = excluded.tier, updated_at = excluded.updated_at;
end;
$$;
revoke all on function public.submit_season0(uuid, public.skill, smallint) from public, anon;
grant execute on function public.submit_season0(uuid, public.skill, smallint) to authenticated;

-- Everyone else on the roster with the caller's own answer for that skill, never anyone else's.
-- answered separates "not sure" (tier NULL, answered) from not answered yet. The order is fixed
-- per rater but differs between raters, so nobody's list starts with the same names.
create function public.get_season0_queue(p_skill public.skill)
returns table (player_id uuid, display_name text, tier smallint, answered boolean)
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  return query
    select p.id, p.display_name, s.tier, s.rater_id is not null
      from public.players p
      left join public.season0_ratings s
             on s.rater_id = v_me and s.ratee_id = p.id and s.skill = p_skill
     where p.active and p.id <> v_me
     order by md5(v_me::text || p.id::text);
end;
$$;
revoke all on function public.get_season0_queue(public.skill) from public, anon;
grant execute on function public.get_season0_queue(public.skill) to authenticated;

-- Runs once, at or after the reveal: league_mean becomes the mean of every tier-mapped Season 0
-- answer (6.5 stays if there are none), recompute_ratings() runs, and season0_computed_at is
-- recorded so later calls do nothing. Returns whether it ran.
create function private.reveal_season0()
returns boolean
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_mean numeric;
begin
  -- Serialise concurrent callers on the reveal row, then re-check.
  perform 1 from public.app_config where key = 'season0_reveal_at' for update;
  if private.season0_open()
     or not exists (select 1 from public.app_config where key = 'season0_reveal_at')
     or exists (select 1 from public.app_config where key = 'season0_computed_at') then
    return false;
  end if;

  select avg(private.tier_value(tier)) into v_mean
    from public.season0_ratings where tier is not null;
  if v_mean is not null then
    insert into public.app_config (key, value) values ('league_mean', v_mean::text)
    on conflict (key) do update set value = excluded.value;
  end if;

  perform public.recompute_ratings();

  insert into public.app_config (key, value) values ('season0_computed_at', now()::text);
  return true;
end;
$$;
revoke all on function private.reveal_season0() from public, anon, authenticated;
