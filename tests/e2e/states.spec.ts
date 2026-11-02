import { expect, test, type Page } from '@playwright/test'
import { SIGNED_IN_STATE, sql } from './helpers.ts'

// Task 21: empty and offline states on every screen. "Empty" fakes the server's answers with
// route interception, so it never disturbs the shared CI database; screenshots are attached to
// the report for a visual check.
test.use({ storageState: SIGNED_IN_STATE })

const PAST = '2026-01-01T00:00:00Z'
const FUTURE = '2099-01-01T00:00:00Z'

async function fakeEmpty(page: Page, revealAt: string) {
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
  await page.route('**/rest/v1/rpc/get_public_config', (r) =>
    r.fulfill(json({ season0_reveal_at: revealAt, min_players: 10, test_mode: true })),
  )
  await page.route('**/rest/v1/rpc/get_leaderboard', (r) =>
    r.fulfill(json({ stale: false, rows: [] })),
  )
  await page.route('**/rest/v1/rpc/get_pending_rating', (r) => r.fulfill(json(null)))
  await page.route('**/rest/v1/rpc/get_season0_queue', (r) => r.fulfill(json([])))
  await page.route('**/rest/v1/rpc/get_profile', (r) =>
    r.fulfill(
      json({
        stale: false,
        player_id: 'me',
        display_name: 'Dev',
        revealed: true,
        ratings: null,
        trend: [],
        history: [],
      }),
    ),
  )
  await page.route(
    (url) => url.pathname.endsWith('/rest/v1/matches'),
    (r) => r.fulfill(json([])),
  )
}

async function shot(page: Page, name: string) {
  await test
    .info()
    .attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

test('Task 21 empty data: each screen says so instead of breaking', async ({ page }) => {
  await fakeEmpty(page, PAST)
  const cases: [string, string | RegExp][] = [
    ['/', 'No match planned. Propose one ›'],
    ['/rankings', 'No one is ranked here yet.'],
    ['/teams', 'No teams yet. They’re split when a captain vote closes.'],
    ['/rate', 'You’re all caught up. Nobody is waiting on your ratings.'],
    ['/me', 'No matches yet.'],
  ]
  for (const [route, text] of cases) {
    await page.goto(route)
    await expect(page.getByText(text)).toBeVisible()
    await shot(page, `empty ${route}`)
  }
})

test('Task 21 empty Season 0: waiting for teammates', async ({ page }) => {
  await fakeEmpty(page, FUTURE)
  await page.goto('/season0')
  await expect(page.getByText('Waiting for teammates to join.')).toBeVisible()
  await shot(page, 'empty /season0')
})

test('UX-04 losing the network shows errors with retry, and retry recovers', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible()

  await context.setOffline(true)
  // Teams, not Rankings: before the Season 0 reveal Rankings shows a countdown instead.
  await page.getByRole('link', { name: 'Teams' }).click()
  // TanStack Query retries a few times first, so allow for its back-off.
  // With a match that has teams the screen shows that match, so its own error text applies.
  try {
    await expect(page.getByText(/^Couldn’t load the (matches|teams).$/)).toBeVisible({
      timeout: 20_000,
    })
  } catch (error) {
    // Diagnostic: what the screen showed instead.
    console.log('OFFLINE TEAMS URL:', page.url())
    console.log('OFFLINE TEAMS HTML:', (await page.locator('main').innerHTML()).slice(0, 1500))
    console.log('navigator.onLine:', await page.evaluate(() => navigator.onLine))
    throw error
  }
  await shot(page, 'offline /teams')
  await page.getByRole('link', { name: 'Me' }).click()
  await expect(page.getByText("Couldn't load this profile.")).toBeVisible({ timeout: 20_000 })
  await shot(page, 'offline /me')

  await context.setOffline(false)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText("Couldn't load this profile.")).toHaveCount(0, { timeout: 20_000 })
})

test('UX-04 a rating lost to the network says "Not saved · retry" and the retry saves it', async ({
  page,
}) => {
  const { rows } = await sql(`
    insert into public.matches (proposed_by, starts_at, venue, status, started_at, over_at)
    select id, now() - interval '20 hours', 'E2E box arena', 'over', now() - interval '20 hours', now() - interval '19 hours'
      from public.players where display_name = 'Dev'
    returning id`)
  const matchId: string = rows[0].id
  try {
    await sql(
      `insert into public.match_participants (match_id, player_id, team)
       select $1, id, 'A' from public.players where display_name in ('Dev', 'Kabir', 'Meera', 'Rohan')`,
      [matchId],
    )
    await page.goto(`/rate?match=${matchId}`)
    await expect(page.getByText('Player 1 of 3')).toBeVisible()
    await page.route('**/rest/v1/rpc/submit_match_ratings', (r) => r.abort('internetdisconnected'))
    await page.getByRole('button', { name: 'Batting 7', exact: true }).click()
    await page.getByRole('button', { name: 'Didn’t bowl' }).click()
    await page.getByRole('button', { name: 'Fielding 8', exact: true }).click()
    await page.getByRole('button', { name: 'Next player ›' }).click()
    await expect(page.getByRole('button', { name: 'Not saved · retry' })).toBeVisible()
    await shot(page, 'offline rating')

    await page.unroute('**/rest/v1/rpc/submit_match_ratings')
    await page.getByRole('button', { name: 'Not saved · retry' }).click()
    await expect(page.getByText('Player 2 of 3')).toBeVisible()
  } finally {
    await sql('delete from public.matches where id = $1', [matchId])
  }
})
