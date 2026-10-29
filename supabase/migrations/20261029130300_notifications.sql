-- Web push subscriptions and the outbox the send-push Edge Function drains (Task 20).

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create index push_subscriptions_player_idx on public.push_subscriptions (player_id);

create table public.notification_outbox (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players (id) on delete cascade,
  kind       text not null,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
alter table public.notification_outbox enable row level security;
create index notification_outbox_unsent_idx on public.notification_outbox (created_at) where sent_at is null;
