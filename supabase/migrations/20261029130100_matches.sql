-- Matches and everything decided before play: participants, captain matchups, votes, trades.

create type public.match_status as enum (
  'proposed', 'matchup_vote', 'teams_set', 'live', 'over', 'closed', 'cancelled'
);

create table public.matches (
  id          uuid primary key default gen_random_uuid(),
  proposed_by uuid not null references public.players (id),
  starts_at   timestamptz not null,
  venue       text not null check (length(btrim(venue)) between 1 and 80),
  status      public.match_status not null default 'proposed',
  captain_a   uuid references public.players (id),
  captain_b   uuid references public.players (id),
  a_start_at  timestamptz,
  b_start_at  timestamptz,
  started_at  timestamptz,
  over_at     timestamptz,
  closed_at   timestamptz,
  created_at  timestamptz not null default now(),
  check (captain_a is null or captain_b is null or captain_a <> captain_b)
);
alter table public.matches enable row level security;
create index matches_status_starts_idx on public.matches (status, starts_at);

create table public.match_participants (
  match_id  uuid not null references public.matches (id) on delete cascade,
  player_id uuid not null references public.players (id),
  team      char(1) check (team in ('A', 'B')),
  joined_at timestamptz not null default now(),
  left_at   timestamptz,
  primary key (match_id, player_id)
);
alter table public.match_participants enable row level security;
create index match_participants_player_idx on public.match_participants (player_id);

create table public.matchup_options (
  id           uuid primary key default gen_random_uuid(),
  match_id     uuid not null references public.matches (id) on delete cascade,
  player_1     uuid not null references public.players (id),
  player_2     uuid not null references public.players (id),
  source       text not null check (source in ('suggested', 'nominated')),
  nominated_by uuid references public.players (id),
  created_at   timestamptz not null default now(),
  check (player_1 <> player_2),
  check (source = 'suggested' or nominated_by is not null)
);
alter table public.matchup_options enable row level security;
-- A pair is the same pair whichever order it was entered in.
create unique index matchup_options_pair_uidx
  on public.matchup_options (match_id, least(player_1, player_2), greatest(player_1, player_2));

create table public.matchup_votes (
  match_id   uuid not null references public.matches (id) on delete cascade,
  voter_id   uuid not null references public.players (id),
  option_id  uuid not null references public.matchup_options (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (match_id, voter_id)
);
alter table public.matchup_votes enable row level security;
create index matchup_votes_option_idx on public.matchup_votes (option_id);

create table public.trades (
  id          uuid primary key default gen_random_uuid(),
  match_id    uuid not null references public.matches (id) on delete cascade,
  proposed_by uuid not null references public.players (id),
  give_player uuid not null references public.players (id),
  get_player  uuid not null references public.players (id),
  status      text not null default 'pending'
              check (status in ('pending', 'accepted', 'rejected', 'withdrawn', 'void')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  check (give_player <> get_player)
);
alter table public.trades enable row level security;
-- At most one pending trade per match.
create unique index trades_one_pending_uidx on public.trades (match_id) where status = 'pending';
