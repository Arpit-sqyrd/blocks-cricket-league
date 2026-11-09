-- Task 5 acceptance: the schema exists and match_ratings enforces its domain rules.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

select tables_are(
  'public',
  array[
    'players', 'player_sessions', 'pin_attempts', 'app_config',
    'matches', 'match_participants', 'matchup_options', 'matchup_votes', 'trades',
    'match_ratings', 'rating_progress', 'season0_ratings', 'skill_ratings',
    'match_skill_scores', 'leaderboard_snapshots', 'push_subscriptions', 'notification_outbox',
    'join_requests', 'pin_reset_requests', 'innings', 'balls'
  ],
  'T5 schema: every table from the data model exists'
);
select enum_has_labels('public', 'skill', array['bat', 'bowl', 'field'], 'T5 schema: skill enum');
select enum_has_labels(
  'public', 'match_status',
  array['proposed', 'matchup_vote', 'teams_set', 'live', 'over', 'closed', 'cancelled'],
  'T5 schema: match_status enum'
);
select col_is_unique(
  'public', 'match_ratings', array['match_id', 'rater_id', 'ratee_id', 'skill'],
  'T5 schema: one rating per (match, rater, ratee, skill)'
);
select has_check('public', 'match_ratings', 'T5 schema: match_ratings has CHECK constraints');
select is(
  (select value from public.app_config where key = 'test_mode'), 'true',
  'T5 schema: test_mode defaults to true'
);

-- Fixtures for the behavioural checks (rolled back at the end).
insert into public.players (id, display_name) values
  ('00000000-0000-0000-0000-0000000000a1', 'T5 Rater'),
  ('00000000-0000-0000-0000-0000000000a2', 'T5 Ratee');
insert into public.matches (id, proposed_by, starts_at, venue) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', now(), 'Ground');
insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1',
   '00000000-0000-0000-0000-0000000000a2', 'bat', 7);

select throws_ok(
  $$ insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
     ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1',
      '00000000-0000-0000-0000-0000000000a2', 'bat', 8) $$,
  '23505', null, 'T5 schema: a second rating for the same skill is rejected'
);
select throws_ok(
  $$ insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
     ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1',
      '00000000-0000-0000-0000-0000000000a1', 'bowl', 5) $$,
  '23514', null, 'RATE-14 self-rating rejected by the CHECK constraint'
);
select throws_ok(
  $$ insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
     ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1',
      '00000000-0000-0000-0000-0000000000a2', 'bowl', 0) $$,
  '23514', null, 'RATE-15 score 0 rejected by the CHECK constraint'
);
select throws_ok(
  $$ insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score) values
     ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1',
      '00000000-0000-0000-0000-0000000000a2', 'field', 11) $$,
  '23514', null, 'RATE-15 score 11 rejected by the CHECK constraint'
);
select throws_ok(
  $$ insert into public.season0_ratings (rater_id, ratee_id, skill, tier) values
     ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'bat', 2) $$,
  '23514', null, 'S0-03 Season 0 self-rating rejected by the CHECK constraint'
);
select lives_ok(
  $$ insert into public.season0_ratings (rater_id, ratee_id, skill, tier) values
     ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', 'bat', null) $$,
  'T5 schema: Season 0 "not sure" is stored as NULL'
);

select * from finish();
rollback;
