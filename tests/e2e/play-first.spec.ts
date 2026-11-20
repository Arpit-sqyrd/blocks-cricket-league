import { expect, test } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// PICK-14 (Phase 6g, play first): with ratings switched off, a match goes from propose to
// captains (Step 1), the toss (Step 2), picking in turns (Step 3), start, end (no score, so no result) and the stats page. CI runs the other specs with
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

test('PICK-14 RES-01 STAT-07 play first: propose, pick teams in turns, start, end with no score, stats', async ({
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
  // Task 47: Step 1 captains (the suggested pair), Step 2 the toss, Step 3 picking.
  await page.getByRole('button', { name: 'Make teams' }).click()
  // "Step 1 of 3" is a first-visit tip (Task 48), so it depends on Sachin's matches played.
  await expect(page.getByRole('heading', { level: 1, name: 'Captains' })).toBeVisible()
  await page.getByRole('button', { name: 'Toss for first pick' }).click()

  // PICK-01: captains and the toss; no balance meter while ratings are off (OFF-09).
  await expect(
    page.getByRole('heading', { level: 1, name: /^(You pick first|.+ picks first)$/ }),
  ).toBeVisible()
  await expect(page.getByRole('meter')).toHaveCount(0)
  await page.getByRole('button', { name: 'Start picking' }).click()
  const panel = page.getByRole('group', { name: 'Pick teams' })
  await expect(page.getByRole('heading', { level: 1, name: /(’s pick|^Your pick)$/ })).toBeVisible()
  // Picking has no Start button; it moves on to Teams are set by itself.
  await expect(page.getByRole('button', { name: /^Start match/ })).toHaveCount(0)

  // PICK-02/05: four picks, one undone and redone; anyone in the match taps them.
  const pool = panel.getByRole('listitem')
  await expect(pool).toHaveCount(4)
  await pool.first().getByRole('button').click()
  await expect(pool).toHaveCount(3)
  await page.getByRole('button', { name: 'Undo last pick' }).click()
  await expect(pool).toHaveCount(4)
  for (let left = 4; left > 0; left--) {
    await pool.first().getByRole('button').click()
    if (left > 1) await expect(pool).toHaveCount(left - 1)
  }
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Teams are set' })).toBeVisible()
  const sides = await sql(
    `select team, count(*)::int as n from public.match_participants
      where match_id = $1 and left_at is null group by team order by team`,
    [matchId],
  )
  expect(sides.rows.map((r) => [r.team, r.n])).toEqual([
    ['A', 3],
    ['B', 3],
  ])

  // Start, then end with nobody scoring. RES-01: End match only confirms; nobody declares a
  // winner, so the match has no result (Jerry, 2026-11-16).
  await page.getByRole('button', { name: 'Start match' }).click()
  await page
    .getByRole('dialog', { name: 'Start the match?' })
    .getByRole('button', { name: 'Start', exact: true })
    .click()
  await page.getByRole('button', { name: 'End match' }).click()
  const confirm = page.getByRole('group', { name: 'End the match' })
  await expect(confirm.getByRole('button', { name: 'Tie' })).toHaveCount(0)
  await confirm.getByRole('button', { name: 'End match' }).click()
  await expect(page.getByText('No score kept', { exact: true })).toBeVisible()
  await expect(page.getByText(/ won( by .+)?$/)).toHaveCount(0)
  await expect(page.getByText(/Rate your teammates/)).toHaveCount(0)

  // STAT-07: a player in the team lists under the result opens their stats; the unscored
  // match shows no result there either.
  const { rows: cap } = await sql(
    `select p.display_name as name from public.matches m join public.players p on p.id = m.captain_a
      where m.id = $1`,
    [matchId],
  )
  const captainA: string = cap[0].name
  await page
    .getByRole('link', { name: new RegExp(`^${captainA}`) })
    .first()
    .click()
  await expect(page.getByRole('heading', { level: 1, name: captainA })).toBeVisible()
  // Other specs leave matches for the fixture players, so check this match's own history row.
  // Task 48: the key numbers row (Played · Won · Win rate · Runs).
  await expect(page.getByText('Played', { exact: true })).toBeVisible()
  await expect(page.getByText('Win rate', { exact: true })).toBeVisible()
  // The unscored match: a dash, read as "Not scored", and no W / L / T.
  const row = page.locator(`a[href="/matches/${matchId}"]`)
  await expect(row.getByText('Not scored', { exact: true })).toHaveCount(1)
  await expect(row.getByText('–', { exact: true })).toBeVisible()
  await expect(row.getByText(/^(Won|Lost|Tied)$/)).toHaveCount(0)
})
