// CI only, right after `supabase db reset` (ci.yml, stress.yml). Production starts with ratings
// off (Phase 6g, 20261119100000_ratings_switch.sql); the existing suites test the "on" mode, and
// ratings_off.test.sql plus the play-first e2e switch them off for themselves. Local throwaway
// stack only: the default local database URL, never a real project.
import pg from 'pg'

const url = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!/@(127\.0\.0\.1|localhost):/.test(url))
  throw new Error('ratings_on.mjs runs on the local stack only')
const client = new pg.Client({ connectionString: url })
await client.connect()
await client.query(`update public.app_config set value = 'true' where key = 'ratings_enabled'`)
await client.end()
console.log('ratings_enabled = true (local CI stack)')
