-- Raw ratings (never readable by clients) and the computed results recompute_ratings() writes.

create type public.skill as enum ('bat', 'bowl', 'field');

create table public.match_ratings (
  id          uuid primary key default gen_random_uuid(),
  match_id    uuid not null references public.matches (id) on delete cascade,
  rater_id    uuid not null references public.players (id),
  ratee_id    uuid not null references public.players (id),
  skill       public.skill not null,
  score       smallint not null check (score between 1 and 10),
  rater_type  text not null default 'player' check (rater_type in ('player', 'spectator')),
  created_at  timestamptz not null default now(),
  unique (match_id, rater_id, ratee_id, skill),
  check (rater_id <> ratee_id)
);
alter table public.match_ratings enable row level security;
-- Intentionally NO select/insert/update/delete policies. Access only via SECURITY DEFINER RPCs.
create index match_ratings_ratee_idx on public.match_ratings (ratee_id, skill);

-- One row per answered player, including whole-player skips. Drives the rating gate.
create table public.rating_progress (
  match_id    uuid not null references public.matches (id) on delete cascade,
  rater_id    uuid not null references public.players (id),
  ratee_id    uuid not null references public.players (id),
  unseen      boolean not null default false,
  answered_at timestamptz not null default now(),
  primary key (match_id, rater_id, ratee_id),
  check (rater_id <> ratee_id)
);
alter table public.rating_progress enable row level security;

-- tier: 1 = 1–3, 2 = 4–6, 3 = 7–8, 4 = 9–10; NULL = not sure (excluded from every average).
create table public.season0_ratings (
  rater_id   uuid not null references public.players (id),
  ratee_id   uuid not null references public.players (id),
  skill      public.skill not null,
  tier       smallint check (tier between 1 and 4),
  updated_at timestamptz not null default now(),
  primary key (rater_id, ratee_id, skill),
  check (rater_id <> ratee_id)
);
alter table public.season0_ratings enable row level security;
create index season0_ratings_ratee_idx on public.season0_ratings (ratee_id, skill);

-- Written only by recompute_ratings().
create table public.skill_ratings (
  player_id      uuid not null references public.players (id) on delete cascade,
  skill          public.skill not null,
  rating         numeric(4, 2) not null,
  rated_matches  integer not null default 0,
  season0_raters integer not null default 0,
  provisional    boolean not null default true,
  updated_at     timestamptz not null default now(),
  primary key (player_id, skill)
);
alter table public.skill_ratings enable row level security;

-- Written by recompute_ratings(). get_profile() shows a row only when raters >= 4.
create table public.match_skill_scores (
  match_id  uuid not null references public.matches (id) on delete cascade,
  player_id uuid not null references public.players (id),
  skill     public.skill not null,
  score     numeric(4, 2) not null,
  raters    integer not null,
  primary key (match_id, player_id, skill)
);
alter table public.match_skill_scores enable row level security;

create table public.leaderboard_snapshots (
  snapshot_at   timestamptz not null,
  player_id     uuid not null references public.players (id) on delete cascade,
  bat           numeric(4, 2),
  bowl          numeric(4, 2),
  field         numeric(4, 2),
  overall       numeric(4, 2),
  overall_rank  integer,
  rated_matches integer not null default 0,
  provisional   boolean not null default true,
  primary key (snapshot_at, player_id)
);
alter table public.leaderboard_snapshots enable row level security;
