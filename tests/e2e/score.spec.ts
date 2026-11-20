import { expect, test, type Page } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// Live score (Task 38): Sachin scores a 1-over game on his phone while Aman follows it on his.
// Team Sachin (A): Sachin, Priya, Isha. Team Aman (B): Aman, Neha, Karan.

const VENUE = 'E2E score box'

async function liveMatch() {
  const { rows } = await sql(
    `insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b, started_at)
     select s.id, now(), $1, 'live', s.id, a.id, now() - interval '10 minutes'
       from public.players s, public.players a
      where s.display_name = 'Sachin' and a.display_name = 'Aman'
     returning id`,
    [VENUE],
  )
  const matchId: string = rows[0].id
  await sql(
    `insert into public.match_participants (match_id, player_id, team)
     select $1, p.id, v.team
       from (values ('Sachin', 'A'), ('Priya', 'A'), ('Isha', 'A'),
                    ('Aman', 'B'), ('Neha', 'B'), ('Karan', 'B')) v(name, team)
       join public.players p on p.display_name = v.name`,
    [matchId],
  )
  return matchId
}

const pick = (page: Page, group: string, name: string) =>
  page.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click()

/** The setup comes filled in; clear the pre-picked openers, then choose these two in order. */
async function openers(page: Page, striker: string, nonStriker: string) {
  const chosen = page
    .getByRole('group', { name: 'Opening batters' })
    .getByRole('button', { pressed: true })
  while ((await chosen.count()) > 0) await chosen.first().click()
  await pick(page, 'Opening batters', striker)
  await pick(page, 'Opening batters', nonStriker)
}

async function ball(page: Page, label: string) {
  await page.getByRole('button', { name: label, exact: true }).click()
}

test('SCORE-19 score a game end to end while another player watches', async ({ browser }) => {
  try {
    const matchId = await liveMatch()
    const sachin = await browser.newPage()
    await signIn(sachin, 'Sachin')
    await expectHome(sachin, 'Sachin')
    const aman = await browser.newPage()
    await signIn(aman, 'Aman')
    await expectHome(aman, 'Aman')

    // Sachin starts scoring from the Match screen: 1 over a side, his team bats first.
    await sachin.goto(`/matches/${matchId}`)
    await sachin.getByRole('link', { name: 'Score this match' }).click()
    await expect(sachin.getByRole('heading', { level: 1, name: 'Live score' })).toBeVisible()
    for (let i = 0; i < 5; i++) await sachin.getByRole('button', { name: 'Fewer overs' }).click()
    await expect(sachin.getByRole('heading', { name: 'First innings' })).toBeVisible()
    await openers(sachin, 'Priya', 'Isha')
    await pick(sachin, 'Opening bowler', 'Neha')
    await sachin.getByRole('button', { name: 'Start scoring' }).click()
    await expect(sachin.getByText('0 of 1', { exact: true })).toBeVisible()

    // First innings: 1, 4, 0, 6, a wide, 2, 1 = 15 off the over.
    await ball(sachin, '1 run')
    await ball(sachin, '4 runs')
    await expect(sachin.getByText('5/0', { exact: true })).toBeVisible()

    // Aman watches live.
    await aman.goto(`/matches/${matchId}/score`)
    await expect(aman.getByText('Team Sachin · 1st innings')).toBeVisible()
    await expect(aman.getByText('5/0', { exact: true })).toBeVisible()

    await ball(sachin, '0 runs')
    await ball(sachin, '6 runs')
    await sachin.getByRole('button', { name: 'Wide' }).click()
    // One tap in the Wide sheet records it: no runs run.
    await sachin
      .getByRole('dialog', { name: 'Wide' })
      .getByRole('button', { name: '0 runs', exact: true })
      .click()
    await expect(sachin.getByText('12/0', { exact: true })).toBeVisible()
    await ball(sachin, '2 runs')
    await ball(sachin, '1 run')

    // Innings break: Team Aman need 16.
    await expect(sachin.getByText('Innings break')).toBeVisible()
    await expect(sachin.getByText('Team Aman need 16 to win')).toBeVisible()
    await expect(aman.getByText('Innings break · Team Aman need 16')).toBeVisible({
      timeout: 10_000,
    })

    await sachin.getByRole('button', { name: 'Start second innings' }).click()
    await expect(sachin.getByRole('heading', { name: 'Second innings' })).toBeVisible()
    await openers(sachin, 'Aman', 'Neha')
    await pick(sachin, 'Opening bowler', 'Priya')
    await sachin.getByRole('button', { name: 'Start scoring' }).click()
    await expect(sachin.getByText('16 off 6', { exact: true })).toBeVisible()

    await ball(sachin, '6 runs')
    await ball(sachin, '6 runs')
    // The chase reads as numbers (Task 48: no headline repeating them).
    await expect(aman.getByText('4 off 4', { exact: true })).toBeVisible({ timeout: 10_000 })
    await ball(sachin, '4 runs')

    // The chase is done: Team Aman win with 2 wickets in hand.
    await expect(sachin.getByText('Team Aman won by 2 wickets')).toBeVisible()
    await expect(aman.getByText('Team Aman won by 2 wickets')).toBeVisible({ timeout: 10_000 })

    // After End match, the Match screen keeps the result.
    await sachin.goto(`/matches/${matchId}`)
    await sachin.getByRole('button', { name: 'End match' }).click()
    await sachin.getByRole('button', { name: 'End match' }).click()
    await expect(sachin.getByRole('link', { name: /Rate your teammates/ })).toBeVisible()
    await expect(sachin.getByText('Team Aman won by 2 wickets')).toBeVisible()
    await expect(sachin.getByRole('link', { name: 'Scorecard', exact: true })).toBeVisible()
  } finally {
    await sql('delete from public.matches where venue = $1', [VENUE])
  }
})
