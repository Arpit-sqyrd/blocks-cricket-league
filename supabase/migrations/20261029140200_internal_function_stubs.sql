-- Internal jobs: cron and the recompute only, never clients. The bodies arrive in Task 10
-- (recompute_ratings) and Task 17 (tick) via `create or replace`, which keeps these revokes.

create function public.recompute_ratings()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  null; -- implemented in Task 10
end;
$$;
revoke all on function public.recompute_ratings() from public, anon, authenticated;

create function public.tick()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
begin
  null; -- implemented in Task 17
end;
$$;
revoke all on function public.tick() from public, anon, authenticated;
