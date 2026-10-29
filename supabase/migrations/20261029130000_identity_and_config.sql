-- Players, their sessions and PIN attempts, plus the key/value config.
-- RLS is on for every table with no policies: clients reach these only through RPCs.

create table public.players (
  id            uuid primary key default gen_random_uuid(),
  display_name  text not null unique check (length(btrim(display_name)) between 1 and 40),
  pin_hash      text,                          -- null = unclaimed
  active        boolean not null default true,
  captain_count integer not null default 0 check (captain_count >= 0),
  created_at    timestamptz not null default now()
);
alter table public.players enable row level security;

-- One player may have several sessions (phone + laptop).
create table public.player_sessions (
  auth_uid   uuid primary key references auth.users (id) on delete cascade,
  player_id  uuid not null references public.players (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.player_sessions enable row level security;
create index player_sessions_player_id_idx on public.player_sessions (player_id);

create table public.pin_attempts (
  id           uuid primary key default gen_random_uuid(),
  player_id    uuid not null references public.players (id) on delete cascade,
  attempted_at timestamptz not null default now(),
  ok           boolean not null
);
alter table public.pin_attempts enable row level security;
create index pin_attempts_player_time_idx on public.pin_attempts (player_id, attempted_at desc);

-- Tunables live here so they change without a deploy. season0_reveal_at is set in Task 8.
create table public.app_config (
  key   text primary key,
  value text not null
);
alter table public.app_config enable row level security;

insert into public.app_config (key, value) values
  ('test_mode', 'true'),
  ('min_players', '10'),
  ('prior_weight', '3'),
  ('decay', '0.85'),
  ('offset_shrink', '10'),
  ('evenness_k', '15'),
  ('small_team_bonus', '0.3'),
  ('rating_gate', 'soft')
on conflict (key) do nothing;
