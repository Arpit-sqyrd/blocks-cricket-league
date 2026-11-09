-- Task 34 (Phase 6c): Log in by typing your name and PIN, so the sign-in screen never lists who
-- has an account (decision 2026-11-09, Jerry). The roster itself is now for signed-in players
-- only. claim_player stays: sign_in finds the player and hands over to it, so the PIN check and
-- the lockout are the same.

-- The active player with that name, ignoring case and outer spaces, or NULL.
create function private.player_by_name(p_display_name text)
returns uuid
language sql
stable
set search_path = public, private
as $$
  select id from public.players
   where active and lower(display_name) = lower(btrim(coalesce(p_display_name, '')));
$$;
revoke all on function private.player_by_name(text) from public, anon, authenticated;

-- Log in. An unknown name and a wrong PIN give the same answer (BAD_PIN, no tries count), so
-- the reply never confirms that a name has an account. PIN_LOCKED still says to wait.
create function public.sign_in(p_display_name text, p_pin text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_id uuid;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  v_id := private.player_by_name(p_display_name);
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'BAD_PIN', 'tries_left', null);
  end if;
  v_result := public.claim_player(v_id, p_pin);
  if v_result ->> 'error' = 'BAD_PIN' then
    v_result := v_result || jsonb_build_object('tries_left', null);
  end if;
  return v_result;
end;
$$;
revoke all on function public.sign_in(text, text) from public, anon;
grant execute on function public.sign_in(text, text) to authenticated;

-- Forgot PIN from Log in, for the name typed. The caller needs the id to finish the reset. When
-- a reset is already approved (and not expired), no new one is made: code is null and the app
-- asks for the code shown when they first asked.
create function public.request_pin_reset_by_name(p_display_name text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_id uuid;
  v_who jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  v_id := private.player_by_name(p_display_name);
  if v_id is null then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;
  v_who := jsonb_build_object(
    'player_id', v_id,
    'display_name', (select display_name from public.players where id = v_id));
  perform private.expire_pin_resets();
  if exists (select 1 from public.pin_reset_requests where player_id = v_id and status = 'approved') then
    return v_who || jsonb_build_object('code', null);
  end if;
  return public.request_pin_reset(v_id) || v_who;
end;
$$;
revoke all on function public.request_pin_reset_by_name(text) from public, anon;
grant execute on function public.request_pin_reset_by_name(text) to authenticated;

-- The roster is for players only: a session that hasn't signed in gets NOT_SIGNED_IN.
create or replace function public.list_players()
returns table (id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return query
    select p.id, p.display_name
      from public.players p
     where p.active
     order by lower(p.display_name);
end;
$$;
