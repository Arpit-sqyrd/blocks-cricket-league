-- Name + PIN sign-in (Task 7). An anonymous Supabase session claims a player with a 4-digit PIN.
-- list_players, claim_player and sign_out work for any session; every other RPC resolves
-- private.current_player_id() first and so raises NOT_SIGNED_IN until a claim succeeds.

-- Names for the Sign in screen. Never returns PIN hashes, only whether one is set.
create function public.list_players()
returns table (id uuid, display_name text, claimed boolean)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  return query
    select p.id, p.display_name, p.pin_hash is not null
      from public.players p
     where p.active
     order by lower(p.display_name);
end;
$$;
revoke all on function public.list_players() from public, anon;
grant execute on function public.list_players() to authenticated;

-- Sets the PIN on an unclaimed player, otherwise verifies it, then maps this session to the
-- player. BAD_PIN and PIN_LOCKED are returned rather than raised: raising rolls the transaction
-- back, which would erase the failed attempt and the lockout could never trigger.
-- Lockout: 5 failures within an hour (counting only failures after the last success).
create function public.claim_player(p_player_id uuid, p_pin text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_hash     text;
  v_active   boolean;
  v_failures integer;
  max_fails  constant integer := 5;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;

  -- Row lock serialises concurrent attempts on the same player.
  select pin_hash, active into v_hash, v_active
    from public.players where id = p_player_id
     for update;
  if not found or not v_active then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;

  -- The client only sends 4 digits; anything else can never match, so it isn't logged.
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('ok', false, 'error', 'BAD_PIN', 'tries_left', null);
  end if;

  if v_hash is null then
    update public.players
       set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8))
     where id = p_player_id;
  else
    select count(*) into v_failures
      from public.pin_attempts a
     where a.player_id = p_player_id
       and not a.ok
       and a.attempted_at > clock_timestamp() - interval '1 hour'
       and a.attempted_at > coalesce(
             (select max(s.attempted_at) from public.pin_attempts s
               where s.player_id = p_player_id and s.ok),
             '-infinity');

    if v_failures >= max_fails then
      return jsonb_build_object('ok', false, 'error', 'PIN_LOCKED', 'tries_left', 0);
    end if;

    if extensions.crypt(p_pin, v_hash) <> v_hash then
      insert into public.pin_attempts (player_id, attempted_at, ok)
        values (p_player_id, clock_timestamp(), false);
      return jsonb_build_object(
        'ok', false, 'error', 'BAD_PIN', 'tries_left', max_fails - v_failures - 1);
    end if;
  end if;

  insert into public.pin_attempts (player_id, attempted_at, ok)
    values (p_player_id, clock_timestamp(), true);
  insert into public.player_sessions (auth_uid, player_id)
    values (auth.uid(), p_player_id)
    on conflict (auth_uid) do update set player_id = excluded.player_id, created_at = now();
  return jsonb_build_object('ok', true, 'error', null, 'tries_left', null);
end;
$$;
revoke all on function public.claim_player(uuid, text) from public, anon;
grant execute on function public.claim_player(uuid, text) to authenticated;

-- Unmaps this session before the client ends it, so a leftover access token can't act as the
-- player (AUTH-10). Never raises; a session with no player has nothing to unmap.
create function public.sign_out()
returns void
language sql
volatile
security definer
set search_path = public, private
as $$
  delete from public.player_sessions where auth_uid = auth.uid();
$$;
revoke all on function public.sign_out() from public, anon;
grant execute on function public.sign_out() to authenticated;

-- The only config a client may see.
create function public.get_public_config()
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
      'test_mode', coalesce((max(value) filter (where key = 'test_mode')) = 'true', false))
      from public.app_config
     where key in ('season0_reveal_at', 'min_players', 'test_mode'));
end;
$$;
revoke all on function public.get_public_config() from public, anon;
grant execute on function public.get_public_config() to authenticated;
