-- Task 29: a clean start. Deletes every player, join and PIN reset request, PIN attempt and all
-- play data; keeps app_config. Called only by supabase/clear_all_data.sql, which an operator
-- runs by hand; it lives here so pgTAP can prove the guard (TM-05). Same guard as the reset.

create function private.clear_all_data()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if coalesce((select value from public.app_config where key = 'test_mode'), 'false') <> 'true' then
    raise exception using errcode = 'P0001', message = 'RESET_REFUSED',
      detail = 'app_config.test_mode is not ''true''';
  end if;

  perform private.reset_test_data();
  delete from public.pin_reset_requests;
  delete from public.join_requests;
  delete from public.pin_attempts;
  -- Cascades to sessions, push subscriptions and queued notifications.
  delete from public.players;
end;
$$;
revoke all on function private.clear_all_data() from public, anon, authenticated, service_role;
