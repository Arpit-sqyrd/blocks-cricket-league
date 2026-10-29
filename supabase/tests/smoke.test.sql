-- Proves the CI database pipeline works end to end: reset applied the first migration and
-- pgTAP can run. Everything happens inside a transaction that is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

select has_schema('private', 'SET-09 smoke: private schema exists');
select has_extension('pgcrypto', 'SET-09 smoke: pgcrypto is installed');
select has_extension('pg_cron', 'SET-09 smoke: pg_cron is installed');
select has_extension('pg_net', 'SET-09 smoke: pg_net is installed');
select ok(
  not has_schema_privilege('anon', 'private', 'usage'),
  'SET-09 smoke: anon has no usage on private'
);
select ok(
  not has_schema_privilege('authenticated', 'private', 'usage'),
  'SET-09 smoke: authenticated has no usage on private'
);

select * from finish();
rollback;
