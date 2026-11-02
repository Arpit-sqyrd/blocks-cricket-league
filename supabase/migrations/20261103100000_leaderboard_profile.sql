-- Task 12: the leaderboard and the profile. Both read leaderboard_snapshots (written by
-- recompute_ratings()), so Task 18 can serve a pending player an older snapshot by changing
-- which snapshot is "current"; until then stale is always false. Nothing here returns a rater
-- or an individual rating: per-match scores appear only with 4 or more raters (Gotchas:
-- small-number inference), and the rest are aggregates.

-- The snapshot a caller sees and the one before it (for movement and deltas). NULLs when none.
create function private.current_snapshots(out current_at timestamptz, out previous_at timestamptz)
language sql
stable
set search_path = public, private
as $$
  with c as (select max(snapshot_at) as at from public.leaderboard_snapshots)
  select c.at, (select max(snapshot_at) from public.leaderboard_snapshots where snapshot_at < c.at)
    from c;
$$;
revoke all on function private.current_snapshots() from public, anon, authenticated;

-- Rankings for one tab: 'overall' (default), 'bat', 'bowl' or 'field'. Empty before the Season 0
-- reveal. Unrated players are left out of a tab. Movement (overall only) = places gained since
-- the previous snapshot; NULL when there is no earlier rank to compare with.
create function public.get_leaderboard(p_skill text default 'overall')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_snap record;
  v_rows jsonb;
begin
  perform private.current_player_id();
  if p_skill not in ('overall', 'bat', 'bowl', 'field') then
    raise exception using errcode = '22023', message = 'BAD_SKILL';
  end if;
  if private.season0_open() then
    return jsonb_build_object('stale', false, 'rows', '[]'::jsonb);
  end if;

  select * into v_snap from private.current_snapshots();

  with cur as (
    select l.player_id, p.display_name, l.rated_matches, l.provisional, l.overall_rank,
           case p_skill when 'overall' then l.overall when 'bat' then l.bat
                        when 'bowl' then l.bowl else l.field end as score
      from public.leaderboard_snapshots l
      join public.players p on p.id = l.player_id and p.active
     where l.snapshot_at = v_snap.current_at
  ), ranked as (
    select c.*,
           case when p_skill = 'overall' then c.overall_rank
                else (rank() over (order by c.score desc))::integer end as rank
      from cur c
     where c.score is not null
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rank', r.rank,
           'player_id', r.player_id,
           'display_name', r.display_name,
           'score', r.score,
           'rated_matches', r.rated_matches,
           'provisional', r.provisional,
           'movement', case when p_skill = 'overall' then prev.overall_rank - r.rank end)
         order by r.rank, r.display_name), '[]'::jsonb)
    into v_rows
    from ranked r
    left join public.leaderboard_snapshots prev
           on prev.snapshot_at = v_snap.previous_at and prev.player_id = r.player_id;

  return jsonb_build_object('stale', false, 'rows', v_rows);
end;
$$;
revoke all on function public.get_leaderboard(text) from public, anon;
grant execute on function public.get_leaderboard(text) to authenticated;

-- One player's page: current ratings with the change since the previous snapshot, rank, the
-- last 8 rated matches for the trend chart (oldest first) and every closed match they played
-- (newest first). A per-match score is shown only when that skill had 4 or more raters; raters
-- is the most any one skill had. Before the reveal there are no ratings, trend or scores.
-- NULL for an unknown or inactive player.
create function public.get_profile(p_player_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_snap record;
  v_revealed boolean;
  v_player record;
  v_cur record;
  v_prev record;
begin
  perform private.current_player_id();
  select id, display_name into v_player from public.players where id = p_player_id and active;
  if v_player.id is null then
    return null;
  end if;
  v_revealed := not private.season0_open();
  select * into v_snap from private.current_snapshots();
  select * into v_cur from public.leaderboard_snapshots
   where snapshot_at = v_snap.current_at and player_id = p_player_id;
  select * into v_prev from public.leaderboard_snapshots
   where snapshot_at = v_snap.previous_at and player_id = p_player_id;

  return jsonb_build_object(
    'stale', false,
    'player_id', v_player.id,
    'display_name', v_player.display_name,
    'revealed', v_revealed,
    'ratings', case when v_revealed and v_cur.player_id is not null then jsonb_build_object(
        'bat', v_cur.bat, 'bowl', v_cur.bowl, 'field', v_cur.field, 'overall', v_cur.overall,
        'rank', v_cur.overall_rank,
        'movement', v_prev.overall_rank - v_cur.overall_rank,
        'rated_matches', v_cur.rated_matches,
        'provisional', v_cur.provisional,
        'delta', jsonb_build_object(
          'bat', v_cur.bat - v_prev.bat, 'bowl', v_cur.bowl - v_prev.bowl,
          'field', v_cur.field - v_prev.field)) end,
    'trend', case when v_revealed then (
        select coalesce(jsonb_agg(t.entry order by t.played_at), '[]'::jsonb)
          from (
            select h.played_at, h.entry
              from private.profile_history(p_player_id) h
             where h.scored
             order by h.played_at desc
             limit 8
          ) t) else '[]'::jsonb end,
    'history', (
        select coalesce(jsonb_agg(
                 case when v_revealed then h.entry
                      else h.entry || jsonb_build_object('bat', null, 'bowl', null, 'field', null,
                                                         'raters', null) end
                 order by h.played_at desc), '[]'::jsonb)
          from private.profile_history(p_player_id) h));
end;
$$;
revoke all on function public.get_profile(uuid) from public, anon;
grant execute on function public.get_profile(uuid) to authenticated;

-- Closed matches the player finished on the roster, with the small-n rule applied. scored =
-- at least one skill has a score at all (a "rated match", even if every score is hidden).
create function private.profile_history(p_player_id uuid)
returns table (played_at timestamptz, scored boolean, entry jsonb)
language sql
stable
set search_path = public, private
as $$
  select coalesce(m.started_at, m.starts_at),
         exists (select 1 from public.match_skill_scores s
                  where s.match_id = m.id and s.player_id = p_player_id),
         jsonb_build_object(
           'match_id', m.id,
           'played_at', coalesce(m.started_at, m.starts_at),
           'team', mp.team,
           'raters', (select max(s.raters) from public.match_skill_scores s
                       where s.match_id = m.id and s.player_id = p_player_id),
           'bat', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'bat' and s.raters >= 4),
           'bowl', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'bowl' and s.raters >= 4),
           'field', (select s.score from public.match_skill_scores s where s.match_id = m.id
                     and s.player_id = p_player_id and s.skill = 'field' and s.raters >= 4))
    from public.matches m
    join public.match_participants mp
      on mp.match_id = m.id and mp.player_id = p_player_id and mp.left_at is null
   where m.status = 'closed';
$$;
revoke all on function private.profile_history(uuid) from public, anon, authenticated;
