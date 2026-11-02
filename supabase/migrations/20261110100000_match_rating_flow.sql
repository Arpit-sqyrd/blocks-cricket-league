-- Task 18: post-match rating and the rating gate. Per-game rating queues, submissions with skips
-- and "didn't see enough", the pending rule exposed to the app, the hard gate on join_match,
-- stale rankings for pending players, the once-a-day rating push, and the rating health query.

-- ---------------------------------------------------------------- stale snapshots
-- The snapshot a player is served and the one before it. A pending player sees the latest
-- snapshot taken before their unfinished match closed; stale is true only when a newer one exists
-- (docs/PLAN.md → leaderboard_snapshots). With no player given, the signed-in one (if any), so
-- every read that shows ratings applies the same rule.
drop function private.current_snapshots();
create function private.current_snapshots(
  p_player_id uuid default null,
  out current_at timestamptz, out previous_at timestamptz, out stale boolean
)
language plpgsql
stable
set search_path = public, private
as $$
declare
  v_player uuid := coalesce(p_player_id, public.my_player_id());
  v_cutoff timestamptz;
  v_latest timestamptz;
begin
  select max(snapshot_at) into v_latest from public.leaderboard_snapshots;
  if v_player is not null then
    -- The earliest close among the unfinished matches of the player's last match day.
    select min(m.closed_at) into v_cutoff
      from private.pending_rating(v_player) pr
      join public.matches m on private.match_day(m.starts_at) =
             (select private.match_day(x.starts_at) from public.matches x where x.id = pr.match_id)
      join public.match_participants mp on mp.match_id = m.id and mp.player_id = v_player and mp.left_at is null
     where m.status = 'closed'
       and exists (select 1 from public.match_participants o
                    where o.match_id = m.id and o.left_at is null and o.player_id <> v_player
                      and not exists (select 1 from public.rating_progress rp
                                       where rp.match_id = m.id and rp.rater_id = v_player
                                         and rp.ratee_id = o.player_id));
  end if;
  if v_cutoff is not null and v_latest >= v_cutoff then
    select max(snapshot_at) into current_at from public.leaderboard_snapshots where snapshot_at < v_cutoff;
    stale := true;
  else
    current_at := v_latest;
    stale := false;
  end if;
  select max(snapshot_at) into previous_at from public.leaderboard_snapshots where snapshot_at < current_at;
end;
$$;
revoke all on function private.current_snapshots(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- the rating queue

-- The caller's pending rating, optionally for a given match (games on its own day don't count).
-- day_games and game_number place match_id within its match day ("Game 2 of 3"); gate is
-- app_config.rating_gate so the app knows whether "Join now, rate later" is offered.
create function public.get_pending_rating(p_for_match uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_pending record;
  v_day date;
begin
  select * into v_pending from private.pending_rating(v_me, p_for_match);
  if v_pending.match_id is null then
    return null;
  end if;
  select private.match_day(starts_at) into v_day from public.matches where id = v_pending.match_id;
  return jsonb_build_object(
    'match_id', v_pending.match_id,
    'remaining', v_pending.remaining,
    'games', v_pending.games,
    'gate', coalesce((select value from public.app_config where key = 'rating_gate'), 'soft'),
    'day_games', (select count(*) from public.matches m
                    join public.match_participants mp
                      on mp.match_id = m.id and mp.player_id = v_me and mp.left_at is null
                   where m.status in ('over', 'closed') and private.match_day(m.starts_at) = v_day),
    'game_number', (select count(*) from public.matches m
                      join public.match_participants mp
                        on mp.match_id = m.id and mp.player_id = v_me and mp.left_at is null
                     where m.status in ('over', 'closed') and private.match_day(m.starts_at) = v_day
                       and (m.starts_at, m.id) <= (select starts_at, id from public.matches
                                                    where id = v_pending.match_id)));
end;
$$;
revoke all on function public.get_pending_rating(uuid) from public, anon;
grant execute on function public.get_pending_rating(uuid) to authenticated;

-- Everyone else on the match's locked roster, with whether the caller has answered them.
create function public.get_rating_queue(p_match_id uuid)
returns table (player_id uuid, display_name text, team char(1), done boolean)
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
begin
  perform private.require_participant(p_match_id, v_me);
  return query
    select mp.player_id, p.display_name, mp.team,
           exists (select 1 from public.rating_progress rp
                    where rp.match_id = p_match_id and rp.rater_id = v_me and rp.ratee_id = mp.player_id)
      from public.match_participants mp
      join public.players p on p.id = mp.player_id
     where mp.match_id = p_match_id and mp.left_at is null and mp.player_id <> v_me
     order by mp.team, lower(p.display_name);
end;
$$;
revoke all on function public.get_rating_queue(uuid) from public, anon;
grant execute on function public.get_rating_queue(uuid) to authenticated;

-- "8 of 11 have rated": players on the roster who have answered every teammate. Counts only.
create function public.get_rating_completion(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return (
    with roster as (
      select player_id from public.match_participants where match_id = p_match_id and left_at is null
    )
    select jsonb_build_object(
             'total', (select count(*) from roster),
             'rated', (select count(*) from roster r
                        where (select count(*) from public.rating_progress rp
                                where rp.match_id = p_match_id and rp.rater_id = r.player_id
                                  and rp.ratee_id in (select player_id from roster))
                              >= (select count(*) from roster) - 1)));
end;
$$;
revoke all on function public.get_rating_completion(uuid) from public, anon;
grant execute on function public.get_rating_completion(uuid) to authenticated;

-- One teammate's scores: {"bat": 7, "bowl": null, "field": 8} (null = didn't bat / bowl), or
-- {"unseen": true} for "didn't see enough" (no scores at all). Resubmitting replaces the answer.
-- Open from over until the caller's next match on a later match day goes live.
create function public.submit_match_ratings(p_match_id uuid, p_ratee_id uuid, p_ratings jsonb)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_unseen boolean := coalesce((p_ratings ->> 'unseen')::boolean, false);
  v_skill public.skill;
  v_score smallint;
begin
  select * into v_match from public.matches where id = p_match_id;
  if v_match.id is null or v_match.status not in ('over', 'closed') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if p_ratee_id = v_me then
    raise exception using errcode = 'P0001', message = 'SELF_RATING';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_participant(p_match_id, p_ratee_id);
  if exists (select 1 from public.matches m
               join public.match_participants mp on mp.match_id = m.id and mp.player_id = v_me and mp.left_at is null
              where m.status in ('live', 'over', 'closed')
                and private.match_day(m.starts_at) > private.match_day(v_match.starts_at)) then
    raise exception using errcode = 'P0001', message = 'RATING_WINDOW_CLOSED';
  end if;
  if not v_unseen and (p_ratings ->> 'field') is null then
    raise exception using errcode = 'P0001', message = 'FIELDING_REQUIRED';
  end if;

  delete from public.match_ratings
   where match_id = p_match_id and rater_id = v_me and ratee_id = p_ratee_id;
  if not v_unseen then
    foreach v_skill in array enum_range(null::public.skill) loop
      v_score := (p_ratings ->> v_skill::text)::smallint;
      if v_score is not null then
        insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)
        values (p_match_id, v_me, p_ratee_id, v_skill, v_score);
      end if;
    end loop;
  end if;

  insert into public.rating_progress (match_id, rater_id, ratee_id, unseen, answered_at)
  values (p_match_id, v_me, p_ratee_id, v_unseen, now())
  on conflict (match_id, rater_id, ratee_id) do update set unseen = excluded.unseen, answered_at = now();
end;
$$;
revoke all on function public.submit_match_ratings(uuid, uuid, jsonb) from public, anon;
grant execute on function public.submit_match_ratings(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- rating health (five-match review)
-- Per closed match: the share of players who answered everyone within 48 hours of over, and the
-- share of answers that were "didn't see enough". supabase/queries/rating_health.sql runs it.
create function private.rating_health()
returns table (match_id uuid, starts_at timestamptz, players integer, finished_48h numeric, unseen_share numeric)
language sql
stable
set search_path = public, private
as $$
  with roster as (
    select m.id as match_id, m.starts_at, m.over_at, mp.player_id,
           count(*) over (partition by m.id) as n
      from public.matches m
      join public.match_participants mp on mp.match_id = m.id and mp.left_at is null
     where m.status = 'closed'
  ), per_player as (
    select r.match_id, r.starts_at, r.n,
           (select count(*) from public.rating_progress rp
             where rp.match_id = r.match_id and rp.rater_id = r.player_id
               and rp.answered_at <= r.over_at + interval '48 hours') >= r.n - 1 as on_time
      from roster r
  )
  select p.match_id, p.starts_at, p.n::integer,
         round(avg(case when p.on_time then 1.0 else 0.0 end), 2),
         (select round(avg(case when rp.unseen then 1.0 else 0.0 end), 2)
            from public.rating_progress rp where rp.match_id = p.match_id)
    from per_player p
   group by p.match_id, p.starts_at, p.n
   order by p.starts_at;
$$;
revoke all on function private.rating_health() from public, anon, authenticated;

-- ---------------------------------------------------------------- the daily rating push
-- One "Rate today's games" per player per match day, once 10 minutes have passed since their
-- latest over that day and they are in no match that day still before over, and only while
-- they have teammates left to rate.
create function private.queue_rating_pushes()
returns integer
language plpgsql
set search_path = public, private
as $$
declare
  v_sent integer;
begin
  with played as (
    select mp.player_id, private.match_day(m.starts_at) as day, max(m.over_at) as last_over,
           count(*) as games
      from public.matches m
      join public.match_participants mp on mp.match_id = m.id and mp.left_at is null
     where m.status in ('over', 'closed') and m.over_at > now() - interval '2 days'
     group by mp.player_id, private.match_day(m.starts_at)
  )
  insert into public.notification_outbox (player_id, kind, payload)
  select p.player_id, 'rate_now',
         jsonb_build_object('day', p.day, 'games', p.games, 'match_id', pr.match_id)
    from played p
    cross join lateral private.pending_rating(p.player_id) pr
   where p.last_over <= now() - interval '10 minutes'
     and private.match_day((select starts_at from public.matches where id = pr.match_id)) = p.day
     and not exists (select 1 from public.matches m
                       join public.match_participants mp on mp.match_id = m.id and mp.player_id = p.player_id
                                                         and mp.left_at is null
                      where m.status in ('proposed', 'matchup_vote', 'teams_set', 'live')
                        and private.match_day(m.starts_at) = p.day)
     and not exists (select 1 from public.notification_outbox o
                      where o.player_id = p.player_id and o.kind = 'rate_now'
                        and o.payload ->> 'day' = p.day::text);
  get diagnostics v_sent = row_count;
  return v_sent;
end;
$$;
revoke all on function private.queue_rating_pushes() from public, anon, authenticated;

-- ---------------------------------------------------------------- earlier functions, updated
-- As in 20261105100000_match_requests.sql, plus the hard rating gate (rating_gate = 'hard').
create or replace function public.join_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_was_active boolean;
  v_count integer;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'matchup_vote', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  select left_at is null into v_was_active
    from public.match_participants where match_id = p_match_id and player_id = v_me;
  if coalesce(v_was_active, false) then
    return;
  end if;
  if (select value from public.app_config where key = 'rating_gate') = 'hard'
     and private.is_pending(v_me, p_match_id) then
    raise exception using errcode = 'P0001', message = 'RATING_PENDING';
  end if;

  insert into public.match_participants (match_id, player_id, joined_at)
  values (p_match_id, v_me, now())
  on conflict (match_id, player_id)
  do update set left_at = null, team = null, joined_at = now();

  if v_match.status = 'proposed' then
    select count(*) into v_count
      from public.match_participants where match_id = p_match_id and left_at is null;
    if v_count >= private.config_numeric('min_players') then
      update public.matches
         set status = 'matchup_vote', vote_closes_at = starts_at - interval '1 hour'
       where id = p_match_id;
      perform private.suggest_matchups(p_match_id);
    end if;
  elsif v_match.status = 'teams_set' then
    perform private.backfill_player(p_match_id, v_me);
  end if;
end;
$$;

-- As in 20261103100000_leaderboard_profile.sql, with the pending player's stale snapshot.
create or replace function public.get_leaderboard(p_skill text default 'overall')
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

  select * into v_snap from private.current_snapshots(private.current_player_id());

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

  return jsonb_build_object('stale', v_snap.stale, 'rows', v_rows);
end;
$$;

create or replace function public.get_profile(p_player_id uuid)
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
  select * into v_snap from private.current_snapshots(private.current_player_id());
  select * into v_cur from public.leaderboard_snapshots
   where snapshot_at = v_snap.current_at and player_id = p_player_id;
  select * into v_prev from public.leaderboard_snapshots
   where snapshot_at = v_snap.previous_at and player_id = p_player_id;

  return jsonb_build_object(
    'stale', coalesce(v_snap.stale, false),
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

-- As in 20261109100000_lifecycle_tick.sql, plus the daily rating push.
create or replace function public.tick()
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_id uuid;
  v_closed integer;
begin
  perform private.reveal_season0();

  -- Requests that never reached the quorum by their start time.
  update public.matches set status = 'cancelled'
   where status = 'proposed' and starts_at <= now();

  perform private.close_due_matchup_votes();

  -- One captain pressed start 15 minutes ago and the other never did.
  for v_id in
    select id from public.matches
     where status = 'teams_set'
       and least(coalesce(a_start_at, 'infinity'), coalesce(b_start_at, 'infinity')) <= now() - interval '15 minutes'
       and private.active_count(id) >= private.config_numeric('min_players')
  loop
    perform private.go_live(v_id);
  end loop;

  update public.matches set status = 'over', over_at = now()
   where status = 'live' and started_at <= now() - interval '3 hours';

  update public.matches set status = 'closed', closed_at = now()
   where status = 'over' and over_at <= now() - interval '48 hours';
  get diagnostics v_closed = row_count;
  if v_closed > 0 then
    perform public.recompute_ratings();
  end if;

  perform private.queue_rating_pushes();
end;
$$;
