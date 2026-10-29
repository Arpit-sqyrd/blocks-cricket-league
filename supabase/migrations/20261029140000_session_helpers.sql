-- Resolve the calling session to a player.

-- Every RPC starts with this. Raises NOT_SIGNED_IN (no session, or a session that hasn't
-- claimed a player) or NOT_ON_ROSTER (the claimed player is inactive).
create function private.current_player_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_player uuid;
  v_active boolean;
begin
  if auth.uid() is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;

  select p.id, p.active
    into v_player, v_active
    from public.player_sessions ps
    join public.players p on p.id = ps.player_id
   where ps.auth_uid = auth.uid();

  if v_player is null then
    raise exception using errcode = 'P0001', message = 'NOT_SIGNED_IN';
  end if;
  if not v_active then
    raise exception using errcode = 'P0001', message = 'NOT_ON_ROSTER';
  end if;
  return v_player;
end;
$$;
revoke all on function private.current_player_id() from public, anon, authenticated;

-- Non-raising twin for row-level policies, which run with the caller's rights and so can
-- neither read player_sessions nor reach the private schema. Returns only the caller's own
-- player id (or null), so it reveals nothing about anyone else.
create function public.my_player_id()
returns uuid
language sql
stable
security definer
set search_path = public, private
as $$
  select ps.player_id
    from public.player_sessions ps
    join public.players p on p.id = ps.player_id and p.active
   where ps.auth_uid = auth.uid();
$$;
revoke all on function public.my_player_id() from public, anon;
grant execute on function public.my_player_id() to authenticated;
