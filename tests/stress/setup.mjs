// Global setup and teardown for the stress suite (vitest.stress.config.mjs). Adds 18 extra
// players (PIN 0000, like the fixtures) and a database session for each of the 30 so the pg
// "phones" can act as them. Teardown removes every match at a "Stress …" venue, the extra players
// and their sessions, and puts the Season 0 settings back. CI stack only.
import { ALL_PLAYERS, STRESS_PLAYERS, VENUE, sql } from './lib.mjs'

let savedConfig = []

export async function setup() {
  await sql(
    `insert into public.players (display_name, pin_hash)
     select n, extensions.crypt('0000', extensions.gen_salt('bf')) from unnest($1::text[]) n
     on conflict (display_name) do update set active = true`,
    [STRESS_PLAYERS],
  )
  await sql(
    `insert into auth.users (id, aud, role)
     select md5('stress-' || n)::uuid, 'authenticated', 'authenticated' from unnest($1::text[]) n
     on conflict (id) do nothing`,
    [ALL_PLAYERS],
  )
  await sql(
    `insert into public.player_sessions (auth_uid, player_id)
     select md5('stress-' || p.display_name)::uuid, p.id
       from public.players p where p.display_name = any($1)
     on conflict (auth_uid) do nothing`,
    [ALL_PLAYERS],
  )
  const { rows } = await sql(
    `select key, value from public.app_config where key in ('season0_reveal_at', 'season0_computed_at')`,
  )
  savedConfig = rows
  return teardown
}

export async function teardown() {
  const stress = `(select id from public.players where display_name = any($1))`
  try {
    await sql(`delete from public.matches where venue like $1`, [`${VENUE}%`])
    for (const table of ['match_skill_scores', 'skill_ratings']) {
      await sql(`delete from public.${table} where player_id in ${stress}`, [STRESS_PLAYERS])
    }
    await sql(
      `delete from public.season0_ratings where rater_id in ${stress} or ratee_id in ${stress}`,
      [STRESS_PLAYERS],
    )
    await sql(`delete from public.players where id in ${stress}`, [STRESS_PLAYERS])
    await sql(
      `delete from auth.users where id in (select md5('stress-' || n)::uuid from unnest($1::text[]) n)`,
      [ALL_PLAYERS],
    )
    await sql(
      `delete from public.app_config where key in ('season0_reveal_at', 'season0_computed_at')`,
    )
    for (const { key, value } of savedConfig) {
      await sql('insert into public.app_config (key, value) values ($1, $2)', [key, value])
    }
  } catch (e) {
    // The CI database is thrown away after the run; a failed cleanup must not hide test results.
    console.warn(`stress teardown: ${e.message}`)
  }
}
