-- The only row-level policies in the app (docs/PLAN.md → "Data model"). Every other table has
-- RLS on and no policy, so clients see nothing and can write nothing there; access goes
-- through SECURITY DEFINER RPCs. Never add a policy to a raw rating, vote or identity table.

create policy "signed-in users read matches"
  on public.matches for select to authenticated using (true);

create policy "signed-in users read participants"
  on public.match_participants for select to authenticated using (true);

create policy "signed-in users read matchup options"
  on public.matchup_options for select to authenticated using (true);

create policy "signed-in users read trades"
  on public.trades for select to authenticated using (true);

create policy "signed-in users read skill ratings"
  on public.skill_ratings for select to authenticated using (true);

create policy "players manage their own push subscriptions"
  on public.push_subscriptions for all to authenticated
  using (player_id = public.my_player_id())
  with check (player_id = public.my_player_id());
