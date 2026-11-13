import { expect, test } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// PICK-14 (Phase 6g, play first): with ratings switched off, a match goes from propose to
// captains picking in turns, start, "Who won?" and the stats page. CI runs the other specs with
// ratings on; this one turns them off and puts them back.

const VENUE = 'E2E play first'

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await sql(`update public.app_config set value = 'false' where key = 'ratings_enabled'`)
})
test.afterAll(async () => {
  await sql(`update public.app_config set value = 'true' where key = 'ratings_enabled'`)
  await sql('delete from public.matches where venue = $1', [VENUE])
})

test('PICK-14 RES-01 STAT-07 play first: propose, pick teams in turns, start, who won, stats', async ({
  page,
}) => {
  await signIn(page, 'Sachin')
  await expectHome(page, 'Sachin')
  // OFF-07: no Rankings tab while ratings are off.
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText([
    'Home',
    'Me',
  ])

  await page.goto('/matches/new')
  await page.getByRole('button', { name: 'Now' }).click()
  await page.getByLabel('Venue').fill(VENUE)
  await page.getByRole('button', { name: 'Propose and join' }).click()
  await expect(page.getByText('Sachin (you)')).toBeVisible()
  const matchId = page.url().split('/').pop()!

  // Five more join as test data, making 6.
  await sql(
    `insert into public.match_participants (match_id, player_id)
     select $1, id from public.players where display_name in ('Priya', 'Isha', 'Neha', 'Karan', 'Rohan')`,
    [matchId],
  )
  await page.reload()
  await page.getByRole('button', { name: 'Make teams' }).click()

  // PICK-01: captains and the toss; no balance meter while ratings are off (OFF-09).
  await expect(page.getByText(/^Toss: .+ picks first$/)).toBeVisible()
  await expect(page.getByRole('meter')).toHaveCount(0)
  const panel = page.getByRole('group', { name: 'Pick teams' })
  await expect(panel.getByText(/’s pick$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start match' })).toHaveCount(0)

  // PICK-02/05: four picks, one undone and redone; anyone in the match taps them.
  const pool = panel.getByRole('listitem')
  await expect(pool).toHaveCount(4)
  await pool.first().getByRole('button').click()
  await expect(pool).toHaveCount(3)
  await panel.getByRole('button', { name: 'Undo pick' }).click()
  await expect(pool).toHaveCount(4)
  for (let left = 4; left > 0; left--) {
    await pool.first().getByRole('button').click()
    if (left > 1) await expect(pool).toHaveCount(left - 1)
  }
  await expect(panel).toHaveCount(0)
  const sides = await sql(
    `select team, count(*)::int as n from public.match_participants
      where match_id = $1 and left_at is null group by team order by team`,
    [matchId],
  )
  expect(sides.rows.map((r) => [r.team, r.n])).toEqual([
    ['A', 3],
    ['B', 3],
  ])

  // Start, then end with nobody scoring: Who won?
  await page.getByRole('button', { name: 'Start match' }).click()
  await page
    .getByRole('group', { name: 'Start the match' })
    .getByRole('button', { name: 'Start' })
    .click()
  await page.getByRole('button', { name: 'End match' }).click()
  const ask = page.getByRole('group', { name: 'Who won?' })
  const first = ask.getByRole('button').first()
  const winner = (await first.textContent())!.trim() // "Team <captain A>"
  await first.click()
  await expect(page.getByText(`${winner} won`, { exact: true })).toBeVisible()
  await expect(page.getByText(/Rate your teammates/)).toHaveCount(0)

  // STAT-07: tapping a player opens their stats with the result counted.
  const captainA = winner.replace(/^Team /, '')
  await page
    .getByRole('link', { name: new RegExp(`^${captainA}`) })
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1, name: captainA })).toBeVisible()
  // Other specs leave matches for the fixture players, so check this match's own history row.
  await expect(page.getByText(/^\d+ match(es)? · \d+ won · \d+ lost/)).toBeVisible()
  const row = page.locator(`a[href="/matches/${matchId}"]`)
  await expect(row.getByText('Won', { exact: true })).toBeVisible()
  await expect(row.getByText('No score kept')).toBeVisible()
})
