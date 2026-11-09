-- Try a whole match on your own, with no other phones (run by hand in the Supabase SQL editor).
--
-- Adds 7 demo players (Demo Asha … Demo Gita, who can't sign in) and a match today at
-- "Demo ground" with you and them already in. Open it from Home: Make teams → Start → Score this
-- game → score both innings → Match over. Remove it all with demo_cleanup.sql.
--
-- Refuses unless app_config.test_mode = 'true'. Change v_me if your name isn't Arpit.

do $$
declare
  v_me uuid := (select id from public.players where lower(display_name) = 'arpit');
  v_match uuid;
begin
  if coalesce((select value from public.app_config where key = 'test_mode'), 'false') <> 'true' then
    raise exception 'test_mode is not true: no demo data on a live league';
  end if;
  if v_me is null then
    raise exception 'No player called Arpit: change v_me at the top of this script';
  end if;

  insert into public.players (display_name)
  select 'Demo ' || n
    from unnest(array['Asha', 'Bilal', 'Chetan', 'Divya', 'Esha', 'Farhan', 'Gita']) n
  on conflict do nothing;

  insert into public.matches (proposed_by, starts_at, venue)
  values (v_me, now(), 'Demo ground')
  returning id into v_match;

  insert into public.match_participants (match_id, player_id)
  select v_match, v_me
  union all
  select v_match, id from public.players where display_name like 'Demo %';
end;
$$;
