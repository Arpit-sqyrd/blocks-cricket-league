-- PWA: push events land in the outbox (Task 20). Sessions: auth uid = md5(name). The outbox
-- trigger finds no Vault secret here, so rows stay unsent, as in CI.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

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
create temp table ids on commit drop as select display_name as name, id from public.players;
create function pg_temp.pid(p_name text) returns uuid language sql stable as $$
  select id from ids where name = p_name
$$;
create function pg_temp.sent(p_kind text, p_match uuid) returns bigint language sql stable as $$
  select count(*) from public.notification_outbox
   where kind = p_kind and (p_match is null or payload ->> 'match_id' = p_match::text)
$$;
create temp table m (id uuid) on commit drop;
grant all on m, ids to authenticated;

-- ---------------------------------------------------------------- proposing and joining
set local role authenticated;
select pg_temp.act_as('Karan');
insert into m select public.propose_match(now() + interval '1 day', 'Box arena');
reset role;
select is(pg_temp.sent('match_proposed', (select id from m)),
  (select count(*) from public.players where active and display_name <> 'Karan'),
  'Task 20 a new match goes to every other active player');
select ok(not exists (select 1 from public.notification_outbox
                       where kind = 'match_proposed' and player_id = pg_temp.pid('Karan')),
  'Task 20 the proposer is not told about their own match');

set local role authenticated;
do $$
declare n text;
begin
  foreach n in array array['Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Rohan', 'Meera', 'Vikram', 'Arjun'] loop
    perform pg_temp.act_as(n);
    perform public.join_match((select id from m));
  end loop;
end $$;
reset role;
select is(pg_temp.sent('more_needed', (select id from m)) + pg_temp.sent('vote_open', (select id from m)), 0::bigint,
  'T30 joining sends no "N more needed" or captain vote pushes any more');

update public.matches set starts_at = now() where id = (select id from m);
set local role authenticated;
select pg_temp.act_as('Rohan');
select public.make_teams((select id from m));
reset role;
select is(pg_temp.sent('teams_made', (select id from m)), 10::bigint,
  'TEAM-10 making teams tells all 10 participants the teams are out');
select is(pg_temp.sent('captain', null), 0::bigint, 'T30 no captain push any more');
select is((select count(*) from public.notification_outbox where sent_at is not null), 0::bigint,
  'Task 20 with no Vault secret the trigger leaves rows unsent');

-- ---------------------------------------------------------------- rating closing, reveal
insert into m select gen_random_uuid();
insert into public.matches (id, proposed_by, starts_at, venue, status, started_at, over_at)
select (select id from m where id <> (select id from m limit 1) limit 1), pg_temp.pid('Dev'),
       now() - interval '44 hours', 'Old', 'over', now() - interval '44 hours', now() - interval '43 hours';
insert into public.match_participants (match_id, player_id)
select o.id, pg_temp.pid(n) from (select id from public.matches where venue = 'Old') o,
       unnest(array['Dev', 'Kabir', 'Meera', 'Rohan']) n;
insert into public.rating_progress (match_id, rater_id, ratee_id)
select o.id, pg_temp.pid('Dev'), pg_temp.pid(n) from (select id from public.matches where venue = 'Old') o,
       unnest(array['Kabir', 'Meera', 'Rohan']) n;
select is(private.queue_rating_closing(), 3, 'Task 20 6 hours left: the 3 who haven''t finished are reminded');
select is(private.queue_rating_closing(), 0, 'Task 20 never twice');

update public.app_config set value = (now() - interval '1 minute')::text where key = 'season0_reveal_at';
delete from public.app_config where key = 'season0_computed_at';
select private.reveal_season0();
select is(pg_temp.sent('season0_reveal', null), (select count(*) from public.players where active),
  'Task 20 the Season 0 reveal goes to everyone');

-- ---------------------------------------------------------------- subscriptions
set local role authenticated;
select pg_temp.act_as('Aman');
select public.save_push_subscription('https://push.example/device-1', 'k', 'a');
select pg_temp.act_as('Priya');
select public.save_push_subscription('https://push.example/device-1', 'k2', 'a2');
select public.delete_push_subscription('https://push.example/nope');
reset role;
select results_eq(
  $$ select player_id, p256dh from public.push_subscriptions where endpoint = 'https://push.example/device-1' $$,
  $$ values (pg_temp.pid('Priya'), 'k2') $$,
  'Task 20 a device switched to another player moves its subscription with it');

select * from finish();
rollback;
