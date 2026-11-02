-- Task 15: captain matchups. Suggestions on quorum, nominations, voting, closing (60% of eligible
-- voters or vote_closes_at) and a captain dropping out after teams are set.

-- The suggestion score is kept so the no-vote close and the captain-dropout rule can rank options.
alter table public.matchup_options add column pair_score numeric;

-- ---------------------------------------------------------------- pending ratings
-- The caller's pending rating for a given match (docs/PLAN.md → "Match days"): the earliest match
-- of their last match day that reached over with them on the locked roster and still has
-- teammates they haven't answered. Matches on p_for_match's own day are ignored, so an unrated
-- game 1 never blocks game 2. No row when nothing is pending. get_pending_rating (Task 18) and
-- every pending check use this.
create function private.pending_rating(p_player_id uuid, p_for_match uuid default null)
returns table (match_id uuid, remaining integer, games integer)
language sql
stable
set search_path = public, private
as $$
  with mine as (
    select m.id, m.starts_at, private.match_day(m.starts_at) as day,
           (select count(*) from public.match_participants o
             where o.match_id = m.id and o.left_at is null and o.player_id <> p_player_id
               and not exists (select 1 from public.rating_progress rp
                                where rp.match_id = m.id and rp.rater_id = p_player_id
                                  and rp.ratee_id = o.player_id))::integer as unanswered
      from public.matches m
      join public.match_participants mp
        on mp.match_id = m.id and mp.player_id = p_player_id and mp.left_at is null
     where m.status in ('over', 'closed')
       and (p_for_match is null
            or private.match_day(m.starts_at) <> (select private.match_day(f.starts_at)
                                                    from public.matches f where f.id = p_for_match))
  ), last_day as (
    select * from mine where day = (select max(day) from mine)
  )
  select (select l.id from last_day l where l.unanswered > 0 order by l.starts_at, l.id limit 1),
         (select sum(l.unanswered) from last_day l)::integer,
         (select count(*) from last_day l where l.unanswered > 0)::integer
   where exists (select 1 from last_day l where l.unanswered > 0);
$$;
revoke all on function private.pending_rating(uuid, uuid) from public, anon, authenticated;

create function private.is_pending(p_player_id uuid, p_for_match uuid)
returns boolean
language sql
stable
set search_path = public, private
as $$
  select exists (select 1 from private.pending_rating(p_player_id, p_for_match));
$$;
revoke all on function private.is_pending(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- suggestions

-- How often a player captained in their own last 3 matches with captains set (this one excluded).
create function private.recent_captaincies(p_player_id uuid, p_except uuid)
returns integer
language sql
stable
set search_path = public, private
as $$
  select count(*) filter (where p_player_id in (r.captain_a, r.captain_b))::integer
    from (select m.captain_a, m.captain_b
            from public.matches m
            join public.match_participants mp on mp.match_id = m.id and mp.player_id = p_player_id
           where m.id <> p_except and m.captain_a is not null
             and m.status in ('teams_set', 'live', 'over', 'closed')
           order by m.starts_at desc
           limit 3) r;
$$;
revoke all on function private.recent_captaincies(uuid, uuid) from public, anon, authenticated;

-- How often this pair captained against each other in the league's last 5 matches with captains.
create function private.recent_pairings(p_a uuid, p_b uuid, p_except uuid)
returns integer
language sql
stable
set search_path = public, private
as $$
  select count(*) filter (where least(r.captain_a, r.captain_b) = least(p_a, p_b)
                            and greatest(r.captain_a, r.captain_b) = greatest(p_a, p_b))::integer
    from (select m.captain_a, m.captain_b from public.matches m
           where m.id <> p_except and m.captain_a is not null
             and m.status in ('teams_set', 'live', 'over', 'closed')
           order by m.starts_at desc
           limit 5) r;
$$;
revoke all on function private.recent_pairings(uuid, uuid, uuid) from public, anon, authenticated;

-- |overall_i − overall_j| + 0.3 × recent captaincies (each) + 0.5 × recent pairings. Overall uses
-- the balancer's values, so unrated players count as the league mean.
create function private.pair_score(p_match_id uuid, p_a uuid, p_b uuid)
returns numeric
language sql
stable
set search_path = public, private
as $$
  select (abs((a.bat + a.bowl + a.field) / 3 - (b.bat + b.bowl + b.field) / 3)
          + 0.3 * (private.recent_captaincies(p_a, p_match_id) + private.recent_captaincies(p_b, p_match_id))
          + 0.5 * private.recent_pairings(p_a, p_b, p_match_id))::numeric
    from private.balance_values(p_match_id) a, private.balance_values(p_match_id) b
   where a.player_id = p_a and b.player_id = p_b;
$$;
revoke all on function private.pair_score(uuid, uuid, uuid) from public, anon, authenticated;

-- The 3 lowest-scoring pairs of eligible participants (no pending rating for this match), no
-- player in two pairs. A no-op when options already exist, so a retried quorum can't add more.
create or replace function private.suggest_matchups(p_match_id uuid)
returns void
language plpgsql
set search_path = public, private
as $$
declare
  v_pair record;
  v_used uuid[] := '{}';
  v_made integer := 0;
begin
  if exists (select 1 from public.matchup_options where match_id = p_match_id) then
    return;
  end if;
  for v_pair in
    with eligible as (
      select mp.player_id from public.match_participants mp
       where mp.match_id = p_match_id and mp.left_at is null
         and not private.is_pending(mp.player_id, p_match_id)
    )
    select a.player_id as p1, b.player_id as p2, private.pair_score(p_match_id, a.player_id, b.player_id) as score
      from eligible a join eligible b on a.player_id < b.player_id
     order by 3, hashtext(p_match_id::text || a.player_id::text || b.player_id::text)
  loop
    continue when v_pair.p1 = any (v_used) or v_pair.p2 = any (v_used);
    insert into public.matchup_options (match_id, player_1, player_2, source, pair_score)
    values (p_match_id, v_pair.p1, v_pair.p2, 'suggested', v_pair.score);
    v_used := v_used || v_pair.p1 || v_pair.p2;
    v_made := v_made + 1;
    exit when v_made = 3;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- closing

-- Close the vote if 60% of eligible voters have voted, or unconditionally with p_force (the time
-- rule). Winner: most votes → lowest combined captain_count → reproducible hash; with no votes,
-- the lowest-scoring suggested option. Only options whose two players are still in count. Sets
-- captains (player_1 → A), adds a captaincy to each, splits teams, moves to teams_set.
create function private.close_matchup_vote(p_match_id uuid, p_force boolean default false)
returns boolean
language plpgsql
set search_path = public, private
as $$
declare
  v_status public.match_status;
  v_eligible integer;
  v_votes integer;
  v_win record;
begin
  select status into v_status from public.matches where id = p_match_id for update;
  if v_status is distinct from 'matchup_vote' then
    return false;
  end if;

  select count(*) into v_eligible
    from public.match_participants mp
   where mp.match_id = p_match_id and mp.left_at is null
     and not private.is_pending(mp.player_id, p_match_id);
  select count(*) into v_votes
    from public.matchup_votes v
    join public.match_participants mp
      on mp.match_id = v.match_id and mp.player_id = v.voter_id and mp.left_at is null
   where v.match_id = p_match_id and not private.is_pending(v.voter_id, p_match_id);
  if not p_force and (v_eligible = 0 or v_votes < 0.6 * v_eligible) then
    return false;
  end if;

  select o.* into v_win
    from public.matchup_options o
    join public.players a on a.id = o.player_1
    join public.players b on b.id = o.player_2
   where o.match_id = p_match_id
     and exists (select 1 from public.match_participants mp
                  where mp.match_id = p_match_id and mp.player_id = o.player_1 and mp.left_at is null)
     and exists (select 1 from public.match_participants mp
                  where mp.match_id = p_match_id and mp.player_id = o.player_2 and mp.left_at is null)
   order by (select count(*) from public.matchup_votes v where v.option_id = o.id) desc,
            case when v_votes > 0 then a.captain_count + b.captain_count end,
            case when v_votes > 0 then hashtext(p_match_id::text || o.id::text) end,
            -- No votes: the top suggestion.
            case when o.source = 'suggested' then 0 else 1 end,
            o.pair_score nulls last,
            hashtext(p_match_id::text || o.id::text)
   limit 1;
  if v_win.id is null then
    return false; -- nobody left to captain; stays open until someone nominates
  end if;

  update public.matches set captain_a = v_win.player_1, captain_b = v_win.player_2,
                            status = 'teams_set'
   where id = p_match_id;
  update public.players set captain_count = captain_count + 1
   where id in (v_win.player_1, v_win.player_2);
  perform private.balance_teams(p_match_id);
  return true;
end;
$$;
revoke all on function private.close_matchup_vote(uuid, boolean) from public, anon, authenticated;

-- The time rule, for tick() (Task 17): close every vote whose vote_closes_at has passed.
create function private.close_due_matchup_votes()
returns integer
language plpgsql
set search_path = public, private
as $$
declare
  v_id uuid;
  v_closed integer := 0;
begin
  for v_id in select id from public.matches
               where status = 'matchup_vote' and vote_closes_at <= now() order by vote_closes_at
  loop
    if private.close_matchup_vote(v_id, true) then
      v_closed := v_closed + 1;
    end if;
  end loop;
  return v_closed;
end;
$$;
revoke all on function private.close_due_matchup_votes() from public, anon, authenticated;

-- ---------------------------------------------------------------- RPCs

create function private.require_participant(p_match_id uuid, p_player_id uuid)
returns void
language plpgsql
stable
set search_path = public, private
as $$
begin
  if not exists (select 1 from public.match_participants
                  where match_id = p_match_id and player_id = p_player_id and left_at is null) then
    raise exception using errcode = 'P0001', message = 'NOT_A_PARTICIPANT';
  end if;
end;
$$;
revoke all on function private.require_participant(uuid, uuid) from public, anon, authenticated;

create function public.nominate_matchup(p_match_id uuid, p_player_1 uuid, p_player_2 uuid)
returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_status public.match_status;
  v_id uuid;
begin
  select status into v_status from public.matches where id = p_match_id for update;
  if v_status is distinct from 'matchup_vote' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  perform private.require_participant(p_match_id, p_player_1);
  perform private.require_participant(p_match_id, p_player_2);
  if p_player_1 = p_player_2 then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if private.is_pending(p_player_1, p_match_id) or private.is_pending(p_player_2, p_match_id) then
    raise exception using errcode = 'P0001', message = 'RATING_PENDING';
  end if;
  if (select count(*) from public.matchup_options where match_id = p_match_id) >= 6 then
    raise exception using errcode = 'P0001', message = 'MATCHUP_FULL';
  end if;
  if exists (select 1 from public.matchup_options
              where match_id = p_match_id
                and least(player_1, player_2) = least(p_player_1, p_player_2)
                and greatest(player_1, player_2) = greatest(p_player_1, p_player_2)) then
    raise exception using errcode = 'P0001', message = 'MATCHUP_EXISTS';
  end if;

  insert into public.matchup_options (match_id, player_1, player_2, source, nominated_by, pair_score)
  values (p_match_id, p_player_1, p_player_2, 'nominated', v_me,
          private.pair_score(p_match_id, p_player_1, p_player_2))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.nominate_matchup(uuid, uuid, uuid) from public, anon;
grant execute on function public.nominate_matchup(uuid, uuid, uuid) to authenticated;

-- Vote (or change your vote). Then close the vote if 60% of eligible voters are in.
create function public.vote_matchup(p_match_id uuid, p_option_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_status public.match_status;
  v_option public.matchup_options%rowtype;
begin
  select status into v_status from public.matches where id = p_match_id;
  if v_status is distinct from 'matchup_vote' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  if private.is_pending(v_me, p_match_id) then
    raise exception using errcode = 'P0001', message = 'RATING_PENDING';
  end if;
  select * into v_option from public.matchup_options where id = p_option_id and match_id = p_match_id;
  if v_option.id is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if v_me in (v_option.player_1, v_option.player_2) then
    raise exception using errcode = 'P0001', message = 'OWN_PAIR';
  end if;

  insert into public.matchup_votes (match_id, voter_id, option_id, updated_at)
  values (p_match_id, v_me, p_option_id, now())
  on conflict (match_id, voter_id) do update set option_id = excluded.option_id, updated_at = now();

  perform private.close_matchup_vote(p_match_id);
end;
$$;
revoke all on function public.vote_matchup(uuid, uuid) from public, anon;
grant execute on function public.vote_matchup(uuid, uuid) to authenticated;

-- What the Captains screen needs. Per-option counts only once the caller has voted (or the vote
-- is over); never who voted for what. Ratings are the overall from the latest snapshot.
create function public.get_matchup_state(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_my_vote uuid;
  v_show boolean;
begin
  select * into v_match from public.matches where id = p_match_id;
  if v_match.id is null then
    return null;
  end if;
  select option_id into v_my_vote from public.matchup_votes where match_id = p_match_id and voter_id = v_me;
  v_show := v_my_vote is not null or v_match.status <> 'matchup_vote';

  return jsonb_build_object(
    'status', v_match.status,
    'vote_closes_at', v_match.vote_closes_at,
    'captain_a', v_match.captain_a,
    'captain_b', v_match.captain_b,
    'my_vote', v_my_vote,
    'pending', private.is_pending(v_me, p_match_id),
    'participants', (select count(*) from public.match_participants
                      where match_id = p_match_id and left_at is null),
    'voted', (select count(*) from public.matchup_votes where match_id = p_match_id),
    'options', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', o.id,
               'player_1', o.player_1,
               'player_2', o.player_2,
               'source', o.source,
               'overall_1', (select l.overall from public.leaderboard_snapshots l
                              where l.player_id = o.player_1 and l.snapshot_at = s.current_at),
               'overall_2', (select l.overall from public.leaderboard_snapshots l
                              where l.player_id = o.player_2 and l.snapshot_at = s.current_at),
               'last_faced_at', (select max(m.starts_at) from public.matches m
                                  where m.id <> p_match_id and m.captain_a is not null
                                    and least(m.captain_a, m.captain_b) = least(o.player_1, o.player_2)
                                    and greatest(m.captain_a, m.captain_b) = greatest(o.player_1, o.player_2)),
               'recent_captaincies', private.recent_captaincies(o.player_1, p_match_id)
                                     + private.recent_captaincies(o.player_2, p_match_id),
               'votes', case when v_show then (select count(*) from public.matchup_votes v
                                                where v.option_id = o.id) end)
             order by o.source desc, o.pair_score nulls last, o.created_at, o.id), '[]'::jsonb)
        from public.matchup_options o, private.current_snapshots() s
       where o.match_id = p_match_id));
end;
$$;
revoke all on function public.get_matchup_state(uuid) from public, anon;
grant execute on function public.get_matchup_state(uuid) to authenticated;

-- ---------------------------------------------------------------- a captain drops out
-- As in 20261105100000_match_requests.sql, plus: if a captain leaves at teams_set, the best
-- remaining option without them wins (most votes, then pair score), teams are re-split, pending
-- trades are void and the new captains are told. With no option left, the vote reopens.
create or replace function public.leave_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
  v_win record;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status not in ('proposed', 'matchup_vote', 'teams_set') then
    raise exception using errcode = 'P0001', message = 'MATCH_NOT_JOINABLE';
  end if;

  insert into public.match_participants (match_id, player_id, joined_at, left_at)
  values (p_match_id, v_me, now(), now())
  on conflict (match_id, player_id)
  do update set left_at = coalesce(public.match_participants.left_at, now()), team = null;

  if v_match.status = 'teams_set' and v_me in (v_match.captain_a, v_match.captain_b) then
    update public.trades set status = 'void', resolved_at = now()
     where match_id = p_match_id and status = 'pending';

    select o.* into v_win
      from public.matchup_options o
     where o.match_id = p_match_id
       and v_me not in (o.player_1, o.player_2)
       and exists (select 1 from public.match_participants mp
                    where mp.match_id = p_match_id and mp.player_id = o.player_1 and mp.left_at is null)
       and exists (select 1 from public.match_participants mp
                    where mp.match_id = p_match_id and mp.player_id = o.player_2 and mp.left_at is null)
     order by (select count(*) from public.matchup_votes v where v.option_id = o.id) desc,
              o.pair_score nulls last, hashtext(p_match_id::text || o.id::text)
     limit 1;

    if v_win.id is null then
      update public.match_participants set team = null where match_id = p_match_id;
      update public.matches set captain_a = null, captain_b = null, status = 'matchup_vote'
       where id = p_match_id;
      delete from public.matchup_options where match_id = p_match_id;
      perform private.suggest_matchups(p_match_id);
    else
      update public.matches set captain_a = v_win.player_1, captain_b = v_win.player_2
       where id = p_match_id;
      update public.players set captain_count = captain_count + 1
       where id in (v_win.player_1, v_win.player_2)
         and id not in (v_match.captain_a, v_match.captain_b);
      perform private.balance_teams(p_match_id);
      insert into public.notification_outbox (player_id, kind, payload)
      select pid, 'captain', jsonb_build_object('match_id', p_match_id)
        from unnest(array[v_win.player_1, v_win.player_2]) pid
       where pid not in (v_match.captain_a, v_match.captain_b);
    end if;
  end if;
end;
$$;
