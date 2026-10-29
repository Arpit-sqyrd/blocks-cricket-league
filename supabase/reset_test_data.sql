-- Clear play data before launch or between test rounds: matches, ratings, votes, trades,
-- snapshots and queued notifications. Players, PINs and sessions stay.
-- Run in Supabase → SQL Editor. Refuses with RESET_REFUSED (and deletes nothing) unless
-- app_config.test_mode = 'true'.
select private.reset_test_data();
