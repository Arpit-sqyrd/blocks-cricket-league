-- Task 27: self sign-up, admins, PIN reset and removing players (Phase 6a; design in
-- docs/superpowers/specs/2026-11-03-signup-admin-design.md).
--
-- A newcomer is a join request, not a player, until an admin approves it, so every existing RPC
-- (private.current_player_id) and list already ignores them. Admin RPCs manage people only and
-- never return rating data (ANON-09).

-- ---------------------------------------------------------------- tables

alter table public.players
  add column is_admin    boolean not null default false,
  add column approved_by uuid references public.players (id) on delete set null,
  add column approved_at timestamptz;
create unique index players_display_name_lower_key on public.players (lower(display_name));

create table public.join_requests (
  id           uuid primary key default gen_random_uuid(),
  auth_uid     uuid not null references auth.users (id) on delete cascade,
  display_name text not null,
  pin_hash     text not null,
  status       text not null default 'pending'
               check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  seen         boolean not null default false,
  created_at   timestamptz not null default now(),
  decided_by   uuid references public.players (id) on delete set null,
  decided_at   timestamptz
);
alter table public.join_requests enable row level security;
-- Intentionally no policies: access only through the RPCs below.
create unique index join_requests_pending_session_key
  on public.join_requests (auth_uid) where status = 'pending';
create unique index join_requests_pending_name_key
  on public.join_requests (lower(display_name)) where status = 'pending';

create table public.pin_reset_requests (
  id          uuid primary key default gen_random_uuid(),
  player_id   uuid not null references public.players (id) on delete cascade,
  auth_uid    uuid not null references auth.users (id) on delete cascade,
  code_hash   text not null,
  code_tries  integer not null default 0,
  status      text not null default 'pending'
              check (status in ('pending', 'approved', 'rejected', 'used', 'expired', 'cancelled')),
  seen        boolean not null default false,
  created_at  timestamptz not null default now(),
  decided_by  uuid references public.players (id) on delete set null,
  decided_at  timestamptz
);
alter table public.pin_reset_requests enable row level security;
-- Intentionally no policies: access only through the RPCs below.
create unique index pin_reset_requests_open_key
  on public.pin_reset_requests (player_id) where status in ('pending', 'approved');

-- ---------------------------------------------------------------- helpers

-- The caller's player if they're an active admin, else NOT_ADMIN (or NOT_SIGNED_IN).
create function private.require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  if not exists (select 1 from public.players where id = v_me and is_admin) then
    raise exception using errcode = 'P0001', message = 'NOT_ADMIN';
  end if;
  return v_me;
end;
$$;

-- Trimmed, inner spaces collapsed; NULL when it breaks the rules (2–20 letters, spaces, . ' -).
create function private.clean_name(p_name text)
returns text
language sql
immutable
as $$
  select case when n ~ '^[[:alpha:]][[:alpha:] .''-]*$' and char_length(n) between 2 and 20
              then n end
    from (select regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g') as n) s;
$$;

-- Approved resets are usable for 24 hours.
create function private.expire_pin_resets()
returns void
language sql
volatile
security definer
set search_path = public, private
as $$
  update public.pin_reset_requests
     set status = 'expired'
   where status = 'approved' and decided_at < now() - interval '24 hours';
$$;

create function private.notify_admins(p_kind text, p_payload jsonb)
returns void
language sql
volatile
security definer
set search_path = public, private
as $$
  insert into public.notification_outbox (player_id, kind, payload)
  select id, p_kind, p_payload from public.players where is_admin and active;
$$;

-- Approve a pending join request: the player gets the request's name and PIN, and the asking
-- session is signed in as them.
create function private.approve_join(p_request public.join_requests, p_admin uuid, p_make_admin boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_player uuid;
begin
  insert into public.players (display_name, pin_hash, is_admin, approved_by, approved_at)
  values (p_request.display_name, p_request.pin_hash, p_make_admin, p_admin, now())
  returning id into v_player;
  insert into public.player_sessions (auth_uid, player_id)
  values (p_request.auth_uid, v_player)
  on conflict (auth_uid) do update set player_id = excluded.player_id, created_at = now();
  update public.join_requests
     set status = 'approved', decided_by = p_admin, decided_at = now()
   where id = p_request.id;
  return v_player;
end;
$$;

revoke all on function private.require_admin() from public, anon, authenticated;
revoke all on function private.clean_name(text) from public, anon, authenticated;
revoke all on function private.expire_pin_resets() from public, anon, authenticated;
revoke all on function private.notify_admins(text, jsonb) from public, anon, authenticated;
revoke all on function private.approve_join(public.join_requests, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- newcomers

create function public.request_join(p_display_name text, p_pin text)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_name text := private.clean_name(p_display_name);
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  if public.my_player_id() is not null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if exists (select 1 from public.join_requests where auth_uid = auth.uid() and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'REQUEST_PENDING';
  end if;
  if v_name is null then
    raise exception using errcode = 'P0001', message = 'NAME_INVALID';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception using errcode = 'P0001', message = 'BAD_PIN';
  end if;

  -- Serialise requests for the same name, then check players (active or removed) and requests.
  perform pg_advisory_xact_lock(hashtext('join:' || lower(v_name)));
  if exists (select 1 from public.players where lower(display_name) = lower(v_name))
     or exists (select 1 from public.join_requests
                 where lower(display_name) = lower(v_name) and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'NAME_TAKEN';
  end if;

  insert into public.join_requests (auth_uid, display_name, pin_hash)
  values (auth.uid(), v_name, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)));
  perform private.notify_admins('join_request', jsonb_build_object('display_name', v_name));
end;
$$;

create function public.cancel_join_request()
returns void
language sql
volatile
security definer
set search_path = public, private
as $$
  update public.join_requests
     set status = 'cancelled', decided_at = now()
   where auth_uid = auth.uid() and status = 'pending';
$$;

-- What the app shell shows this browser. Never raises. A rejected join, or a reset that was
-- rejected or expired, is reported until acknowledge_access().
create function public.get_my_access()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_state text := 'none';
  v_name  text;
  v_admin boolean := false;
  v_reset jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('state', 'none', 'display_name', null, 'is_admin', false, 'reset', null);
  end if;
  perform private.expire_pin_resets();

  select 'player', p.display_name, p.is_admin into v_state, v_name, v_admin
    from public.player_sessions ps
    join public.players p on p.id = ps.player_id and p.active
   where ps.auth_uid = auth.uid();

  if v_name is null then
    v_state := 'none';
    select case r.status when 'pending' then 'pending' else 'rejected' end, r.display_name
      into v_state, v_name
      from public.join_requests r
     where r.auth_uid = auth.uid()
       and (r.status = 'pending' or (r.status = 'rejected' and not r.seen))
     order by r.created_at desc
     limit 1;
    v_state := coalesce(v_state, 'none');
  end if;

  select jsonb_build_object('player_id', r.player_id, 'display_name', p.display_name, 'state', r.status)
    into v_reset
    from public.pin_reset_requests r
    join public.players p on p.id = r.player_id
   where r.auth_uid = auth.uid()
     and (r.status in ('pending', 'approved') or (r.status in ('rejected', 'expired') and not r.seen))
   order by r.created_at desc
   limit 1;

  return jsonb_build_object('state', v_state, 'display_name', v_name,
                            'is_admin', coalesce(v_admin, false), 'reset', v_reset);
end;
$$;

create function public.acknowledge_access()
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
begin
  update public.join_requests set seen = true
   where auth_uid = auth.uid() and status = 'rejected';
  update public.pin_reset_requests set seen = true
   where auth_uid = auth.uid() and status in ('rejected', 'expired');
end;
$$;

-- ---------------------------------------------------------------- PIN reset

-- Any session may ask. Returns a 6-digit code, shown once, that lets the asker finish from
-- another browser on the same phone. A new request replaces an unapproved one.
create function public.request_pin_reset(p_player_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_name text;
  v_code text;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  select display_name into v_name
    from public.players where id = p_player_id and active
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;
  perform private.expire_pin_resets();
  if exists (select 1 from public.pin_reset_requests
              where player_id = p_player_id and status = 'approved') then
    raise exception using errcode = 'P0001', message = 'REQUEST_PENDING';
  end if;

  update public.pin_reset_requests set status = 'cancelled'
   where player_id = p_player_id and status = 'pending';
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.pin_reset_requests (player_id, auth_uid, code_hash)
  values (p_player_id, auth.uid(), extensions.crypt(v_code, extensions.gen_salt('bf', 8)));
  perform private.notify_admins('pin_reset_request',
    jsonb_build_object('display_name', v_name, 'player_id', p_player_id));
  return jsonb_build_object('code', v_code);
end;
$$;

-- Finishes an approved reset: the asking session, or any session with the code. Like
-- claim_player, BAD_CODE is returned rather than raised so the wrong-code count sticks.
create function public.set_new_pin(p_player_id uuid, p_pin text, p_code text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  r public.pin_reset_requests;
  max_tries constant integer := 5;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception using errcode = 'P0001', message = 'BAD_PIN';
  end if;
  perform private.expire_pin_resets();
  select * into r from public.pin_reset_requests
   where player_id = p_player_id and status = 'approved'
     for update;
  if not found or not exists (select 1 from public.players where id = p_player_id and active) then
    raise exception using errcode = 'P0001', message = 'RESET_NOT_APPROVED';
  end if;

  if r.auth_uid <> auth.uid()
     and (p_code is null or extensions.crypt(p_code, r.code_hash) <> r.code_hash) then
    update public.pin_reset_requests
       set code_tries = code_tries + 1,
           status = case when code_tries + 1 >= max_tries then 'cancelled' else status end
     where id = r.id;
    return jsonb_build_object('ok', false, 'error', 'BAD_CODE', 'tries_left', greatest(max_tries - r.code_tries - 1, 0));
  end if;

  update public.players
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8))
   where id = p_player_id;
  update public.pin_reset_requests set status = 'used' where id = r.id;
  -- Sign the name out everywhere else; a fresh success also clears the lockout window.
  delete from public.player_sessions where player_id = p_player_id;
  insert into public.player_sessions (auth_uid, player_id)
  values (auth.uid(), p_player_id)
  on conflict (auth_uid) do update set player_id = excluded.player_id, created_at = now();
  insert into public.pin_attempts (player_id, attempted_at, ok)
  values (p_player_id, clock_timestamp(), true);
  return jsonb_build_object('ok', true, 'error', null, 'tries_left', null);
end;
$$;

-- ---------------------------------------------------------------- admins

create function public.admin_list_requests()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
begin
  perform private.require_admin();
  perform private.expire_pin_resets();
  return jsonb_build_object(
    'joins', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'display_name', r.display_name,
                                          'created_at', r.created_at) order by r.created_at)
        from public.join_requests r where r.status = 'pending'), '[]'::jsonb),
    'resets', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'player_id', r.player_id,
                                          'display_name', p.display_name,
                                          'created_at', r.created_at) order by r.created_at)
        from public.pin_reset_requests r
        join public.players p on p.id = r.player_id
       where r.status = 'pending'), '[]'::jsonb));
end;
$$;

create function public.admin_decide_join(p_request_id uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_admin uuid := private.require_admin();
  r public.join_requests;
begin
  select * into r from public.join_requests
   where id = p_request_id and status = 'pending'
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'REQUEST_NOT_FOUND';
  end if;
  if p_approve then
    perform private.approve_join(r, v_admin, false);
  else
    update public.join_requests
       set status = 'rejected', decided_by = v_admin, decided_at = now()
     where id = r.id;
  end if;
end;
$$;

create function public.admin_decide_reset(p_request_id uuid, p_approve boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_admin uuid := private.require_admin();
begin
  update public.pin_reset_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = v_admin, decided_at = now()
   where id = p_request_id and status = 'pending';
  if not found then
    raise exception using errcode = 'P0001', message = 'REQUEST_NOT_FOUND';
  end if;
end;
$$;

-- Everyone, removed players included (so they can be brought back). Never any rating data.
create function public.admin_list_players()
returns table (id uuid, display_name text, is_admin boolean, active boolean)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.require_admin();
  return query
    select p.id, p.display_name, p.is_admin, p.active
      from public.players p
     order by lower(p.display_name);
end;
$$;

create function public.admin_set_admin(p_player_id uuid, p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_active boolean;
begin
  perform private.require_admin();
  -- Lock every admin row so two admins can't demote each other at once.
  perform 1 from public.players where is_admin for update;
  select active into v_active from public.players where id = p_player_id for update;
  if not found or (p_on and not v_active) then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;
  if not p_on and not exists (select 1 from public.players
                               where is_admin and active and id <> p_player_id) then
    raise exception using errcode = 'P0001', message = 'LAST_ADMIN';
  end if;
  update public.players set is_admin = p_on where id = p_player_id;
end;
$$;

-- Off = removed: hidden from every list, signed out, open PIN resets cancelled. Refused while
-- they're on the roster of a match that isn't over, so no match or rating gate is left waiting.
create function public.admin_set_active(p_player_id uuid, p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
begin
  perform private.require_admin();
  perform 1 from public.players where is_admin for update;
  perform 1 from public.players where id = p_player_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;

  if p_on then
    update public.players set active = true where id = p_player_id;
    return;
  end if;

  if not exists (select 1 from public.players
                  where is_admin and active and id <> p_player_id) then
    raise exception using errcode = 'P0001', message = 'LAST_ADMIN';
  end if;
  if exists (select 1 from public.match_participants mp
               join public.matches m on m.id = mp.match_id
              where mp.player_id = p_player_id and mp.left_at is null
                and m.status in ('proposed', 'matchup_vote', 'teams_set', 'live')) then
    raise exception using errcode = 'P0001', message = 'PLAYER_IN_MATCH';
  end if;
  update public.players set active = false where id = p_player_id;
  delete from public.player_sessions where player_id = p_player_id;
  update public.pin_reset_requests set status = 'cancelled'
   where player_id = p_player_id and status in ('pending', 'approved');
end;
$$;

-- The first admin, run by hand in the SQL Editor after a wipe (Task 29). Approves that name's
-- pending join request and makes them admin; refuses once any active admin exists.
create function private.bootstrap_admin(p_display_name text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  r public.join_requests;
begin
  if exists (select 1 from public.players where is_admin and active) then
    raise exception using errcode = 'P0001', message = 'ADMIN_EXISTS';
  end if;
  select * into r from public.join_requests
   where lower(display_name) = lower(btrim(p_display_name)) and status = 'pending'
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'REQUEST_NOT_FOUND';
  end if;
  return private.approve_join(r, null, true);
end;
$$;
revoke all on function private.bootstrap_admin(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- sign-in (Task 28)

-- Every player now has a PIN from sign-up, so the list no longer says which are claimed.
drop function public.list_players();
create function public.list_players()
returns table (id uuid, display_name text)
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
    select p.id, p.display_name
      from public.players p
     where p.active
     order by lower(p.display_name);
end;
$$;
revoke all on function public.list_players() from public, anon;
grant execute on function public.list_players() to authenticated;

-- Verifies the PIN, then maps this session to the player. The first-claim branch is gone: a
-- name with no PIN can't be taken over. BAD_PIN and PIN_LOCKED are returned rather than raised:
-- raising rolls the transaction back, which would erase the failed attempt and the lockout
-- could never trigger. Lockout: 5 failures within an hour (counting only failures after the
-- last success).
create or replace function public.claim_player(p_player_id uuid, p_pin text)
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
  if p_pin is null or p_pin !~ '^[0-9]{4}$' or v_hash is null then
    return jsonb_build_object('ok', false, 'error', 'BAD_PIN', 'tries_left', null);
  end if;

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

  insert into public.pin_attempts (player_id, attempted_at, ok)
    values (p_player_id, clock_timestamp(), true);
  insert into public.player_sessions (auth_uid, player_id)
    values (auth.uid(), p_player_id)
    on conflict (auth_uid) do update set player_id = excluded.player_id, created_at = now();
  return jsonb_build_object('ok', true, 'error', null, 'tries_left', null);
end;
$$;

-- ---------------------------------------------------------------- grants

revoke all on function public.request_join(text, text) from public, anon;
revoke all on function public.cancel_join_request() from public, anon;
revoke all on function public.get_my_access() from public, anon;
revoke all on function public.acknowledge_access() from public, anon;
revoke all on function public.request_pin_reset(uuid) from public, anon;
revoke all on function public.set_new_pin(uuid, text, text) from public, anon;
revoke all on function public.admin_list_requests() from public, anon;
revoke all on function public.admin_decide_join(uuid, boolean) from public, anon;
revoke all on function public.admin_decide_reset(uuid, boolean) from public, anon;
revoke all on function public.admin_list_players() from public, anon;
revoke all on function public.admin_set_admin(uuid, boolean) from public, anon;
revoke all on function public.admin_set_active(uuid, boolean) from public, anon;
grant execute on function public.request_join(text, text) to authenticated;
grant execute on function public.cancel_join_request() to authenticated;
grant execute on function public.get_my_access() to authenticated;
grant execute on function public.acknowledge_access() to authenticated;
grant execute on function public.request_pin_reset(uuid) to authenticated;
grant execute on function public.set_new_pin(uuid, text, text) to authenticated;
grant execute on function public.admin_list_requests() to authenticated;
grant execute on function public.admin_decide_join(uuid, boolean) to authenticated;
grant execute on function public.admin_decide_reset(uuid, boolean) to authenticated;
grant execute on function public.admin_list_players() to authenticated;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;
grant execute on function public.admin_set_active(uuid, boolean) to authenticated;
