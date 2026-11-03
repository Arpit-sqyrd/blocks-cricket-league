-- Clean start (Task 29): deletes every player, join and PIN reset request, PIN attempt and all
-- play data. Settings in app_config (reveal time, test_mode and the rest) stay.
-- Run in Supabase → SQL Editor. Refuses with RESET_REFUSED (and deletes nothing) unless
-- app_config.test_mode = 'true'.
-- Afterwards: open the app, tap I'm new and ask to join, then run
-- supabase/queries/bootstrap_admin.sql with your name to become the first admin.
select private.clear_all_data();
