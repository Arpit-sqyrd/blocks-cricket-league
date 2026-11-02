import { expect, test } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// Match requests (Task 13): propose from the form, join, reach the quorum through the real
// join_match from a second player's browser, then drop back below it.

test('MR-01/03/05/08/10 CAP-01/07/08 propose, join, quorum, captain vote, dropping below 10', async ({
  browser,
}) => {
  const sachin = await browser.newPage()
  await signIn(sachin, 'Sachin')
  await expectHome(sachin, 'Sachin')

  // MR-01: propose from Home; the proposer is not joined.
  await sachin.getByRole('link', { name: /Propose (one|another match)/ }).click()
  await expect(sachin.getByRole('heading', { level: 1, name: 'Propose a match' })).toBeVisible()
  await sachin.getByLabel('Venue').fill('E2E box arena')
  await sachin.getByRole('button', { name: 'Propose match' }).click()
  await expect(sachin.getByText('MATCH REQUEST · PROPOSED BY SACHIN')).toBeVisible()
  await expect(sachin.getByText('10 more to lock it in')).toBeVisible()
  const matchId = sachin.url().split('/').pop()!

  // MR-03: I'm in.
  await sachin.getByRole('button', { name: 'I’m in' }).click()
  await expect(sachin.getByText('9 more to lock it in')).toBeVisible()
  await expect(sachin.getByRole('button', { name: 'I’m in' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // Eight more join (test data straight into the table), making 9.
  await sql(
    `insert into public.match_participants (match_id, player_id)
     select $1, id from public.players
      where display_name in ('Priya', 'Isha', 'Neha', 'Karan', 'Rohan', 'Meera', 'Vikram', 'Arjun')`,
    [matchId],
  )
  await sachin.reload()
  await expect(sachin.getByText('1 more to lock it in')).toBeVisible() // MR-10

  // MR-05: the 10th joins from their own browser and the captain vote opens.
  const aman = await browser.newPage()
  await signIn(aman, 'Aman')
  await expectHome(aman, 'Aman')
  await aman.goto(`/matches/${matchId}`)
  await aman.getByRole('button', { name: 'I’m in' }).click()
  await expect(aman.getByText('Match scheduled · captain vote open')).toBeVisible()
  await expect(aman.getByRole('link', { name: 'Vote for captains ›' })).toBeVisible()
  const { rows } = await sql(`select status::text from public.matches where id = $1`, [matchId])
  expect(rows[0].status).toBe('matchup_vote')

  // CAP-01/07/08: three suggestions; your own pair is locked; counts appear once you vote.
  await aman.getByRole('link', { name: 'Vote for captains ›' }).click()
  await expect(aman.getByRole('heading', { level: 1, name: 'Pick the captains' })).toBeVisible()
  const options = aman.getByRole('button', { name: / vs / })
  await expect(options).toHaveCount(3)
  const own = options.filter({ hasText: 'You’re in this pair' })
  expect(await own.count()).toBeLessThanOrEqual(1)
  if (await own.count()) await expect(own).toBeDisabled()
  await options.and(aman.locator(':enabled')).first().click()
  await aman.getByRole('button', { name: 'Cast vote' }).click()
  await expect(aman.getByText('Vote cast · teams split when voting closes')).toBeVisible()
  await expect(aman.getByText('1 vote', { exact: true })).toBeVisible()
  await aman.goto(`/matches/${matchId}`)

  // MR-08: one drops out; the status stays and Home asks for one more.
  await aman.getByRole('button', { name: 'Can’t make it' }).click()
  await expect(aman.getByText('1 more needed')).toBeVisible()
  await aman.goto('/')
  await expect(aman.locator(`a[href="/matches/${matchId}"]`)).toContainText('1 more needed ›')
  await expect(aman.locator(`a[href="/matches/${matchId}"]`)).toContainText('You can’t make it')
})
