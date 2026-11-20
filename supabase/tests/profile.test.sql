-- PROF: your photo, your name, player or spectator (Task 48, Phase 6j). Sessions: auth uid =
-- md5(name) for fixture players; newcomers use fixed uids. Ratings off inside this transaction,
-- so teams come from captains picking. Storage itself (the upload, the public URL) isn't
-- reachable from pgTAP: PROF-07 checks the bucket row and the policies in the catalogue.
begin;
create extension if not exists pgtap with schema extensions;

select plan(51);

-- ---------------------------------------------------------------- fixtures (as postgres)
insert into auth.users (id, aud, role)
select md5(display_name)::uuid, 'authenticated', 'authenticated' from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera');
insert into public.player_sessions (auth_uid, player_id)
select md5(display_name)::uuid, id from public.players
 where display_name in ('Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera');
-- Newcomers: f481 Tara (spectator), f482 Uma (old two-argument call), f483 a bad kind.
insert into auth.users (id, aud, role)
select ('00000000-0000-0000-0000-00000000f48' || n)::uuid, 'authenticated', 'authenticated'
  from unnest(array['1', '2', '3']) n;
update public.players set is_admin = true where display_name = 'Aman';
update public.app_config set value = 'false' where key = 'ratings_enabled';

-- Ids by the fixture name, so renames don't break lookups.
create temp table ids as select display_name, id from public.players;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from ids where display_name = p_name
$$;
create function pg_temp.act_as(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', md5(p_name)::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.act_as_uid(p_uid text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid::uuid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.m(p_n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-00000000e48' || p_n)::uuid
$$;

-- ---------------------------------------------------------------- PROF-02 kind at sign-up
select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000f481');
select lives_ok($$ select public.request_join('Tara', '1234', 'spectator') $$,
  'PROF-02 a newcomer can ask to join as a spectator');
select is(public.get_my_access() ->> 'kind', 'spectator', 'PROF-02 the waiting newcomer sees their kind');

select pg_temp.act_as('Aman');
select is(
  (select e ->> 'kind' from jsonb_array_elements(public.admin_list_requests() -> 'joins') e
    where e ->> 'display_name' = 'Tara'),
  'spectator', 'PROF-02 the admin sees the kind on the request');
select lives_ok(
  $$ select public.admin_decide_join(
       (select (e ->> 'id')::uuid from jsonb_array_elements(public.admin_list_requests() -> 'joins') e
         where e ->> 'display_name' = 'Tara'), true) $$,
  'PROF-02 the admin approves Tara');
select is((select kind from public.players where display_name = 'Tara'), 'spectator',
  'PROF-02 approval carries the kind over to the player');

select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000f482');
select lives_ok($$ select public.request_join('Uma', '1234') $$,
  'PROF-02 the old two-argument call still works');
select is((select kind from public.join_requests where display_name = 'Uma'), 'player',
  'PROF-02 with no kind the request is for a player');
select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000f483');
select throws_ok($$ select public.request_join('Vee', '1234', 'umpire') $$, 'P0001', 'BAD_KIND',
  'PROF-02 a kind that is neither player nor spectator is refused');

-- ---------------------------------------------------------------- PROF-01 your name
select pg_temp.act_as('Isha');
select throws_ok($$ select public.set_display_name('uma') $$, 'P0001', 'NAME_TAKEN',
  'PROF-01 a waiting request''s name is taken, ignoring case');
select lives_ok($$ select public.set_display_name('  Isha   Rao  ') $$, 'PROF-01 a player can rename themselves');
select is((select display_name from public.players where id = pg_temp.pid('Isha')), 'Isha Rao',
  'PROF-01 the name is trimmed and inner spaces collapsed');
select throws_ok($$ select public.set_display_name('SACHIN') $$, 'P0001', 'NAME_TAKEN',
  'PROF-01 another player''s name is taken, ignoring case');
select throws_ok($$ select public.set_display_name('   ') $$, 'P0001', 'NAME_INVALID',
  'PROF-01 a blank name is refused');
select throws_ok($$ select public.set_display_name(repeat('a', 21)) $$, 'P0001', 'NAME_INVALID',
  'PROF-01 21 letters is too long (same rules as sign-up)');
select lives_ok($$ select public.set_display_name('ISHA RAO') $$,
  'PROF-01 changing only the case of your own name is fine');
select lives_ok($$ select public.set_display_name(repeat('a', 20)) $$, 'PROF-01 20 letters is fine');

-- ---------------------------------------------------------------- PROF-03 becoming a spectator
-- Karan is in m1 (proposed), m2 (teams_set, not a captain) and m3 (live).
insert into public.matches (id, proposed_by, starts_at, venue)
values (pg_temp.m(1), pg_temp.pid('Rohan'), now() + interval '1 day', 'Prof ground');
insert into public.match_participants (match_id, player_id, joined_at)
select pg_temp.m(1), pg_temp.pid(n), now() from unnest(array['Rohan', 'Karan']) n;

insert into public.matches (id, proposed_by, starts_at, venue)
values (pg_temp.m(2), pg_temp.pid('Aman'), now(), 'Prof ground');
insert into public.match_participants (match_id, player_id, joined_at)
select pg_temp.m(2), pg_temp.pid(n), now()
  from unnest(array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan']) n;
select pg_temp.act_as('Aman');
select public.make_teams(pg_temp.m(2), pg_temp.pid('Aman'), pg_temp.pid('Priya'));

insert into public.matches (id, proposed_by, starts_at, venue, status, captain_a, captain_b, started_at)
values (pg_temp.m(3), pg_temp.pid('Aman'), now(), 'Prof ground', 'live',
        pg_temp.pid('Aman'), pg_temp.pid('Priya'), now());
insert into public.match_participants (match_id, player_id, team, joined_at)
values (pg_temp.m(3), pg_temp.pid('Aman'), 'A', now()),
       (pg_temp.m(3), pg_temp.pid('Priya'), 'B', now()),
       (pg_temp.m(3), pg_temp.pid('Karan'), 'A', now());

select pg_temp.act_as('Karan');
select is(public.set_my_kind('spectator'), '{"left": 2}'::jsonb,
  'PROF-03 switching to spectator leaves two upcoming matches and says so');
select is(
  (select array_agg(left_at is not null order by match_id) from public.match_participants
    where player_id = pg_temp.pid('Karan') and match_id in (pg_temp.m(1), pg_temp.m(2), pg_temp.m(3))),
  array[true, true, false],
  'PROF-03 the proposed and teams_set matches are left; the live one is untouched');
select is((select kind from public.players where id = pg_temp.pid('Karan')), 'spectator',
  'PROF-03 Karan is a spectator');
select is(public.set_my_kind('spectator'), '{"left": 0}'::jsonb,
  'PROF-03 switching again leaves nothing more');

-- ---------------------------------------------------------------- PROF-04 spectators watch only
select throws_ok($$ select public.join_match(pg_temp.m(1)) $$, 'P0001', 'SPECTATOR',
  'PROF-04 a spectator cannot join a match');
select throws_ok($$ select public.propose_match(now() + interval '1 day', 'Prof ground') $$, 'P0001', 'SPECTATOR',
  'PROF-04 a spectator cannot propose a match (the proposer is counted in)');
select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000f481');
select throws_ok($$ select public.join_match(pg_temp.m(1)) $$, 'P0001', 'SPECTATOR',
  'PROF-04 a newcomer approved as a spectator cannot join');
select pg_temp.act_as('Karan');
select is(public.set_my_kind('player'), '{"left": 0}'::jsonb, 'PROF-04 switching back to player leaves nothing');
select lives_ok($$ select public.join_match(pg_temp.m(1)) $$, 'PROF-04 as a player again Karan can join');
select throws_ok($$ select public.set_my_kind('umpire') $$, 'P0001', 'BAD_KIND',
  'PROF-04 a kind that is neither player nor spectator is refused');

-- ---------------------------------------------------------------- PROF-05 photo versions
select pg_temp.act_as('Neha');
select is(public.bump_avatar(), 1, 'PROF-05 the first upload is version 1');
select is(public.bump_avatar(), 2, 'PROF-05 each upload moves the version on');
select is((select avatar_version from public.list_players() where id = pg_temp.pid('Neha')), 2,
  'PROF-05 list_players returns the version');
select lives_ok($$ select public.remove_avatar() $$, 'PROF-05 a player can remove their photo');
select is((select avatar_version from public.players where id = pg_temp.pid('Neha')), null::integer,
  'PROF-05 no photo is a null version');
select is(public.bump_avatar(), 1, 'PROF-05 a new upload after removing starts again at 1');
select throws_ok($$ select public.admin_remove_avatar(pg_temp.pid('Neha')) $$, 'P0001', 'NOT_ADMIN',
  'PROF-05 a player who isn''t an admin cannot remove photos');
select pg_temp.act_as('Aman');
select lives_ok($$ select public.admin_remove_avatar(pg_temp.pid('Neha')) $$,
  'PROF-05 an admin can remove anyone''s photo');
select is((select avatar_version from public.players where id = pg_temp.pid('Neha')), null::integer,
  'PROF-05 the admin''s removal clears the version');
select throws_ok($$ select public.admin_remove_avatar('00000000-0000-0000-0000-00000000dead') $$,
  'P0001', 'NOT_ON_ROSTER', 'PROF-05 an unknown player is refused');

-- ---------------------------------------------------------------- PROF-06 get_my_access
-- Meera: in one over and one closed match (counted), left one over match, one cancelled and
-- one proposed (not counted).
insert into public.matches (id, proposed_by, starts_at, venue, status, over_at, closed_at)
values (pg_temp.m(4), pg_temp.pid('Meera'), now() - interval '3 days', 'Prof ground', 'closed',
        now() - interval '3 days', now() - interval '1 day'),
       (pg_temp.m(5), pg_temp.pid('Meera'), now() - interval '1 hour', 'Prof ground', 'over', now(), null),
       (pg_temp.m(6), pg_temp.pid('Meera'), now() - interval '1 hour', 'Prof ground', 'over', now(), null),
       (pg_temp.m(7), pg_temp.pid('Meera'), now() - interval '1 day', 'Prof ground', 'cancelled', null, null),
       (pg_temp.m(8), pg_temp.pid('Meera'), now() + interval '1 day', 'Prof ground', 'proposed', null, null);
insert into public.match_participants (match_id, player_id, joined_at, left_at)
values (pg_temp.m(4), pg_temp.pid('Meera'), now(), null),
       (pg_temp.m(5), pg_temp.pid('Meera'), now(), null),
       (pg_temp.m(6), pg_temp.pid('Meera'), now(), now()),
       (pg_temp.m(7), pg_temp.pid('Meera'), now(), null),
       (pg_temp.m(8), pg_temp.pid('Meera'), now(), null);
select pg_temp.act_as('Meera');
select is((public.get_my_access() ->> 'played')::integer, 2,
  'PROF-06 played counts over and closed matches you stayed in');
select is(public.get_my_access() ->> 'kind', 'player', 'PROF-06 get_my_access says player');
select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000f481');
select is(public.get_my_access() ->> 'kind', 'spectator', 'PROF-06 get_my_access says spectator');

-- ---------------------------------------------------------------- PROF-07 storage
-- The bucket row needs the full storage schema; the CI stack runs with storage off.
-- Dynamic SQL, so a stack without storage.buckets never parses the name (ci #156).
create function pg_temp.avatars_public() returns boolean language plpgsql as $f$
declare v boolean;
begin
  execute $q$ select (to_jsonb(b) ->> 'public')::boolean from storage.buckets b where b.id = 'avatars' $q$
     into v;
  return v;
end
$f$;
select case
  when exists (select 1 from pg_attribute
                where attrelid = to_regclass('storage.buckets') and attname = 'public' and not attisdropped)
  then is(pg_temp.avatars_public(), true, 'PROF-07 the avatars bucket exists and is public')
  else skip('PROF-07 storage is off in this stack, so there is no bucket row to check', 1)
end;
select case
  when to_regclass('storage.objects') is not null
  then is(
    (select count(*) from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars: %'
        and roles = '{authenticated}'::name[]),
    4::bigint, 'PROF-07 read, insert, update and delete policies on avatars, for signed-in sessions only')
  else skip('PROF-07 there is no storage.objects in this stack', 1)
end;
select case
  when to_regclass('storage.objects') is not null
  then is_empty(
    $$ select policyname from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars: %'
          and not (coalesce(qual, '') || coalesce(with_check, '') like '%my_player_id()%'
                   and coalesce(qual, '') || coalesce(with_check, '') like '%.webp%'
                   and coalesce(qual, '') || coalesce(with_check, '') like '%avatars%') $$,
    'PROF-07 every avatars policy matches only the caller''s own <player_id>.webp')
  else skip('PROF-07 there is no storage.objects in this stack', 1)
end;

-- ---------------------------------------------------------------- PROF-08 no rating data
select is(pg_get_function_result('public.list_players'::regproc),
  'TABLE(id uuid, display_name text, kind text, avatar_version integer)',
  'PROF-08 list_players returns kind and avatar_version and no rating fields');
select pg_temp.act_as('Meera');
select is(
  (select array_agg(k order by k) from jsonb_object_keys(public.get_my_access()) k),
  array['display_name', 'is_admin', 'kind', 'played', 'reset', 'state'],
  'PROF-08 get_my_access has kind and played and no rating fields');
select is((select kind from public.list_players() where display_name = 'Tara'), 'spectator',
  'PROF-08 list_players says who is a spectator');
select pg_temp.act_as('Aman');
select is((select kind from public.admin_list_players() where display_name = 'Tara'), 'spectator',
  'PROF-08 admin_list_players says who is a spectator');

-- ---------------------------------------------------------------- AUTH-06
select pg_temp.act_as_uid('00000000-0000-0000-0000-00000000ab06');
select throws_ok($$ select public.set_display_name('Nobody') $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 an unclaimed session cannot rename');
select throws_ok($$ select public.set_my_kind('spectator') $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 an unclaimed session cannot change kind');
select throws_ok($$ select public.bump_avatar() $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 an unclaimed session cannot bump a photo');
select throws_ok($$ select public.remove_avatar() $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 an unclaimed session cannot remove a photo');
select throws_ok($$ select public.admin_remove_avatar(pg_temp.pid('Neha')) $$, 'P0001', 'NOT_SIGNED_IN',
  'AUTH-06 an unclaimed session cannot remove anyone''s photo');

select * from finish();
rollback;
