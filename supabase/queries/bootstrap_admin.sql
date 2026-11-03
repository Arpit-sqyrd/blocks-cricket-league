-- The first admin after a clean start (Task 29). First tap I'm new in the app and send a join
-- request; then put that exact name below and run this in Supabase → SQL Editor. It approves the
-- request and makes that player admin. Refuses with ADMIN_EXISTS once any active admin exists.
select private.bootstrap_admin('Arpit');
