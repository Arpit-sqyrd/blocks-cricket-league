-- Live score (Phase 6d, Task 37; docs/superpowers/specs/2026-11-10-live-score-design.md).
-- Ball by ball, normal cricket rules without LBW, byes or leg byes. A scoreboard and record only:
-- nothing here reads or writes ratings. One scorer at a time; anyone in the match can take over.

insert into public.app_config (key, value) values ('extra_penalty', '1'), ('free_hit', 'true')
on conflict (key) do nothing;

create table public.innings (
  id             uuid primary key default gen_random_uuid(),
  match_id       uuid not null references public.matches(id) on delete cascade,
  number         smallint not null check (number in (1, 2)),
  batting_team   char(1) not null check (batting_team in ('A', 'B')),
  overs          smallint not null check (overs between 1 and 20),
  striker_id     uuid references public.players(id),
  non_striker_id uuid references public.players(id),
  bowler_id      uuid references public.players(id),
  free_hit       boolean not null default false,
  scorer_id      uuid not null references public.players(id),
  ended_at       timestamptz,
  created_at     timestamptz not null default now(),
  unique (match_id, number)
);
alter table public.innings enable row level security;
-- No policies: read through get_score, written by the RPCs below.

create table public.balls (
  id             uuid primary key default gen_random_uuid(),
  innings_id     uuid not null references public.innings(id) on delete cascade,
  seq            int not null,
  -- The state before the ball, so undo can put it back exactly.
  batter_id      uuid not null references public.players(id),
  non_striker_id uuid not null references public.players(id),
  bowler_id      uuid not null references public.players(id),
  free_hit       boolean not null,
  -- What happened.
  runs           smallint not null default 0 check (runs between 0 and 6 and runs <> 5),
  extra          text check (extra in ('wide', 'no_ball')),
  extra_runs     smallint not null default 0 check (extra_runs between 0 and 10),
  legal          boolean not null,
  wicket         text check (wicket in ('bowled', 'caught', 'run_out', 'stumped')),
  out_id         uuid references public.players(id),
  fielder_id     uuid references public.players(id),
  next_batter_id uuid references public.players(id),
  created_by     uuid not null references public.players(id),
  created_at     timestamptz not null default now(),
  unique (innings_id, seq),
  check ((wicket is null) = (out_id is null)),
  check (legal = (extra is null))
);
alter table public.balls enable row level security;

-- ---------------------------------------------------------------- helpers

-- Players on one side of a match (still in).
create function private.side_players(p_match_id uuid, p_team char(1))
returns setof uuid
language sql
stable
set search_path = public, private
as $$
  select player_id from public.match_participants
   where match_id = p_match_id and team = p_team and left_at is null
$$;
revoke all on function private.side_players(uuid, char) from public, anon, authenticated;

create function private.bad_ball()
returns void
language plpgsql
as $$
begin
  raise exception using errcode = 'P0001', message = 'BAD_BALL';
end;
$$;
revoke all on function private.bad_ball() from public, anon, authenticated;

-- Each ball with its over and ball number: over counts from 0; the ball number is the legal
-- ball it was (1–6), or the one before for a wide or no ball.
create function private.ball_rows(p_innings_id uuid)
returns table (seq int, over_no int, ball_no int, legal_before int, b public.balls)
language sql
stable
set search_path = public, private
as $$
  select x.seq, x.lb / 6, case when x.legal then x.lb % 6 + 1 else x.lb % 6 end, x.lb, x.bb
    from (select bl.seq, bl.legal, bl as bb,
                 (count(*) filter (where bl.legal)
                    over (order by bl.seq rows between unbounded preceding and 1 preceding))::int as lb
            from public.balls bl where bl.innings_id = p_innings_id) x
$$;
revoke all on function private.ball_rows(uuid) from public, anon, authenticated;

create function private.ball_json(p_over int, p_ball int, b public.balls)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'seq', b.seq, 'over', p_over, 'ball', p_ball, 'batter_id', b.batter_id,
    'bowler_id', b.bowler_id, 'runs', b.runs, 'extra', b.extra, 'extra_runs', b.extra_runs,
    'legal', b.legal, 'wicket', b.wicket, 'out_id', b.out_id, 'fielder_id', b.fielder_id)
$$;
revoke all on function private.ball_json(int, int, public.balls) from public, anon, authenticated;

-- The bowler of the last completed over (null before the first over ends).
create function private.last_over_bowler(p_innings_id uuid)
returns uuid
language sql
stable
set search_path = public, private
as $$
  select (r.b).bowler_id from private.ball_rows(p_innings_id) r
   where (r.b).legal and (r.legal_before + 1) % 6 = 0
   order by r.seq desc limit 1
$$;
revoke all on function private.last_over_bowler(uuid) from public, anon, authenticated;

create function private.innings_totals(p_innings_id uuid, out runs int, out wickets int, out legal_balls int)
language sql
stable
set search_path = public, private
as $$
  select coalesce(sum(b.runs + b.extra_runs), 0)::int, count(b.wicket)::int,
         (count(*) filter (where b.legal))::int
    from public.balls b where b.innings_id = p_innings_id
$$;
revoke all on function private.innings_totals(uuid) from public, anon, authenticated;

create function private.innings_json(i public.innings)
returns jsonb
language plpgsql
stable
set search_path = public, private
as $$
declare
  t record;
  v_openers uuid[];
  v_order uuid[];
  v_batters jsonb;
  v_bowlers jsonb;
  v_current int;
  v_this_over jsonb;
  v_recent jsonb;
begin
  select * into t from private.innings_totals(i.id);

  -- Batting order: the openers, then each new batter as they came in.
  select array[b.batter_id, b.non_striker_id] into v_openers
    from public.balls b where b.innings_id = i.id order by b.seq limit 1;
  v_openers := coalesce(v_openers, array[i.striker_id, i.non_striker_id]);
  v_order := v_openers || coalesce(
    (select array_agg(b.next_batter_id order by b.seq) from public.balls b
      where b.innings_id = i.id and b.next_batter_id is not null), '{}');

  select coalesce(jsonb_agg(jsonb_build_object(
           'player_id', o.pid,
           'runs', coalesce((select sum(b.runs) from public.balls b
                              where b.innings_id = i.id and b.batter_id = o.pid), 0),
           'balls', (select count(*) from public.balls b
                      where b.innings_id = i.id and b.batter_id = o.pid
                        and b.extra is distinct from 'wide'),
           'fours', (select count(*) from public.balls b
                      where b.innings_id = i.id and b.batter_id = o.pid and b.runs = 4),
           'sixes', (select count(*) from public.balls b
                      where b.innings_id = i.id and b.batter_id = o.pid and b.runs = 6),
           'out', w.wicket is not null,
           'how_out', w.wicket,
           'fielder_id', w.fielder_id,
           'bowler_id', case when w.wicket is not null then w.bowler_id end)
         order by o.n), '[]')
    into v_batters
    from unnest(v_order) with ordinality o(pid, n)
    left join lateral (select b.wicket, b.fielder_id, b.bowler_id from public.balls b
                        where b.innings_id = i.id and b.out_id = o.pid limit 1) w on true
   where o.pid is not null;

  -- Bowlers in the order they first bowled, then the current bowler if they haven't yet.
  select coalesce(jsonb_agg(jsonb_build_object(
           'player_id', s.bowler_id, 'legal_balls', s.legal_balls, 'runs', s.runs,
           'wickets', s.wickets) order by s.first_seq), '[]')
    into v_bowlers
    from (select b.bowler_id, min(b.seq) as first_seq,
                 (count(*) filter (where b.legal))::int as legal_balls,
                 sum(b.runs + b.extra_runs)::int as runs,
                 (count(*) filter (where b.wicket in ('bowled', 'caught', 'stumped')))::int as wickets
            from public.balls b where b.innings_id = i.id group by b.bowler_id
          union all
          select i.bowler_id, 2147483647, 0, 0, 0
           where i.bowler_id is not null
             and not exists (select 1 from public.balls b
                              where b.innings_id = i.id and b.bowler_id = i.bowler_id)) s;

  -- This over: the over in progress, or the one just finished while the next bowler is picked.
  v_current := case when i.bowler_id is null and t.legal_balls > 0 and t.legal_balls % 6 = 0
                    then t.legal_balls / 6 - 1 else t.legal_balls / 6 end;
  select coalesce(jsonb_agg(private.ball_json(r.over_no, r.ball_no, r.b) order by r.seq), '[]')
    into v_this_over from private.ball_rows(i.id) r where r.over_no = v_current;
  select coalesce(jsonb_agg(x.j order by x.seq desc), '[]') into v_recent
    from (select r.seq, private.ball_json(r.over_no, r.ball_no, r.b) as j
            from private.ball_rows(i.id) r order by r.seq desc limit 6) x;

  return jsonb_build_object(
    'number', i.number, 'batting_team', i.batting_team, 'overs', i.overs,
    'runs', t.runs, 'wickets', t.wickets, 'legal_balls', t.legal_balls,
    'extras', (select coalesce(sum(b.extra_runs), 0) from public.balls b where b.innings_id = i.id),
    'ended', i.ended_at is not null,
    'striker_id', i.striker_id, 'non_striker_id', i.non_striker_id, 'bowler_id', i.bowler_id,
    'last_over_bowler_id', private.last_over_bowler(i.id), 'free_hit', i.free_hit,
    'batters', v_batters, 'bowlers', v_bowlers, 'this_over', v_this_over, 'recent', v_recent);
end;
$$;
revoke all on function private.innings_json(public.innings) from public, anon, authenticated;

create function private.score_json(p_match_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public, private
as $$
declare
  v_first public.innings;
  v_second public.innings;
  t1 record;
  t2 record;
  v_target int;
  v_result jsonb;
  v_side int;
begin
  select * into v_first from public.innings where match_id = p_match_id and number = 1;
  if v_first.id is null then
    return null;
  end if;
  select * into v_second from public.innings where match_id = p_match_id and number = 2;
  select * into t1 from private.innings_totals(v_first.id);
  if v_first.ended_at is not null then
    v_target := t1.runs + 1;
  end if;
  if v_second.ended_at is not null then
    select * into t2 from private.innings_totals(v_second.id);
    select count(*) into v_side from private.side_players(p_match_id, v_second.batting_team);
    v_result := case
      when t2.runs > t1.runs then jsonb_build_object(
        'winner', v_second.batting_team, 'tie', false, 'by_runs', null,
        'by_wickets', greatest(v_side - 1 - t2.wickets, 0))
      when t2.runs < t1.runs then jsonb_build_object(
        'winner', v_first.batting_team, 'tie', false, 'by_runs', t1.runs - t2.runs, 'by_wickets', null)
      else jsonb_build_object('winner', null, 'tie', true, 'by_runs', null, 'by_wickets', null)
    end;
  end if;
  return jsonb_build_object(
    'scorer_id', coalesce(v_second.scorer_id, v_first.scorer_id),
    'target', v_target,
    'result', v_result,
    'innings', case when v_second.id is null then jsonb_build_array(private.innings_json(v_first))
                    else jsonb_build_array(private.innings_json(v_first), private.innings_json(v_second)) end);
end;
$$;
revoke all on function private.score_json(uuid) from public, anon, authenticated;

-- Locks the live match and returns the latest innings, for its scorer only.
create function private.scoring_innings(p_match_id uuid, p_me uuid)
returns public.innings
language plpgsql
set search_path = public, private
as $$
declare
  v_status public.match_status;
  v_inn public.innings;
begin
  select status into v_status from public.matches where id = p_match_id for update;
  if v_status is distinct from 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, p_me);
  select * into v_inn from public.innings where match_id = p_match_id
   order by number desc limit 1 for update;
  if v_inn.id is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if v_inn.scorer_id <> p_me then
    raise exception using errcode = 'P0001', message = 'NOT_SCORER';
  end if;
  return v_inn;
end;
$$;
revoke all on function private.scoring_innings(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- RPCs

create function public.get_score(p_match_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private
as $$
begin
  perform private.current_player_id();
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.get_score(uuid) from public, anon;
grant execute on function public.get_score(uuid) to authenticated;

-- Innings 1, or innings 2 once innings 1 has ended (the other side, the same overs). The caller
-- becomes the scorer.
create function public.start_innings(
  p_match_id uuid, p_batting_team char(1), p_overs int, p_striker uuid, p_non_striker uuid,
  p_bowler uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_status public.match_status;
  v_first public.innings;
  v_number smallint := 1;
  v_overs int := p_overs;
begin
  select status into v_status from public.matches where id = p_match_id for update;
  if v_status is distinct from 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);

  select * into v_first from public.innings where match_id = p_match_id and number = 1;
  if v_first.id is not null then
    if v_first.ended_at is null
       or exists (select 1 from public.innings where match_id = p_match_id and number = 2) then
      raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
    end if;
    if p_batting_team = v_first.batting_team then
      perform private.bad_ball();
    end if;
    v_number := 2;
    v_overs := v_first.overs;
  end if;

  if p_batting_team is null or p_batting_team not in ('A', 'B')
     or v_overs is null or v_overs not between 1 and 20
     or p_striker is null or p_non_striker is null or p_striker = p_non_striker
     or p_striker not in (select private.side_players(p_match_id, p_batting_team))
     or p_non_striker not in (select private.side_players(p_match_id, p_batting_team))
     or p_bowler is null
     or p_bowler not in (select private.side_players(p_match_id,
                                  case p_batting_team when 'A' then 'B' else 'A' end)) then
    perform private.bad_ball();
  end if;

  insert into public.innings (match_id, number, batting_team, overs, striker_id, non_striker_id,
                              bowler_id, scorer_id)
  values (p_match_id, v_number, p_batting_team, v_overs, p_striker, p_non_striker, p_bowler, v_me);
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.start_innings(uuid, char, int, uuid, uuid, uuid) from public, anon;
grant execute on function public.start_innings(uuid, char, int, uuid, uuid, uuid) to authenticated;

-- One ball. runs: off the bat (on a run out, the runs completed). extra_runs: runs run on a wide
-- only. The penalty for a wide or no ball comes from app_config.extra_penalty.
create function public.record_ball(
  p_match_id uuid, p_runs int, p_extra text default null, p_extra_runs int default 0,
  p_wicket text default null, p_out_id uuid default null, p_fielder_id uuid default null,
  p_next_batter uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_inn public.innings;
  v_bowling char(1);
  v_out uuid := p_out_id;
  v_side int;
  t record;
  v_wickets int;
  v_target int;
  v_striker uuid;
  v_non uuid;
  v_tmp uuid;
  v_ran int;
  v_legal boolean := p_extra is null;
  v_pen int := coalesce(private.config_numeric('extra_penalty'), 1)::int;
  v_free_hit_on boolean :=
    coalesce((select value from public.app_config where key = 'free_hit'), 'true') = 'true';
  v_seq int;
  v_ended boolean;
begin
  v_inn := private.scoring_innings(p_match_id, v_me);
  if v_inn.ended_at is not null then
    raise exception using errcode = 'P0001', message = 'INNINGS_OVER';
  end if;
  if v_inn.bowler_id is null then
    raise exception using errcode = 'P0001', message = 'BOWLER_NEEDED';
  end if;
  v_bowling := case v_inn.batting_team when 'A' then 'B' else 'A' end;

  -- What the ball may be.
  if p_runs is null or p_runs not in (0, 1, 2, 3, 4, 6)
     or (p_extra is not null and p_extra not in ('wide', 'no_ball'))
     or coalesce(p_extra_runs, 0) not between 0 and 4
     or (p_extra = 'wide' and p_runs <> 0)
     or (p_extra is distinct from 'wide' and coalesce(p_extra_runs, 0) <> 0) then
    perform private.bad_ball();
  end if;
  if p_wicket is not null then
    if p_wicket not in ('bowled', 'caught', 'run_out', 'stumped')
       or ((v_inn.free_hit or p_extra = 'no_ball') and p_wicket <> 'run_out')
       or (p_extra = 'wide' and p_wicket not in ('stumped', 'run_out'))
       or (p_wicket <> 'run_out' and p_runs <> 0)
       or (p_wicket = 'stumped' and coalesce(p_extra_runs, 0) <> 0) then
      perform private.bad_ball();
    end if;
    if p_wicket = 'run_out' then
      if v_out is null or v_out not in (v_inn.striker_id, v_inn.non_striker_id) then
        perform private.bad_ball();
      end if;
    else
      if v_out is not null and v_out <> v_inn.striker_id then
        perform private.bad_ball();
      end if;
      v_out := v_inn.striker_id;
    end if;
    if (p_wicket = 'caught' and p_fielder_id is null)
       or (p_fielder_id is not null
           and p_fielder_id not in (select private.side_players(p_match_id, v_bowling))) then
      perform private.bad_ball();
    end if;

    select * into t from private.innings_totals(v_inn.id);
    select count(*) into v_side from private.side_players(p_match_id, v_inn.batting_team);
    if t.wickets + 1 >= v_side - 1 then
      if p_next_batter is not null then
        perform private.bad_ball();
      end if;
    elsif p_next_batter is null
       or p_next_batter not in (select private.side_players(p_match_id, v_inn.batting_team))
       or p_next_batter in (v_inn.striker_id, v_inn.non_striker_id)
       or exists (select 1 from public.balls b where b.innings_id = v_inn.id
                   and p_next_batter in (b.batter_id, b.non_striker_id, b.next_batter_id)) then
      perform private.bad_ball();
    end if;
  elsif p_out_id is not null or p_fielder_id is not null or p_next_batter is not null then
    perform private.bad_ball();
  end if;

  select coalesce(max(seq), 0) + 1 into v_seq from public.balls where innings_id = v_inn.id;
  insert into public.balls (innings_id, seq, batter_id, non_striker_id, bowler_id, free_hit, runs,
                            extra, extra_runs, legal, wicket, out_id, fielder_id, next_batter_id,
                            created_by)
  values (v_inn.id, v_seq, v_inn.striker_id, v_inn.non_striker_id, v_inn.bowler_id, v_inn.free_hit,
          p_runs, p_extra,
          case when p_extra is null then 0 else v_pen + coalesce(p_extra_runs, 0) end,
          v_legal, p_wicket, case when p_wicket is null then null else v_out end, p_fielder_id,
          p_next_batter, v_me);

  -- The new state: the new batter takes the out batter's place; odd runs cross; the over ends.
  v_striker := v_inn.striker_id;
  v_non := v_inn.non_striker_id;
  if p_wicket is not null then
    if v_out = v_striker then v_striker := p_next_batter; else v_non := p_next_batter; end if;
  end if;
  v_ran := case when p_extra = 'wide' then coalesce(p_extra_runs, 0) else p_runs end;
  if v_ran % 2 = 1 then
    v_tmp := v_striker; v_striker := v_non; v_non := v_tmp;
  end if;
  select * into t from private.innings_totals(v_inn.id);
  if v_legal and t.legal_balls % 6 = 0 then
    v_tmp := v_striker; v_striker := v_non; v_non := v_tmp;
    v_inn.bowler_id := null;
  end if;

  select count(*) into v_side from private.side_players(p_match_id, v_inn.batting_team);
  if v_inn.number = 2 then
    select r.runs + 1 into v_target
      from public.innings i1, private.innings_totals(i1.id) r
     where i1.match_id = p_match_id and i1.number = 1;
  end if;
  v_ended := t.legal_balls >= v_inn.overs * 6 or t.wickets >= v_side - 1
             or (v_target is not null and t.runs >= v_target);

  update public.innings
     set striker_id = v_striker, non_striker_id = v_non, bowler_id = v_inn.bowler_id,
         -- A free hit follows a no ball, and carries over a wide or another no ball.
         free_hit = v_free_hit_on
                    and (p_extra is not distinct from 'no_ball' or (v_inn.free_hit and not v_legal)),
         ended_at = case when v_ended then now() end
   where id = v_inn.id;
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.record_ball(uuid, int, text, int, text, uuid, uuid, uuid) from public, anon;
grant execute on function public.record_ball(uuid, int, text, int, text, uuid, uuid, uuid) to authenticated;

-- The bowler for the next over (or a correction before its first ball). Not last over's bowler.
create function public.set_bowler(p_match_id uuid, p_bowler uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_inn public.innings;
  v_last_done int;
begin
  v_inn := private.scoring_innings(p_match_id, v_me);
  if v_inn.ended_at is not null then
    raise exception using errcode = 'P0001', message = 'INNINGS_OVER';
  end if;
  -- Only before the over's first ball.
  select coalesce(max(r.seq), 0) into v_last_done from private.ball_rows(v_inn.id) r
   where (r.b).legal and (r.legal_before + 1) % 6 = 0;
  if exists (select 1 from public.balls where innings_id = v_inn.id and seq > v_last_done) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  if p_bowler is null
     or p_bowler not in (select private.side_players(p_match_id,
                                  case v_inn.batting_team when 'A' then 'B' else 'A' end)) then
    perform private.bad_ball();
  end if;
  if p_bowler = private.last_over_bowler(v_inn.id) then
    raise exception using errcode = 'P0001', message = 'SAME_BOWLER';
  end if;
  update public.innings set bowler_id = p_bowler where id = v_inn.id;
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.set_bowler(uuid, uuid) from public, anon;
grant execute on function public.set_bowler(uuid, uuid) to authenticated;

-- Takes back the last ball, restoring the state before it (even if it ended the innings). With
-- no balls, takes back the innings setup.
create function public.undo_ball(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_inn public.innings;
  v_ball public.balls;
begin
  v_inn := private.scoring_innings(p_match_id, v_me);
  select * into v_ball from public.balls where innings_id = v_inn.id order by seq desc limit 1;
  if v_ball.id is null then
    delete from public.innings where id = v_inn.id;
  else
    delete from public.balls where id = v_ball.id;
    update public.innings
       set striker_id = v_ball.batter_id, non_striker_id = v_ball.non_striker_id,
           bowler_id = v_ball.bowler_id, free_hit = v_ball.free_hit, ended_at = null
     where id = v_inn.id;
  end if;
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.undo_ball(uuid) from public, anon;
grant execute on function public.undo_ball(uuid) to authenticated;

create function public.take_over_scoring(p_match_id uuid)
returns jsonb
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
  if v_status is distinct from 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  select id into v_id from public.innings where match_id = p_match_id order by number desc limit 1;
  if v_id is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  update public.innings set scorer_id = v_me where id = v_id;
  return private.score_json(p_match_id);
end;
$$;
revoke all on function public.take_over_scoring(uuid) from public, anon;
grant execute on function public.take_over_scoring(uuid) to authenticated;

-- Undo start (Phase 6b) also takes back the score: the game didn't really start.
create or replace function public.undo_start(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_me uuid := private.current_player_id();
  v_match public.matches%rowtype;
begin
  select * into v_match from public.matches where id = p_match_id for update;
  if v_match.id is null or v_match.status <> 'live' then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  perform private.require_participant(p_match_id, v_me);
  if now() > v_match.started_at + interval '5 minutes' then
    raise exception using errcode = 'P0001', message = 'UNDO_EXPIRED';
  end if;

  if v_match.captaincy_counted then
    update public.players set captain_count = greatest(captain_count - 1, 0)
     where id in (v_match.captain_a, v_match.captain_b);
  end if;
  delete from public.innings where match_id = p_match_id;
  update public.matches set status = 'teams_set', started_at = null, captaincy_counted = false
   where id = p_match_id;
end;
$$;
