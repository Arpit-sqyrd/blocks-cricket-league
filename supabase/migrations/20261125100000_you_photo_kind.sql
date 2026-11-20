-- Task 48 (Phase 6j): your photo, your name, and whether you play or watch.
--
-- players.kind is 'player' (default) or 'spectator'. Spectators watch only: join_match and
-- propose_match refuse them (SPECTATOR), so they never reach match_participants, and so never
-- reach the pool, captains or scoring. Switching to spectator leaves your proposed and teams_set
-- matches through leave_match, so captain replacement and the pool stay right; a live match is
-- untouched.
--
-- players.avatar_version is null when there's no photo and changes on each upload, so phones
-- fetch the new file. The photo itself is <player_id>.webp in the public Storage bucket
-- 'avatars'; a signed-in player may write only their own file. Nothing here returns rating data
-- (ANON-*).

-- ---------------------------------------------------------------- columns

alter table public.players
  add column kind text not null default 'player' check (kind in ('player', 'spectator')),
  add column avatar_version integer;
alter table public.join_requests
  add column kind text not null default 'player' check (kind in ('player', 'spectator'));

-- ---------------------------------------------------------------- helpers

-- Spectators watch only. Locks the caller's row (FOR SHARE) so a switch to spectator that is
-- running at the same moment either sees this join and leaves it, or makes this join refuse.
create function private.require_player_kind(p_player_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_kind text;
begin
  select kind into v_kind from public.players where id = p_player_id for share;
  if v_kind = 'spectator' then
    raise exception using errcode = 'P0001', message = 'SPECTATOR';
  end if;
end;
$$;
revoke all on function private.require_player_kind(uuid) from public, anon, authenticated;

-- 'player' when null; BAD_KIND for anything else that isn't a kind.
create function private.clean_kind(p_kind text)
returns text
language plpgsql
immutable
as $$
begin
  if p_kind is null then
    return 'player';
  end if;
  if p_kind not in ('player', 'spectator') then
    raise exception using errcode = 'P0001', message = 'BAD_KIND';
  end if;
  return p_kind;
end;
$$;
revoke all on function private.clean_kind(text) from public, anon, authenticated;

-- As in 20261112100000_signup_admin.sql, carrying the request's kind over to the player.
create or replace function private.approve_join(p_request public.join_requests, p_admin uuid, p_make_admin boolean)
returns uuid
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_player uuid;
begin
  insert into public.players (display_name, pin_hash, is_admin, approved_by, approved_at, kind)
  values (p_request.display_name, p_request.pin_hash, p_make_admin, p_admin, now(),
          coalesce(p_request.kind, 'player'))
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

-- ---------------------------------------------------------------- sign-up

-- As in 20261112100000_signup_admin.sql, plus "How will you take part?". The old two-argument
-- call still works through the default.
drop function public.request_join(text, text);
create function public.request_join(p_display_name text, p_pin text, p_kind text default 'player')
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_name text := private.clean_name(p_display_name);
  v_kind text;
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
  v_kind := private.clean_kind(p_kind);

  -- Serialise requests for the same name, then check players (active or removed) and requests.
  perform pg_advisory_xact_lock(hashtext('join:' || lower(v_name)));
  if exists (select 1 from public.players where lower(display_name) = lower(v_name))
     or exists (select 1 from public.join_requests
                 where lower(display_name) = lower(v_name) and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'NAME_TAKEN';
  end if;

  insert into public.join_requests (auth_uid, display_name, pin_hash, kind)
  values (auth.uid(), v_name, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), v_kind);
  perform private.notify_admins('join_request', jsonb_build_object('display_name', v_name));
end;
$$;
revoke all on function public.request_join(text, text, text) from public, anon;
grant execute on function public.request_join(text, text, text) to authenticated;

-- As in 20261112100000_signup_admin.sql, plus kind (the player's, or the waiting request's) and
-- played: matches you were in, didn't leave, that reached over or closed. Tips show while < 2.
create or replace function public.get_my_access()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_state  text := 'none';
  v_name   text;
  v_admin  boolean := false;
  v_player uuid;
  v_kind   text;
  v_played integer := 0;
  v_reset  jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('state', 'none', 'display_name', null, 'is_admin', false,
                              'kind', null, 'played', 0, 'reset', null);
  end if;
  perform private.expire_pin_resets();

  select 'player', p.display_name, p.is_admin, p.id, p.kind
    into v_state, v_name, v_admin, v_player, v_kind
    from public.player_sessions ps
    join public.players p on p.id = ps.player_id and p.active
   where ps.auth_uid = auth.uid();

  if v_name is null then
    v_state := 'none';
    select case r.status when 'pending' then 'pending' else 'rejected' end, r.display_name, r.kind
      into v_state, v_name, v_kind
      from public.join_requests r
     where r.auth_uid = auth.uid()
       and (r.status = 'pending' or (r.status = 'rejected' and not r.seen))
     order by r.created_at desc
     limit 1;
    v_state := coalesce(v_state, 'none');
  else
    select count(*) into v_played
      from public.match_participants mp
      join public.matches m on m.id = mp.match_id
     where mp.player_id = v_player and mp.left_at is null
       and m.status in ('over', 'closed');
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
                            'is_admin', coalesce(v_admin, false), 'kind', v_kind,
                            'played', coalesce(v_played, 0), 'reset', v_reset);
end;
$$;

-- ---------------------------------------------------------------- lists

-- As in 20261112100000_signup_admin.sql, plus each join request's kind.
create or replace function public.admin_list_requests()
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
                                          'created_at', r.created_at, 'kind', r.kind)
                       order by r.created_at)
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

-- Everyone, removed players included. Never any rating data (ANON-09).
drop function public.admin_list_players();
create function public.admin_list_players()
returns table (id uuid, display_name text, is_admin boolean, active boolean,
               kind text, avatar_version integer)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.require_admin();
  return query
    select p.id, p.display_name, p.is_admin, p.active, p.kind, p.avatar_version
      from public.players p
     order by lower(p.display_name);
end;
$$;
revoke all on function public.admin_list_players() from public, anon;
grant execute on function public.admin_list_players() to authenticated;

-- As in 20261115100000_sign_in_by_name.sql, plus kind and avatar_version. Never any rating data
-- (ANON-02).
drop function public.list_players();
create function public.list_players()
returns table (id uuid, display_name text, kind text, avatar_version integer)
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return query
    select p.id, p.display_name, p.kind, p.avatar_version
      from public.players p
     where p.active
     order by lower(p.display_name);
end;
$$;
revoke all on function public.list_players() from public, anon;
grant execute on function public.list_players() to authenticated;

-- ---------------------------------------------------------------- your name and kind

-- Trimmed, inner spaces collapsed, 1–40 characters (the players.display_name rule), unique
-- ignoring case among players (active or removed) and waiting join requests. Changing only the
-- case of your own name is fine. Past matches and stats follow the player id, not the name.
create function public.set_display_name(p_name text)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_me   uuid := private.current_player_id();
  -- The same rules as sign-up (2–20 letters, spaces . ' -), so one message fits both.
  v_name text := private.clean_name(p_name);
begin
  if v_name is null then
    raise exception using errcode = 'P0001', message = 'NAME_INVALID';
  end if;
  -- Same lock as request_join, so a rename and a sign-up can't take one name at once.
  perform pg_advisory_xact_lock(hashtext('join:' || lower(v_name)));
  if exists (select 1 from public.players where lower(display_name) = lower(v_name) and id <> v_me)
     or exists (select 1 from public.join_requests
                 where lower(display_name) = lower(v_name) and status = 'pending') then
    raise exception using errcode = 'P0001', message = 'NAME_TAKEN';
  end if;
  update public.players set display_name = v_name where id = v_me;
end;
$$;
revoke all on function public.set_display_name(text) from public, anon;
grant execute on function public.set_display_name(text) to authenticated;

-- Player or spectator. Becoming a spectator leaves every proposed or teams_set match you're in,
-- exactly as Can't make it would (leave_match: a captain is replaced, too few left goes back to
-- proposed); a live match is untouched. Returns how many matches you left.
create function public.set_my_kind(p_kind text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_me    uuid := private.current_player_id();
  v_kind  text;
  v_match uuid;
  v_left  integer := 0;
begin
  if p_kind is null then
    raise exception using errcode = 'P0001', message = 'BAD_KIND';
  end if;
  v_kind := private.clean_kind(p_kind);
  -- Row lock first: a join running now either finishes before this scan (and is left below)
  -- or waits and then sees 'spectator' (require_player_kind).
  update public.players set kind = v_kind where id = v_me;

  if v_kind = 'spectator' then
    for v_match in
      select mp.match_id
        from public.match_participants mp
        join public.matches m on m.id = mp.match_id
       where mp.player_id = v_me and mp.left_at is null
         and m.status in ('proposed', 'teams_set')
       order by mp.match_id
         for update of m
    loop
      perform public.leave_match(v_match);
      v_left := v_left + 1;
    end loop;
  end if;
  return jsonb_build_object('left', v_left);
end;
$$;
revoke all on function public.set_my_kind(text) from public, anon;
grant execute on function public.set_my_kind(text) to authenticated;

-- ---------------------------------------------------------------- spectators can't play

-- As in 20261114100000_match_flow.sql, refusing a spectator (the proposer is counted in).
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
  perform private.require_player_kind(v_me);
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

-- As in 20261120100000_captains_pick.sql, refusing a spectator. The kind check (a row lock on
-- the caller) comes before the match lock, the same order set_my_kind takes them.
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
  perform private.require_player_kind(v_me);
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

-- As in 20261114100000_match_flow.sql, but someone who became a spectator during the last game
-- (a live match is left alone) isn't copied into the next one. If that was a captain, "same
-- sides" can't keep them, so the next game gets new sides.
create or replace function public.play_again(p_match_id uuid, p_new_sides boolean)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_new boolean;
  v_id uuid;
  v_a uuid;
  v_b uuid;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'over' or now() > v_match.over_at + interval '2 hours' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  v_new := p_new_sides
           or exists (select 1 from public.players
                       where id in (v_match.captain_a, v_match.captain_b) and kind = 'spectator');

  insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b, keeps_captains)
  values (v_me, now(), v_match.venue, 'teams_set',
          case when v_new then null else v_match.captain_a end,
          case when v_new then null else v_match.captain_b end,
          not v_new)
  returning id into v_id;

  insert into public.match_participants (match_id, player_id, team, joined_at)
  select v_id, mp.player_id, case when v_new then null else mp.team end, now()
    from public.match_participants mp
    join public.players p on p.id = mp.player_id
   where mp.match_id = p_match_id and mp.left_at is null and p.kind = 'player';

  if v_new then
    select t.captain_a, t.captain_b into v_a, v_b from private.top_captains(v_id) t;
    if v_a is null then
      raise exception using errcode = 'P0001', message = 'NOT_ENOUGH_PLAYERS';
    end if;
    perform private.set_captains(v_id, v_a, v_b);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- photos

-- The public bucket and the "only your own file" policies. Storage is switched off in the local
-- stack CI uses (supabase/config.toml [storage] enabled = false), where storage.buckets is the
-- bare init-script table without public / file_size_limit / allowed_mime_types; there the bucket
-- row is skipped. The hosted project always has the full storage schema.
do $$
begin
  if exists (select 1 from pg_attribute
              where attrelid = to_regclass('storage.buckets')
                and attname = 'allowed_mime_types' and not attisdropped) then
    execute $sql$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('avatars', 'avatars', true, 204800, array['image/webp', 'image/jpeg', 'image/png'])
      on conflict (id) do update
        set public = excluded.public,
            file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types
    $sql$;
  else
    raise notice 'storage.buckets has no allowed_mime_types column: avatars bucket not created';
  end if;

  if to_regclass('storage.objects') is not null then
    -- Reading goes through the public URL. The SELECT policy is still needed for an upsert
    -- (upload with upsert: true checks the existing row), and only ever matches your own file.
    execute 'drop policy if exists "avatars: read own" on storage.objects';
    execute 'drop policy if exists "avatars: insert own" on storage.objects';
    execute 'drop policy if exists "avatars: update own" on storage.objects';
    execute 'drop policy if exists "avatars: delete own" on storage.objects';
    execute $sql$
      create policy "avatars: read own" on storage.objects for select to authenticated
        using (bucket_id = 'avatars' and name = (select public.my_player_id())::text || '.webp')
    $sql$;
    execute $sql$
      create policy "avatars: insert own" on storage.objects for insert to authenticated
        with check (bucket_id = 'avatars' and name = (select public.my_player_id())::text || '.webp')
    $sql$;
    execute $sql$
      create policy "avatars: update own" on storage.objects for update to authenticated
        using (bucket_id = 'avatars' and name = (select public.my_player_id())::text || '.webp')
        with check (bucket_id = 'avatars' and name = (select public.my_player_id())::text || '.webp')
    $sql$;
    execute $sql$
      create policy "avatars: delete own" on storage.objects for delete to authenticated
        using (bucket_id = 'avatars' and name = (select public.my_player_id())::text || '.webp')
    $sql$;
  end if;
end;
$$;

-- After an upload: the next version, so every phone fetches the new file.
create function public.bump_avatar()
returns integer
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_version integer;
begin
  update public.players
     set avatar_version = coalesce(avatar_version, 0) + 1
   where id = v_me
  returning avatar_version into v_version;
  return v_version;
end;
$$;
revoke all on function public.bump_avatar() from public, anon;
grant execute on function public.bump_avatar() to authenticated;

-- No photo. The file stays in Storage (Supabase refuses deletes on storage tables from SQL; the
-- app can delete its own file through the Storage API under "avatars: delete own"), but a null
-- version hides it everywhere, and the next upload overwrites it.
create function public.remove_avatar()
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  update public.players set avatar_version = null where id = v_me;
end;
$$;
revoke all on function public.remove_avatar() from public, anon;
grant execute on function public.remove_avatar() to authenticated;

-- An admin removes anyone's photo (Admin). Same effect as remove_avatar.
create function public.admin_remove_avatar(p_player_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = public, private
as $$
begin
  perform private.require_admin();
  update public.players set avatar_version = null where id = p_player_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;
end;
$$;
revoke all on function public.admin_remove_avatar(uuid) from public, anon;
grant execute on function public.admin_remove_avatar(uuid) to authenticated;
