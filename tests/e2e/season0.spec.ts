import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import { expectHome, signIn, sql } from './helpers.ts'

// Season 0 (Task 11), then the reveal and Rankings/Profile (Task 12). They share one serial file
// because both move the reveal time: Season 0 needs it ahead, Rankings needs it passed. Kabir's
// tiers are cleared first so the run starts from nothing, and the reveal is pushed a week out so
// Season 0 is open whatever date CI runs on.
test.describe.configure({ mode: 'serial' })

const SKILLS = ['batting', 'bowling', 'fielding']
const WORDS = ['1–3 Learning', '4–6 Solid', '7–8 Strong', '9–10 Star', 'Not sure']

test.beforeAll(async () => {
  await sql(
    `update public.app_config set value = (now() + interval '7 days')::text
      where key = 'season0_reveal_at'`,
  )
  await sql(
    `delete from public.season0_ratings
      where rater_id = (select id from public.players where display_name = 'Kabir')`,
  )
})

// One card per teammate with all three skills: with the 12 fixture players that is 11 cards, 33
// taps plus 11 Next. Other specs may add players (auth.spec adds Newbie), so the count comes from
// the database.
test('S0-08 one card per teammate, three taps and Next each, and reload keeps the answers', async ({
  page,
}) => {
  const { rows: roster } = await sql(
    `select count(*)::int as n from public.players where active and display_name <> 'Kabir'`,
  )
  const others: number = roster[0].n
  expect(others).toBeGreaterThanOrEqual(11)
  // 44 taps, each saved to the server, plus a reload: more than the default 30 s on CI.
  test.setTimeout(120_000)

  await signIn(page, 'Kabir')
  await expectHome(page, 'Kabir')
  await page.goto('/season0')
  await expect(page.getByRole('heading', { level: 1, name: 'Season 0' })).toBeVisible()

  let taps = 0
  for (let i = 0; i < others; i++) {
    // Next moves to ?n=<card>; read the name only once the new card is on screen.
    if (i > 0) await expect(page).toHaveURL(new RegExp('[?&]n=' + (i + 1) + '    await expect(page.getByText(`${i} of ${others} rated`)).toBeVisible()
    const name = (await card.textContent())!.trim()
    const next = page.getByRole('button', { name: i === others - 1 ? 'Finish' : 'Next ›' })
    await expect(next).toBeDisabled()
    for (const [s, skill] of SKILLS.entries()) {
      const word = WORDS[(i + s) % WORDS.length]
      await page.getByRole('button', { name: `${name} ${skill} ${word}`, exact: true }).click()
      taps++
    }
    await expect(next).toBeEnabled()

    if (i === 0) {
      // S0-08: reload keeps the card and every answer on it.
      await page.reload()
      await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
      await expect(page.getByText(`1 of ${others} rated`)).toBeVisible()
      await expect(
        page.getByRole('button', { name: new RegExp(`^${name} `), pressed: true }),
      ).toHaveCount(3)
    }
    await next.click()
    taps++
  }

  expect(taps).toBe(4 * others)
  await expect(page.getByText('All rated')).toBeVisible()
  await page.getByRole('button', { name: 'Back to Home' }).click()
  await expectHome(page, 'Kabir')
  const saved = await sql(
    `select skill::text, count(*)::int as n, count(tier)::int as tiers
       from public.season0_ratings
      where rater_id = (select id from public.players where display_name = 'Kabir')
      group by skill order by skill`,
  )
  // Every fifth answer is "Not sure", stored as NULL.
  expect(saved.rows.map((r) => [r.skill, r.n])).toEqual([
    ['bat', others],
    ['bowl', others],
    ['field', others],
  ])
  expect(saved.rows.every((r) => r.tiers < others)).toBe(true)
})

// ---------------------------------------------------------------- Rankings and Profile (Task 12)

/** The Task 9 fixture, committed to the CI database, then the reveal. */
async function loadRatingsFixture() {
  const loaded = await sql(
    `select 1 from public.matches where id = 'f9000000-0000-4000-8000-000000000001'`,
  )
  if (loaded.rowCount) return
  // Drop the psql-only parts: the standalone begin/plan block and the closing checks.
  const text = fs
    .readFileSync('supabase/tests/fixtures/ratings.sql', 'utf8')
    .replace(/^\\if [^\n]*\n\\else\n[\s\S]*?^\\endif\n?/gm, '')
  await sql('delete from public.season0_ratings')
  await sql(text)
  await sql(
    `update public.app_config set value = (now() - interval '1 minute')::text
      where key = 'season0_reveal_at'`,
  )
  await sql(`delete from public.app_config where key = 'season0_computed_at'`)
  await sql('select private.reveal_season0()')
}

/** Player names in a rankings list, top first, read from each row's accessible name. */
async function rankedNames(page: Page, tab: string) {
  const list = page.getByRole('list', { name: `${tab} rankings` })
  await expect(list.getByRole('link').first()).toBeVisible()
  const labels = await list
    .getByRole('link')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))
  return labels.map((l) => l.replace(/^\d+\. /, '').split(/[ ,]/)[0])
}

async function signInAsSachin(page: Page) {
  await signIn(page, 'Sachin')
  await expectHome(page, 'Sachin')
}

test.describe('after the reveal', () => {
  test.beforeAll(loadRatingsFixture)

  test('LB-01 every tab is sorted like the fixture; LB-02 player cards, no jargon', async ({
    page,
  }) => {
    const { rows } = await sql(`
      select 'Overall' as tab, array_agg(display_name order by score desc, display_name) as names
        from (select display_name, round(avg(rating), 2) as score
                from private.expected_ratings group by display_name) o
      union all
      select initcap(skill::text), array_agg(display_name order by rating desc, display_name)
        from private.expected_ratings group by skill`)
    const want: Record<string, string[]> = Object.fromEntries(rows.map((r) => [r.tab, r.names]))
    expect(want.Overall).toHaveLength(12)

    await signInAsSachin(page)
    await page.getByRole('link', { name: 'Rankings' }).click()
    expect(await rankedNames(page, 'Overall')).toEqual(want.Overall)
    await expect(page.getByText(/Provisional/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'How ratings work' })).toBeVisible()

    for (const tab of ['Bat', 'Bowl', 'Field']) {
      await page.getByRole('button', { name: tab, exact: true }).click()
      expect(await rankedNames(page, tab)).toEqual(want[tab])
    }
  })

  test('LB-03 movement shows on the Overall tab only', async ({ page }) => {
    // An earlier snapshot where the top two overall were the other way round.
    await sql(`
      insert into public.leaderboard_snapshots
        (snapshot_at, player_id, bat, bowl, field, overall, overall_rank, rated_matches, provisional)
      select l.snapshot_at - interval '7 days', l.player_id, l.bat, l.bowl, l.field, l.overall,
             case l.overall_rank when 1 then 2 when 2 then 1 else l.overall_rank end,
             l.rated_matches, l.provisional
        from public.leaderboard_snapshots l
       where l.snapshot_at = (select max(snapshot_at) from public.leaderboard_snapshots)
      on conflict do nothing`)
    await signInAsSachin(page)
    await page.goto('/rankings')
    const overall = page.getByRole('list', { name: 'Overall rankings' })
    await expect(overall.getByLabel('up 1', { exact: true })).toHaveCount(1)
    await expect(overall.getByLabel('down 1', { exact: true })).toHaveCount(1)

    await page.getByRole('button', { name: 'Bat', exact: true }).click()
    const bat = page.getByRole('list', { name: 'Bat rankings' })
    await expect(bat.getByRole('link').first()).toBeVisible()
    await expect(bat.getByLabel(/^(up|down) \d+$/)).toHaveCount(0)
  })

  test('LB-04 a profile charts each rated match and the toggle switches skill', async ({
    page,
  }) => {
    await signInAsSachin(page)
    await page.goto('/rankings')
    await page.getByRole('link', { name: /^\d+\. Aman,/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Aman' })).toBeVisible()
    const chart = page.getByRole('img', { name: /^Batting over the last 5 matches/ })
    await expect(chart).toHaveAttribute('data-points', '5')
    await page.getByRole('button', { name: 'Bowl', exact: true }).click()
    await expect(page.getByRole('img', { name: /^Bowling over the last 5 matches/ })).toBeVisible()
    await expect(page.getByText(/Rated by/)).toHaveCount(0)
  })

  test('LB-05 a player with no matches gets an empty history, not an error', async ({ page }) => {
    const { rows } = await sql(`
      insert into public.players (display_name) values ('Rookie')
      on conflict (display_name) do update set active = true
      returning id`)
    await signInAsSachin(page)
    await page.goto(`/players/${rows[0].id}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Rookie' })).toBeVisible()
    await expect(page.getByText('No matches yet.')).toBeVisible()
  })

  // Task 18: Meera played yesterday and hasn't rated; the match has since closed and rankings
  // moved on, so she sees the old ones everywhere, and I'm in sends her to Rate first.
  test('RATE-21 stale everywhere while pending; RATE-16 soft gate', async ({ page }) => {
    const made: string[] = []
    try {
      const { rows } = await sql(`
        insert into public.matches (proposed_by, starts_at, venue, status, started_at, over_at, closed_at)
        select id, now() - interval '50 hours', 'E2E box arena', 'closed', now() - interval '50 hours',
               now() - interval '49 hours', now() - interval '1 hour'
          from public.players where display_name = 'Meera'
        returning id`)
      made.push(rows[0].id)
      await sql(
        `insert into public.match_participants (match_id, player_id, team)
         select $1, id, 'A' from public.players where display_name in ('Meera', 'Vikram', 'Rohan', 'Kabir')`,
        [rows[0].id],
      )
      await sql('select public.recompute_ratings()')
      const next = await sql(`
        insert into public.matches (proposed_by, starts_at, venue)
        select id, now() + interval '2 days', 'E2E box arena' from public.players where display_name = 'Kabir'
        returning id`)
      made.push(next.rows[0].id)

      await signIn(page, 'Meera')
      await expectHome(page, 'Meera')
      const banner = 'Rate your last match to see the latest rankings ›'
      await expect(page.getByRole('link', { name: banner })).toBeVisible()
      await page.goto('/rankings')
      await expect(page.getByRole('link', { name: banner })).toBeVisible()
      await page.goto('/me')
      await expect(page.getByRole('link', { name: banner })).toBeVisible()

      await page.goto(`/matches/${next.rows[0].id}`)
      await page.getByRole('button', { name: 'I’m in' }).click()
      await expect(page.getByRole('button', { name: 'Join now, rate later' })).toBeVisible()
      await expect(page.getByText('Player 1 of 3')).toBeVisible()
      await page.getByRole('button', { name: 'Join now, rate later' }).click()
      await expect(page.getByText('Meera (you)')).toBeVisible()
    } finally {
      await sql('delete from public.matches where id = any($1)', [made])
      await sql('select public.recompute_ratings()')
    }
  })
})
))
    const card = page.getByRole('heading', { level: 2 })
    await expect(page.getByText(`${i} of ${others} rated`)).toBeVisible()
    const name = (await card.textContent())!.trim()
    const next = page.getByRole('button', { name: i === others - 1 ? 'Finish' : 'Next ›' })
    await expect(next).toBeDisabled()
    for (const [s, skill] of SKILLS.entries()) {
      const word = WORDS[(i + s) % WORDS.length]
      await page.getByRole('button', { name: `${name} ${skill} ${word}`, exact: true }).click()
      taps++
    }
    await expect(next).toBeEnabled()

    if (i === 0) {
      // S0-08: reload keeps the card and every answer on it.
      await page.reload()
      await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
      await expect(page.getByText(`1 of ${others} rated`)).toBeVisible()
      await expect(
        page.getByRole('button', { name: new RegExp(`^${name} `), pressed: true }),
      ).toHaveCount(3)
    }
    await next.click()
    taps++
  }

  expect(taps).toBe(4 * others)
  await expect(page.getByText('All rated')).toBeVisible()
  await page.getByRole('button', { name: 'Back to Home' }).click()
  await expectHome(page, 'Kabir')
  const saved = await sql(
    `select skill::text, count(*)::int as n, count(tier)::int as tiers
       from public.season0_ratings
      where rater_id = (select id from public.players where display_name = 'Kabir')
      group by skill order by skill`,
  )
  // Every fifth answer is "Not sure", stored as NULL.
  expect(saved.rows.map((r) => [r.skill, r.n])).toEqual([
    ['bat', others],
    ['bowl', others],
    ['field', others],
  ])
  expect(saved.rows.every((r) => r.tiers < others)).toBe(true)
})

// ---------------------------------------------------------------- Rankings and Profile (Task 12)

/** The Task 9 fixture, committed to the CI database, then the reveal. */
async function loadRatingsFixture() {
  const loaded = await sql(
    `select 1 from public.matches where id = 'f9000000-0000-4000-8000-000000000001'`,
  )
  if (loaded.rowCount) return
  // Drop the psql-only parts: the standalone begin/plan block and the closing checks.
  const text = fs
    .readFileSync('supabase/tests/fixtures/ratings.sql', 'utf8')
    .replace(/^\\if [^\n]*\n\\else\n[\s\S]*?^\\endif\n?/gm, '')
  await sql('delete from public.season0_ratings')
  await sql(text)
  await sql(
    `update public.app_config set value = (now() - interval '1 minute')::text
      where key = 'season0_reveal_at'`,
  )
  await sql(`delete from public.app_config where key = 'season0_computed_at'`)
  await sql('select private.reveal_season0()')
}

/** Player names in a rankings list, top first, read from each row's accessible name. */
async function rankedNames(page: Page, tab: string) {
  const list = page.getByRole('list', { name: `${tab} rankings` })
  await expect(list.getByRole('link').first()).toBeVisible()
  const labels = await list
    .getByRole('link')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''))
  return labels.map((l) => l.replace(/^\d+\. /, '').split(/[ ,]/)[0])
}

async function signInAsSachin(page: Page) {
  await signIn(page, 'Sachin')
  await expectHome(page, 'Sachin')
}

test.describe('after the reveal', () => {
  test.beforeAll(loadRatingsFixture)

  test('LB-01 every tab is sorted like the fixture; LB-02 player cards, no jargon', async ({
    page,
  }) => {
    const { rows } = await sql(`
      select 'Overall' as tab, array_agg(display_name order by score desc, display_name) as names
        from (select display_name, round(avg(rating), 2) as score
                from private.expected_ratings group by display_name) o
      union all
      select initcap(skill::text), array_agg(display_name order by rating desc, display_name)
        from private.expected_ratings group by skill`)
    const want: Record<string, string[]> = Object.fromEntries(rows.map((r) => [r.tab, r.names]))
    expect(want.Overall).toHaveLength(12)

    await signInAsSachin(page)
    await page.getByRole('link', { name: 'Rankings' }).click()
    expect(await rankedNames(page, 'Overall')).toEqual(want.Overall)
    await expect(page.getByText(/Provisional/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'How ratings work' })).toBeVisible()

    for (const tab of ['Bat', 'Bowl', 'Field']) {
      await page.getByRole('button', { name: tab, exact: true }).click()
      expect(await rankedNames(page, tab)).toEqual(want[tab])
    }
  })

  test('LB-03 movement shows on the Overall tab only', async ({ page }) => {
    // An earlier snapshot where the top two overall were the other way round.
    await sql(`
      insert into public.leaderboard_snapshots
        (snapshot_at, player_id, bat, bowl, field, overall, overall_rank, rated_matches, provisional)
      select l.snapshot_at - interval '7 days', l.player_id, l.bat, l.bowl, l.field, l.overall,
             case l.overall_rank when 1 then 2 when 2 then 1 else l.overall_rank end,
             l.rated_matches, l.provisional
        from public.leaderboard_snapshots l
       where l.snapshot_at = (select max(snapshot_at) from public.leaderboard_snapshots)
      on conflict do nothing`)
    await signInAsSachin(page)
    await page.goto('/rankings')
    const overall = page.getByRole('list', { name: 'Overall rankings' })
    await expect(overall.getByLabel('up 1', { exact: true })).toHaveCount(1)
    await expect(overall.getByLabel('down 1', { exact: true })).toHaveCount(1)

    await page.getByRole('button', { name: 'Bat', exact: true }).click()
    const bat = page.getByRole('list', { name: 'Bat rankings' })
    await expect(bat.getByRole('link').first()).toBeVisible()
    await expect(bat.getByLabel(/^(up|down) \d+$/)).toHaveCount(0)
  })

  test('LB-04 a profile charts each rated match and the toggle switches skill', async ({
    page,
  }) => {
    await signInAsSachin(page)
    await page.goto('/rankings')
    await page.getByRole('link', { name: /^\d+\. Aman,/ }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Aman' })).toBeVisible()
    const chart = page.getByRole('img', { name: /^Batting over the last 5 matches/ })
    await expect(chart).toHaveAttribute('data-points', '5')
    await page.getByRole('button', { name: 'Bowl', exact: true }).click()
    await expect(page.getByRole('img', { name: /^Bowling over the last 5 matches/ })).toBeVisible()
    await expect(page.getByText(/Rated by/)).toHaveCount(0)
  })

  test('LB-05 a player with no matches gets an empty history, not an error', async ({ page }) => {
    const { rows } = await sql(`
      insert into public.players (display_name) values ('Rookie')
      on conflict (display_name) do update set active = true
      returning id`)
    await signInAsSachin(page)
    await page.goto(`/players/${rows[0].id}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Rookie' })).toBeVisible()
    await expect(page.getByText('No matches yet.')).toBeVisible()
  })

  // Task 18: Meera played yesterday and hasn't rated; the match has since closed and rankings
  // moved on, so she sees the old ones everywhere, and I'm in sends her to Rate first.
  test('RATE-21 stale everywhere while pending; RATE-16 soft gate', async ({ page }) => {
    const made: string[] = []
    try {
      const { rows } = await sql(`
        insert into public.matches (proposed_by, starts_at, venue, status, started_at, over_at, closed_at)
        select id, now() - interval '50 hours', 'E2E box arena', 'closed', now() - interval '50 hours',
               now() - interval '49 hours', now() - interval '1 hour'
          from public.players where display_name = 'Meera'
        returning id`)
      made.push(rows[0].id)
      await sql(
        `insert into public.match_participants (match_id, player_id, team)
         select $1, id, 'A' from public.players where display_name in ('Meera', 'Vikram', 'Rohan', 'Kabir')`,
        [rows[0].id],
      )
      await sql('select public.recompute_ratings()')
      const next = await sql(`
        insert into public.matches (proposed_by, starts_at, venue)
        select id, now() + interval '2 days', 'E2E box arena' from public.players where display_name = 'Kabir'
        returning id`)
      made.push(next.rows[0].id)

      await signIn(page, 'Meera')
      await expectHome(page, 'Meera')
      const banner = 'Rate your last match to see the latest rankings ›'
      await expect(page.getByRole('link', { name: banner })).toBeVisible()
      await page.goto('/rankings')
      await expect(page.getByRole('link', { name: banner })).toBeVisible()
      await page.goto('/me')
      await expect(page.getByRole('link', { name: banner })).toBeVisible()

      await page.goto(`/matches/${next.rows[0].id}`)
      await page.getByRole('button', { name: 'I’m in' }).click()
      await expect(page.getByRole('button', { name: 'Join now, rate later' })).toBeVisible()
      await expect(page.getByText('Player 1 of 3')).toBeVisible()
      await page.getByRole('button', { name: 'Join now, rate later' }).click()
      await expect(page.getByText('Meera (you)')).toBeVisible()
    } finally {
      await sql('delete from public.matches where id = any($1)', [made])
      await sql('select public.recompute_ratings()')
    }
  })
})
