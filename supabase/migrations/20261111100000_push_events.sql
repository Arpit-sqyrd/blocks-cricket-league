-- Task 20: web push. Events land in notification_outbox; an after-insert trigger hands each row
-- to the send-push Edge Function through pg_net, authenticated with PUSH_HOOK_SECRET from Vault.
-- Where the Vault secret or functions_url is missing (CI), rows simply stay unsent.

-- The project's Edge Functions base URL. Harmless anywhere the Vault secret is absent.
insert into public.app_config (key, value)
values ('functions_url', 'https://ymsehisxrqhlsisrhoys.supabase.co/functions/v1')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- outbox → send-push
create function private.dispatch_push()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_url text := (select value from public.app_config where key = 'functions_url');
  v_secret text;
begin
  begin
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'PUSH_HOOK_SECRET';
  exception when others then
    v_secret := null; -- no Vault here
  end;
  if v_url is null or v_secret is null then
    return new;
  end if;
  perform net.http_post(
    url := v_url || '/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    body := jsonb_build_object('id', new.id));
  return new;
end;
$$;
revoke all on function private.dispatch_push() from public, anon, authenticated;

create trigger notification_outbox_dispatch
  after insert on public.notification_outbox
  for each row execute function private.dispatch_push();

-- ---------------------------------------------------------------- events

-- A new request: everyone else on the roster hears about it.
create function private.push_match_proposed()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if new.status = 'proposed' then
    insert into public.notification_outbox (player_id, kind, payload)
    select p.id, 'match_proposed',
           jsonb_build_object('match_id', new.id, 'starts_at', new.starts_at, 'venue', new.venue)
      from public.players p
     where p.active and p.id <> new.proposed_by;
  end if;
  return new;
end;
$$;
revoke all on function private.push_match_proposed() from public, anon, authenticated;
create trigger matches_push_proposed after insert on public.matches
  for each row execute function private.push_match_proposed();

-- Quorum: the captain vote opens for the participants. Captains picked: both captains are told.
create function private.push_match_status()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if old.status = 'proposed' and new.status = 'matchup_vote' then
    insert into public.notification_outbox (player_id, kind, payload)
    select mp.player_id, 'vote_open', jsonb_build_object('match_id', new.id, 'starts_at', new.starts_at)
      from public.match_participants mp
     where mp.match_id = new.id and mp.left_at is null;
  elsif old.status = 'matchup_vote' and new.status = 'teams_set' then
    insert into public.notification_outbox (player_id, kind, payload)
    select c, 'captain', jsonb_build_object('match_id', new.id, 'starts_at', new.starts_at)
      from unnest(array[new.captain_a, new.captain_b]) c
     where c is not null;
  end if;
  return new;
end;
$$;
revoke all on function private.push_match_status() from public, anon, authenticated;
create trigger matches_push_status after update of status on public.matches
  for each row execute function private.push_match_status();

-- 7, 8 or 9 in: "N more needed" to everyone who hasn't answered, at most once per match per hour.
create function private.push_more_needed()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_match public.matches%rowtype;
  v_in integer;
  v_min integer := private.config_numeric('min_players')::integer;
begin
  if new.left_at is not null then
    return new;
  end if;
  select * into v_match from public.matches where id = new.match_id;
  if v_match.status <> 'proposed' then
    return new;
  end if;
  v_in := private.active_count(new.match_id);
  if v_in between v_min - 3 and v_min - 1
     and not exists (select 1 from public.notification_outbox o
                      where o.kind = 'more_needed' and o.payload ->> 'match_id' = new.match_id::text
                        and o.created_at > now() - interval '1 hour') then
    insert into public.notification_outbox (player_id, kind, payload)
    select p.id, 'more_needed',
           jsonb_build_object('match_id', new.match_id, 'starts_at', v_match.starts_at, 'needed', v_min - v_in)
      from public.players p
     where p.active
       and not exists (select 1 from public.match_participants mp
                        where mp.match_id = new.match_id and mp.player_id = p.id);
  end if;
  return new;
end;
$$;
revoke all on function private.push_more_needed() from public, anon, authenticated;
create trigger match_participants_push_more_needed
  after insert or update of left_at on public.match_participants
  for each row execute function private.push_more_needed();

-- The Season 0 reveal: everyone.
create function private.push_season0_reveal()
returns trigger
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if new.key = 'season0_computed_at' then
    insert into public.notification_outbox (player_id, kind, payload)
    select id, 'season0_reveal', '{}'::jsonb from public.players where active;
  end if;
  return new;
end;
$$;
revoke all on function private.push_season0_reveal() from public, anon, authenticated;
create trigger app_config_push_reveal after insert on public.app_config
  for each row execute function private.push_season0_reveal();

-- 6 hours before a match's rating window closes (over + 48h), players who haven't finished
-- rating it get one reminder. tick() calls this.
create function private.queue_rating_closing()
returns integer
language plpgsql
set search_path = public, private
as $$
declare
  v_sent integer;
begin
  insert into public.notification_outbox (player_id, kind, payload)
  select mp.player_id, 'rating_closing', jsonb_build_object('match_id', m.id, 'starts_at', m.starts_at)
    from public.matches m
    join public.match_participants mp on mp.match_id = m.id and mp.left_at is null
   where m.status = 'over'
     and now() >= m.over_at + interval '42 hours'
     and (select count(*) from public.rating_progress rp
           where rp.match_id = m.id and rp.rater_id = mp.player_id) < private.active_count(m.id) - 1
     and not exists (select 1 from public.notification_outbox o
                      where o.player_id = mp.player_id and o.kind = 'rating_closing'
                        and o.payload ->> 'match_id' = m.id::text);
  get diagnostics v_sent = row_count;
  return v_sent;
end;
$$;
revoke all on function private.queue_rating_closing() from public, anon, authenticated;

-- As in 20261110100000_match_rating_flow.sql, plus the 6-hours-left reminder.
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

  perform private.queue_rating_pushes();
  perform private.queue_rating_closing();
end;
$$;

-- ---------------------------------------------------------------- subscriptions
-- Save this device's push subscription for the caller. A device belongs to one player at a time,
-- so an endpoint saved by someone else on this browser (test-mode switching) moves to the caller.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  insert into public.push_subscriptions (player_id, endpoint, p256dh, auth)
  values (v_me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint)
  do update set player_id = v_me, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
end;
$$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- Forget this device (alerts off, or signing out). Only the caller's own row.
create function public.delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  delete from public.push_subscriptions
   where endpoint = p_endpoint and player_id = private.current_player_id();
end;
$$;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;
