-- Wipes play data between test rounds. Called only by supabase/reset_test_data.sql, which an
-- operator runs by hand; it lives here so pgTAP can prove the guard (TM-03, TM-04).
-- Keeps players, their PINs and sessions. Refuses unless app_config.test_mode = 'true', and the
-- check and the deletes run in one statement, so a refusal deletes nothing.

create function private.reset_test_data()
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

  -- Cascades to participants, matchup options and votes, trades, match ratings, rating
  -- progress and per-match scores.
  delete from public.matches;
  delete from public.season0_ratings;
  delete from public.skill_ratings;
  delete from public.leaderboard_snapshots;
  delete from public.notification_outbox;
  update public.players set captain_count = 0 where captain_count <> 0;
  -- Lets Season 0 reveal again after a reset (the key arrives in Task 11).
  delete from public.app_config where key = 'season0_computed_at';
end;
$$;
revoke all on function private.reset_test_data() from public, anon, authenticated, service_role;
