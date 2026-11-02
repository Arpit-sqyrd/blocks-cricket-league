-- Task 14: the team balancer (docs/PLAN.md → Task 14). Captains stay on A and B; everyone else
-- is dealt by snake on overall, then improving swaps (and, with an odd count, moves) of
-- non-captains are kept while they shrink the gap, restarted from 8 reproducible deals. Late
-- joiners are placed on the side that keeps the gap smallest; leavers just go (leave_match),
-- nobody moves to fill their place.

-- Each active participant's three skill values for balancing: their current rating, or the
-- league mean for a skill with none (for splitting teams only; never written to a rating).
create function private.balance_values(p_match_id uuid)
returns table (player_id uuid, team char(1), bat double precision, bowl double precision,
               field double precision)
language sql
stable
set search_path = public, private
as $$
  with lm as (select private.config_numeric('league_mean')::double precision as v)
  select mp.player_id, mp.team,
         coalesce((select rating from public.skill_ratings s
                    where s.player_id = mp.player_id and s.skill = 'bat'), lm.v),
         coalesce((select rating from public.skill_ratings s
                    where s.player_id = mp.player_id and s.skill = 'bowl'), lm.v),
         coalesce((select rating from public.skill_ratings s
                    where s.player_id = mp.player_id and s.skill = 'field'), lm.v)
    from public.match_participants mp, lm
   where mp.match_id = p_match_id and mp.left_at is null;
$$;
revoke all on function private.balance_values(uuid) from public, anon, authenticated;

-- The gap the balancer minimises, from per-team skill sums [bat, bowl, field] and sizes:
-- Σ_skill |avgA − avgB|, or with unequal sizes Σ_skill |(avg_small − avg_large) − bonus|, so the
-- side a player short is a little stronger. NULL while a side is empty. One expression (no FROM)
-- so Postgres inlines it inside the search loop.
create function private.balance_gap(
  p_sum_a double precision[], p_n_a integer, p_sum_b double precision[], p_n_b integer,
  p_bonus double precision
)
returns double precision
language sql
immutable
as $$
  select case when p_n_a > 0 and p_n_b > 0 then
           abs(p_sum_a[1] / p_n_a - p_sum_b[1] / p_n_b - sign(p_n_b - p_n_a) * p_bonus)
         + abs(p_sum_a[2] / p_n_a - p_sum_b[2] / p_n_b - sign(p_n_b - p_n_a) * p_bonus)
         + abs(p_sum_a[3] / p_n_a - p_sum_b[3] / p_n_b - sign(p_n_b - p_n_a) * p_bonus)
         end;
$$;
revoke all on function private.balance_gap(double precision[], integer, double precision[], integer, double precision)
  from public, anon, authenticated;

-- Deal n = 0 is the snake on overall; deals 1–8 order the non-captains by
-- hashtext(match_id || player_id || n) and use the same snake, so every run gives the same teams.
-- From each deal, climb: take the best 1-for-1 swap of non-captains, or with an odd count the best
-- single move across (sides stay within one), until nothing improves. Keep the best deal's result
-- (the earliest on a tie). Decision 2026-11-02, Jerry: the plain climb from the snake alone got
-- stuck over the 0.5 limit at 11 and 13 players.
create function private.balance_teams(p_match_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
declare
  c_restarts constant integer := 8;
  v_cap_a uuid;
  v_cap_b uuid;
  v_bonus double precision := coalesce(private.config_numeric('small_team_bonus'), 0)::double precision;
  v_ids uuid[];                 -- captain A, captain B, then the rest in a fixed order
  v_val double precision[];     -- one row per player: bat, bowl, field
  v_n integer;
  v_order integer[];            -- this deal's dealing order of positions 3..n
  v_team char(1)[];
  v_best_team char(1)[];
  v_best_gap double precision;
  v_sum_a double precision[];
  v_sum_b double precision[];
  v_n_a integer;
  v_n_b integer;
  v_cur double precision;
  v_try double precision;
  v_pick_i integer;
  v_pick_j integer;             -- 0 = move player i across
  v_sa double precision[] := array[0, 0, 0];
  v_sb double precision[] := array[0, 0, 0];
  v_snake char(1)[] := array['B', 'A', 'A', 'B'];
  r integer;
  i integer;
  j integer;
  s integer;
begin
  select captain_a, captain_b into v_cap_a, v_cap_b from public.matches where id = p_match_id;
  if v_cap_a is null or v_cap_b is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;

  -- Captains first, then everyone else by overall (ties by the reproducible hash).
  select array_agg(v.player_id order by o.ord, o.overall desc, hashtext(p_match_id::text || v.player_id::text)),
         array_agg(array[v.bat, v.bowl, v.field] order by o.ord, o.overall desc,
                   hashtext(p_match_id::text || v.player_id::text))
    into v_ids, v_val
    from private.balance_values(p_match_id) v
    cross join lateral (select case v.player_id when v_cap_a then 0 when v_cap_b then 1 else 2 end as ord,
                               (v.bat + v.bowl + v.field) / 3 as overall) o;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 2 or v_ids[1] <> v_cap_a or v_ids[2] <> v_cap_b then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;

  for r in 0 .. c_restarts loop
    -- The deal.
    if r = 0 then
      select array_agg(g order by g) into v_order from generate_series(3, v_n) g;
    else
      select array_agg(g order by hashtext(p_match_id::text || v_ids[g]::text || r::text), g)
        into v_order from generate_series(3, v_n) g;
    end if;
    v_team := array['A', 'B']::char(1)[];
    for i in 3 .. v_n loop
      v_team[i] := null;
    end loop;
    for i in 1 .. coalesce(array_length(v_order, 1), 0) loop
      v_team[v_order[i]] := v_snake[((i - 1) % 4) + 1];
    end loop;
    v_sum_a := array[0, 0, 0];
    v_sum_b := array[0, 0, 0];
    v_n_a := 0;
    v_n_b := 0;
    for i in 1 .. v_n loop
      for s in 1 .. 3 loop
        if v_team[i] = 'A' then v_sum_a[s] := v_sum_a[s] + v_val[i][s];
        else v_sum_b[s] := v_sum_b[s] + v_val[i][s]; end if;
      end loop;
      if v_team[i] = 'A' then v_n_a := v_n_a + 1; else v_n_b := v_n_b + 1; end if;
    end loop;

    -- The climb.
    v_cur := private.balance_gap(v_sum_a, v_n_a, v_sum_b, v_n_b, v_bonus);
    loop
      v_pick_i := null;
      for i in 3 .. v_n loop
        continue when v_team[i] <> 'A';
        for j in 3 .. v_n loop
          continue when v_team[j] <> 'B';
          for s in 1 .. 3 loop
            v_sa[s] := v_sum_a[s] - v_val[i][s] + v_val[j][s];
            v_sb[s] := v_sum_b[s] - v_val[j][s] + v_val[i][s];
          end loop;
          v_try := private.balance_gap(v_sa, v_n_a, v_sb, v_n_b, v_bonus);
          if v_try < v_cur - 1e-9 then
            v_cur := v_try;
            v_pick_i := i;
            v_pick_j := j;
          end if;
        end loop;
      end loop;
      if v_n % 2 = 1 then
        for i in 3 .. v_n loop
          -- Only the bigger side can give a player away and stay within one.
          continue when (v_team[i] = 'A') <> (v_n_a > v_n_b);
          for s in 1 .. 3 loop
            if v_team[i] = 'A' then
              v_sa[s] := v_sum_a[s] - v_val[i][s];
              v_sb[s] := v_sum_b[s] + v_val[i][s];
            else
              v_sa[s] := v_sum_a[s] + v_val[i][s];
              v_sb[s] := v_sum_b[s] - v_val[i][s];
            end if;
          end loop;
          if v_team[i] = 'A' then
            v_try := private.balance_gap(v_sa, v_n_a - 1, v_sb, v_n_b + 1, v_bonus);
          else
            v_try := private.balance_gap(v_sa, v_n_a + 1, v_sb, v_n_b - 1, v_bonus);
          end if;
          if v_try < v_cur - 1e-9 then
            v_cur := v_try;
            v_pick_i := i;
            v_pick_j := 0;
          end if;
        end loop;
      end if;
      exit when v_pick_i is null;

      if v_pick_j = 0 then
        for s in 1 .. 3 loop
          if v_team[v_pick_i] = 'A' then
            v_sum_a[s] := v_sum_a[s] - v_val[v_pick_i][s];
            v_sum_b[s] := v_sum_b[s] + v_val[v_pick_i][s];
          else
            v_sum_a[s] := v_sum_a[s] + v_val[v_pick_i][s];
            v_sum_b[s] := v_sum_b[s] - v_val[v_pick_i][s];
          end if;
        end loop;
        if v_team[v_pick_i] = 'A' then
          v_team[v_pick_i] := 'B'; v_n_a := v_n_a - 1; v_n_b := v_n_b + 1;
        else
          v_team[v_pick_i] := 'A'; v_n_a := v_n_a + 1; v_n_b := v_n_b - 1;
        end if;
      else
        for s in 1 .. 3 loop
          v_sum_a[s] := v_sum_a[s] - v_val[v_pick_i][s] + v_val[v_pick_j][s];
          v_sum_b[s] := v_sum_b[s] - v_val[v_pick_j][s] + v_val[v_pick_i][s];
        end loop;
        v_team[v_pick_i] := 'B';
        v_team[v_pick_j] := 'A';
      end if;
    end loop;

    if v_best_gap is null or v_cur < v_best_gap - 1e-9 then
      v_best_gap := v_cur;
      v_best_team := v_team;
    end if;
  end loop;

  update public.match_participants mp
     set team = t.team
    from unnest(v_ids, v_best_team) as t(player_id, team)
   where mp.match_id = p_match_id and mp.player_id = t.player_id;
end;
$$;
revoke all on function private.balance_teams(uuid) from public, anon, authenticated;

-- A late joiner goes to the side that leaves the smaller gap; nobody else moves. On a tie, the
-- smaller side, then A.
create or replace function private.backfill_player(p_match_id uuid, p_player_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
declare
  v_bonus double precision := coalesce(private.config_numeric('small_team_bonus'), 0)::double precision;
  v_sum_a double precision[];
  v_sum_b double precision[];
  v_n_a integer;
  v_n_b integer;
  v_me double precision[];
  v_gap_a double precision;
  v_gap_b double precision;
begin
  select array[coalesce(sum(bat) filter (where team = 'A'), 0),
               coalesce(sum(bowl) filter (where team = 'A'), 0),
               coalesce(sum(field) filter (where team = 'A'), 0)],
         array[coalesce(sum(bat) filter (where team = 'B'), 0),
               coalesce(sum(bowl) filter (where team = 'B'), 0),
               coalesce(sum(field) filter (where team = 'B'), 0)],
         count(*) filter (where team = 'A'), count(*) filter (where team = 'B'),
         (array_agg(array[bat, bowl, field]) filter (where player_id = p_player_id))[1:1]
    into v_sum_a, v_sum_b, v_n_a, v_n_b, v_me
    from private.balance_values(p_match_id)
   where player_id = p_player_id or team is not null;
  if v_me is null then
    return;
  end if;

  v_gap_a := private.balance_gap(
    array[v_sum_a[1] + v_me[1][1], v_sum_a[2] + v_me[1][2], v_sum_a[3] + v_me[1][3]], v_n_a + 1,
    v_sum_b, v_n_b, v_bonus);
  v_gap_b := private.balance_gap(
    v_sum_a, v_n_a,
    array[v_sum_b[1] + v_me[1][1], v_sum_b[2] + v_me[1][2], v_sum_b[3] + v_me[1][3]], v_n_b + 1, v_bonus);

  update public.match_participants
     set team = case
                  when coalesce(v_gap_a, 0) < coalesce(v_gap_b, 0) - 1e-9 then 'A'
                  when coalesce(v_gap_b, 0) < coalesce(v_gap_a, 0) - 1e-9 then 'B'
                  when v_n_a <= v_n_b then 'A'
                  else 'B'
                end
   where match_id = p_match_id and player_id = p_player_id;
end;
$$;
