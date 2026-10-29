-- Task 8: the fixture seed and the guarded reset script (private.reset_test_data()).
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

-- ---------------------------------------------------------------- seed
select is(
  (select count(*) from public.players
    where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                           'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir')),
  12::bigint, 'T8 seed: 12 fixture players exist'
);
select ok(
  (select bool_and(pin_hash = extensions.crypt('0000', pin_hash)) from public.players
    where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan',
                           'Rohan', 'Meera', 'Vikram', 'Arjun', 'Dev', 'Kabir')),
  'T8 seed: every fixture player has PIN 0000'
);
select isnt(
  (select value from public.app_config where key = 'season0_reveal_at'), null,
  'T8 seed: season0_reveal_at is set'
);

-- ---------------------------------------------------------------- one full match of play data
create temp table fx on commit drop as
select (select id from public.players where display_name = 'Aman') as aman,
       (select id from public.players where display_name = 'Priya') as priya;

insert into public.matches (id, proposed_by, starts_at, venue, status)
select '00000000-0000-0000-0000-0000000008d1', aman, now(), 'Ground', 'closed'::public.match_status from fx;
insert into public.match_participants (match_id, player_id, team)
select '00000000-0000-0000-0000-0000000008d1', aman, 'A' from fx
union all select '00000000-0000-0000-0000-0000000008d1', priya, 'B' from fx;
insert into public.matchup_options (id, match_id, player_1, player_2, source)
select '00000000-0000-0000-0000-0000000008e1', '00000000-0000-0000-0000-0000000008d1',
       aman, priya, 'suggested' from fx;
insert into public.matchup_votes (match_id, voter_id, option_id)
select '00000000-0000-0000-0000-0000000008d1', aman, '00000000-0000-0000-0000-0000000008e1'
  from fx;
insert into public.trades (match_id, proposed_by, give_player, get_player)
select '00000000-0000-0000-0000-0000000008d1', aman, aman, priya from fx;
insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)
select '00000000-0000-0000-0000-0000000008d1', aman, priya, 'bat'::public.skill, 7 from fx;
insert into public.rating_progress (match_id, rater_id, ratee_id)
select '00000000-0000-0000-0000-0000000008d1', aman, priya from fx;
insert into public.match_skill_scores (match_id, player_id, skill, score, raters)
select '00000000-0000-0000-0000-0000000008d1', priya, 'bat'::public.skill, 7, 1 from fx;
insert into public.season0_ratings (rater_id, ratee_id, skill, tier)
select aman, priya, 'bowl'::public.skill, 2 from fx;
insert into public.skill_ratings (player_id, skill, rating) select priya, 'bat'::public.skill, 7 from fx;
insert into public.leaderboard_snapshots (snapshot_at, player_id, overall)
select now(), priya, 7 from fx;
insert into public.notification_outbox (player_id, kind) select priya, 'match_closed' from fx;
update public.players set captain_count = 1 from fx where id = fx.aman;

-- ---------------------------------------------------------------- TM-03 guard
update public.app_config set value = 'false' where key = 'test_mode';
select throws_ok(
  'select private.reset_test_data()', 'P0001', 'RESET_REFUSED',
  'TM-03 reset refuses when test_mode is false'
);
select is((select count(*) from public.matches), 1::bigint, 'TM-03 zero rows deleted: matches');
select is(
  (select count(*) from public.match_ratings), 1::bigint, 'TM-03 zero rows deleted: ratings'
);
delete from public.app_config where key = 'test_mode';
select throws_ok(
  'select private.reset_test_data()', 'P0001', 'RESET_REFUSED',
  'TM-03 reset refuses when test_mode is missing'
);

-- ---------------------------------------------------------------- TM-04 reset
insert into public.app_config (key, value) values ('test_mode', 'true');
select lives_ok('select private.reset_test_data()', 'TM-04 reset runs when test_mode is true');
select is_empty('select 1 from public.matches', 'TM-04 matches gone');
select is_empty(
  $$ select 1 from public.match_participants union all select 1 from public.matchup_options
     union all select 1 from public.trades $$,
  'TM-04 participants, matchup options and trades gone'
);
select is_empty(
  $$ select 1 from public.match_ratings union all select 1 from public.season0_ratings
     union all select 1 from public.rating_progress union all select 1 from public.match_skill_scores
     union all select 1 from public.skill_ratings $$,
  'TM-04 ratings gone'
);
select is_empty('select 1 from public.matchup_votes', 'TM-04 votes gone');
select is_empty(
  $$ select 1 from public.leaderboard_snapshots union all select 1 from public.notification_outbox $$,
  'TM-04 snapshots and queued notifications gone'
);
select is(
  (select count(*) from public.players where pin_hash = extensions.crypt('0000', pin_hash)),
  12::bigint, 'TM-04 players and PINs kept'
);
select is(
  (select sum(captain_count) from public.players), 0::bigint, 'TM-04 captain counts reset'
);

-- ---------------------------------------------------------------- not reachable by clients
set local role authenticated;
select throws_ok(
  'select private.reset_test_data()', '42501', null, 'ANON-05 reset not executable by clients'
);
reset role;

select * from finish();
rollback;
