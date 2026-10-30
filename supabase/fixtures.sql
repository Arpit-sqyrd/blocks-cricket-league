-- Fixture data for CI and the testing phase. Every insert skips rows that already exist.
--
-- Production runs this file once. `db push --include-seed` remembers each seed path and, when a
-- file changes later, only records its new hash without running it. So an edit here reaches CI
-- but not production: put a fixture change for production in a new seed file instead.
-- (This file was seed.sql until 2026-10-30; it was renamed so production would run it.)

-- 12 fixture players, all with PIN 0000. Task 9's ranking fixtures look them up by name.
insert into public.players (display_name, pin_hash)
select name, extensions.crypt('0000', extensions.gen_salt('bf'))
  from unnest(array[
    'Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
    'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir'
  ]) as name
on conflict (display_name) do nothing;

-- Placeholder Season 0 reveal (Friday 7 pm IST). The real time is set at launch (Task 26).
insert into public.app_config (key, value) values
  ('season0_reveal_at', '2026-11-13T19:00:00+05:30')
on conflict (key) do nothing;
