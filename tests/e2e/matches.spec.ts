import { expect, test } from '@playwright/test'
import { signIn, expectHome, sql } from './helpers.ts'

// The Match screen (Tasks 30–31): propose now (counted in), others join, anyone makes teams,
// swaps two players, starts with a confirm, undoes, starts again, ends it and plays again.

const VENUE = 'E2E quick box'

test('MR-01/10/12 TEAM-01 SWAP-01 DAY-01 LIFE-01/03/05/18/19 propose now, make teams, swap, start, undo, over, play again', async ({
  browser,
}) => {
  try {
    const sachin = await browser.newPage()
    await signIn(sachin, 'Sachin')
    await expectHome(sachin, 'Sachin')

    // MR-12 / MR-01: propose for now; the proposer is in.
    await sachin.goto('/matches/new')
    await expect(sachin.getByRole('heading', { level: 1, name: 'Propose a match' })).toBeVisible()
    await sachin.getByRole('button', { name: 'Now' }).click()
    await sachin.getByLabel('Venue').fill(VENUE)
    await sachin.getByRole('button', { name: 'Propose and join' }).click()
    await expect(sachin.getByText('Sachin (you)')).toBeVisible()
    await expect(sachin.getByText('Need 5 more')).toBeVisible()
    const matchId = sachin.url().split('/').pop()!

    // Four more join (test data straight into the table), making 5.
    await sql(
      `insert into public.match_participants (match_id, player_id)
       select $1, id from public.players where display_name in ('Priya', 'Isha', 'Neha', 'Karan')`,
      [matchId],
    )
    await sachin.reload()
    await expect(sachin.getByText('Need 1 more')).toBeVisible() // MR-10
    // DAY-01: six balls, five lit; Make teams waits for the 6th.
    await expect(sachin.getByRole('img', { name: '5 of 6 needed' })).toBeVisible()
    await expect(sachin.getByRole('button', { name: 'Make teams' })).toBeDisabled()

    // The 6th joins from their own browser and makes the teams.
    const aman = await browser.newPage()
    await signIn(aman, 'Aman')
    await expectHome(aman, 'Aman')
    await aman.goto(`/matches/${matchId}`)
    await aman.getByRole('button', { name: 'I’m in' }).click()
    // Task 48 copy pass: no "Enough to make teams" line; the 6th ball lights and Make teams wakes.
    await expect(aman.getByRole('img', { name: '6 of 6 needed' })).toBeVisible()
    await expect(aman.getByRole('button', { name: 'Make teams' })).toBeEnabled()
    // Task 47: Make teams opens the captains step; with ratings on its button makes balanced teams.
    await aman.getByRole('button', { name: 'Make teams' }).click()
    await expect(aman.getByRole('heading', { level: 1, name: 'Captains' })).toBeVisible()
    await aman.getByRole('button', { name: 'Make teams' }).click()
    await expect(aman.getByRole('heading', { level: 1, name: 'Teams are set' })).toBeVisible() // TEAM-01
    await expect(aman.getByRole('meter', { name: 'How even the teams are' })).toBeVisible()

    // SWAP-01: Sachin's phone shows the same sides; Swap Players, then one on each side.
    await sachin.reload()
    const before = await sql(
      `select player_id, team from public.match_participants where match_id = $1 order by player_id`,
      [matchId],
    )
    await sachin.getByRole('button', { name: 'Swap Players' }).click()
    await sachin.locator('[data-team="A"] button[aria-pressed]').first().click()
    await sachin.locator('[data-team="B"] button[aria-pressed]').first().click()
    await expect
      .poll(async () => {
        const after = await sql(
          `select player_id, team from public.match_participants where match_id = $1 order by player_id`,
          [matchId],
        )
        return after.rows.filter((r, i) => r.team !== before.rows[i].team).length
      })
      .toBe(2)
    await sachin.getByRole('button', { name: 'Done swapping' }).click()

    // LIFE-19 / LIFE-01: start asks first.
    await sachin.getByRole('button', { name: 'Start match' }).click()
    const sheet = sachin.getByRole('dialog', { name: 'Start the match?' })
    await expect(sheet.getByText('3 v 3. Teams lock after this.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Start', exact: true }).click()
    // Live: the red tag in the header, End match at the bottom.
    await expect(sachin.getByRole('button', { name: 'End match' })).toBeVisible()

    // LIFE-03: undo within 5 minutes, then start again.
    await sachin.getByRole('button', { name: /^Undo start · / }).click()
    await expect(sachin.getByRole('button', { name: 'Start match' })).toBeVisible()
    await sachin.getByRole('button', { name: 'Start match' }).click()
    await sachin
      .getByRole('dialog', { name: 'Start the match?' })
      .getByRole('button', { name: 'Start', exact: true })
      .click()
    await expect(sachin.getByRole('button', { name: 'End match' })).toBeVisible()

    // LIFE-05: anyone in the match ends it (Aman, after a reload).
    await aman.reload()
    await aman.getByRole('button', { name: 'End match' }).click()
    // RES-01: End match only confirms; nobody kept score, so there's no result.
    await aman
      .getByRole('group', { name: 'End the match' })
      .getByRole('button', { name: 'End match' })
      .click()
    await expect(aman.getByText('No score kept', { exact: true })).toBeVisible()
    await expect(aman.getByRole('link', { name: /Rate your teammates/ })).toBeVisible()

    // LIFE-18: Play again with the same sides opens game 2, teams already out.
    await aman.getByRole('button', { name: 'Same teams' }).click()
    await expect(aman.getByText('Match 2 today')).toBeVisible()
    await expect(aman.getByRole('button', { name: 'Start match' })).toBeVisible()
  } finally {
    // These games would leave everyone on the roster with ratings to give.
    await sql('delete from public.matches where venue = $1', [VENUE])
  }
})
