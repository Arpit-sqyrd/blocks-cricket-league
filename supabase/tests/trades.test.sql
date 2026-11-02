-- TRD: captain trades and team balance (Task 16). Sessions: auth uid = md5(name).
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                        'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                        'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir');
create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;

insert into public.skill_ratings (player_id, skill, rating)
select p.id, sk.skill, 5 + (abs(hashtext(p.display_name || sk.skill::text)) % 400) / 100.0
  from public.players p cross join unnest(enum_range(null::public.skill)) sk(skill)
 where p.display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram', 'Arjun');

create temp table m on commit drop as
  select gen_random_uuid() as id;
insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b)
select m.id, a.id, now() + interval '1 day', 'Box', 'teams_set', a.id, b.id
  from m, public.players a, public.players b where a.display_name = 'Aman' and b.display_name = 'Priya';
insert into public.match_participants (match_id, player_id)
select (select id from m), id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram', 'Arjun');
select private.balance_teams((select id from m));

-- One non-captain from each side, two of each for the later trades.
create temp table side on commit drop as
  select team, player_id, row_number() over (partition by team order by player_id) as k
    from public.match_participants
   where match_id = (select id from m)
     and player_id not in (select captain_a from public.matches where id = (select id from m)
                           union select captain_b from public.matches where id = (select id from m));
create temp table ids on commit drop as select display_name as name, id from public.players;
grant select on m, side, ids to authenticated;
create function pg_temp.p(p_team char, p_k int) returns uuid language sql stable as $$
  select player_id from side where team = p_team and k = p_k
$$;

set local role authenticated;

-- ---------------------------------------------------------------- proposing
select pg_temp.act_as('Aman');
create temp table preview on commit drop as
  select public.preview_trade((select id from m), pg_temp.p('A', 1), pg_temp.p('B', 1)) as j;
select ok((select (j ->> 'before')::int between 0 and 100 and (j ->> 'after')::int between 0 and 100 from preview),
  'TRD-09 preview gives before and after % even');
create temp table t on commit drop as
  select public.propose_trade((select id from m), pg_temp.p('A', 1), pg_temp.p('B', 1)) as id;
select is((select status from public.trades where id = (select id from t)), 'pending', 'TRD-01 a proposed trade is pending');
select throws_ok($$ select public.propose_trade((select id from m), pg_temp.p('A', 2), pg_temp.p('B', 2)) $$,
  'P0001', 'TRADE_PENDING', 'TRD-05 one pending trade at a time');
select throws_ok($$ select public.propose_trade((select id from m), pg_temp.p('A', 2), (select id from ids where name = 'Priya')) $$,
  'P0001', 'BAD_TRADE', 'TRD-03 a captain cannot be traded');
select throws_ok($$ select public.propose_trade((select id from m), pg_temp.p('B', 2), pg_temp.p('A', 2)) $$,
  'P0001', 'BAD_TRADE', 'TRD-04 give must be on your own team');
select throws_ok($$ select public.respond_trade((select id from t), true) $$,
  'P0001', 'NOT_CAPTAIN', 'TRD-08 you cannot accept your own offer');
select pg_temp.act_as('Rohan');
select throws_ok($$ select public.propose_trade((select id from m), pg_temp.p('A', 2), pg_temp.p('B', 2)) $$,
  'P0001', 'NOT_CAPTAIN', 'TRD-02 a non-captain cannot propose');

reset role;
select is((select count(*) from public.notification_outbox where kind = 'trade_proposed'
            and player_id = (select id from ids where name = 'Priya')), 1::bigint,
  'TRD-01 the other captain is told');
create temp table before_accept on commit drop as
  select player_id, team from public.match_participants where match_id = (select id from m);
set local role authenticated;

-- ---------------------------------------------------------------- accepting
select pg_temp.act_as('Priya');
select results_eq(
  $$ select public.preview_trade((select id from m), pg_temp.p('A', 1), pg_temp.p('B', 1)) $$,
  $$ select j from preview $$, 'TRD-09 previewing changes nothing');
select public.respond_trade((select id from t), true);
reset role;
select results_eq(
  $$ select (select team from public.match_participants where match_id = (select id from m) and player_id = pg_temp.p('A', 1)),
            (select team from public.match_participants where match_id = (select id from m) and player_id = pg_temp.p('B', 1)),
            (select status from public.trades where id = (select id from t)) $$,
  $$ values ('B'::char(1), 'A'::char(1), 'accepted') $$, 'TRD-06 accepting swaps the two players');
select is_empty($$
  select b.player_id from before_accept b join public.match_participants mp
    on mp.match_id = (select id from m) and mp.player_id = b.player_id
   where mp.team is distinct from b.team and b.player_id not in (pg_temp.p('A', 1), pg_temp.p('B', 1))
$$, 'TRD-06 nobody else moves');
set local role authenticated;
select pg_temp.act_as('Rohan');
select is((public.get_team_balance((select id from m)) -> 'evenness'), (select j -> 'after' from preview),
  'TRD-06 get_team_balance shows the previewed balance after the swap');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.get_team_balance((select id from m))) k),
  array['a', 'b', 'evenness', 'game_of_day', 'gap', 'players'], 'ANON-07 get_team_balance returns aggregates only');

-- ---------------------------------------------------------------- reject and withdraw
-- After the swap, side A's k = 2 player is still on A and B's k = 2 still on B.
select pg_temp.act_as('Aman');
create temp table t2 on commit drop as
  select public.propose_trade((select id from m), pg_temp.p('A', 2), pg_temp.p('B', 2)) as id;
select pg_temp.act_as('Priya');
select public.respond_trade((select id from t2), false);
select pg_temp.act_as('Aman');
create temp table t3 on commit drop as
  select public.propose_trade((select id from m), pg_temp.p('A', 2), pg_temp.p('B', 2)) as id;
select public.withdraw_trade((select id from t3));
reset role;
select results_eq(
  $$ select (select status from public.trades where id = (select id from t2)),
            (select status from public.trades where id = (select id from t3)) $$,
  $$ values ('rejected', 'withdrawn') $$, 'TRD-07 rejected and withdrawn');
select results_eq(
  $$ select (select team from public.match_participants where match_id = (select id from m) and player_id = pg_temp.p('A', 2)),
            (select team from public.match_participants where match_id = (select id from m) and player_id = pg_temp.p('B', 2)) $$,
  $$ values ('A'::char(1), 'B'::char(1)) $$, 'TRD-07 teams unchanged after a reject or withdraw');
set local role authenticated;
select pg_temp.act_as('Priya');
select throws_ok($$ select public.withdraw_trade((select id from t2)) $$, 'P0001', 'NOT_CAPTAIN',
  'TRD-07 only the proposer can withdraw');

select * from finish();
rollback;
