-- Extensions the app relies on, plus the non-exposed `private` schema.
-- pgtap is deliberately absent: `supabase test db` installs it in CI only.

-- bcrypt PIN hashing via crypt()/gen_salt() (Task 7).
create extension if not exists pgcrypto with schema extensions;

-- Runs public.tick() every 5 minutes (Task 17). Supabase installs pg_cron into pg_catalog.
create extension if not exists pg_cron with schema pg_catalog;

-- HTTP calls from the notification_outbox trigger to the send-push Edge Function (Task 20).
create extension if not exists pg_net with schema extensions;

-- Raw-data helpers and definer-only functions live here. The schema is not listed in
-- config.toml [api].schemas, and the API roles get no access to it.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
