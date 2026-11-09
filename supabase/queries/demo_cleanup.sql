-- Removes everything demo_match.sql added: every match at "Demo ground" (with its teams, score
-- and any ratings given in it) and the Demo players. Run by hand in the Supabase SQL editor.
-- Refuses unless app_config.test_mode = 'true'. Real players and their other matches are untouched.

do $$
declare
  v_demo uuid[] := array(select id from public.players where display_name like 'Demo %');
begin
  if coalesce((select value from public.app_config where key = 'test_mode'), 'false') <> 'true' then
    raise exception 'test_mode is not true: refusing to delete anything';
  end if;

  -- Matches cascade to participants, innings, balls, ratings and rating progress.
  delete from public.matches where venue = 'Demo ground';

  delete from public.match_skill_scores where player_id = any (v_demo);
  delete from public.skill_ratings where player_id = any (v_demo);
  delete from public.season0_ratings where rater_id = any (v_demo) or ratee_id = any (v_demo);
  delete from public.players where id = any (v_demo);
end;
$$;
