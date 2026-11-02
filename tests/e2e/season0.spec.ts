import { expect, test } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// Season 0 (Task 11). Kabir's tiers are cleared first so the run starts from nothing, and the
// reveal is pushed a week out so Season 0 is open whatever date CI runs on.
test.describe.configure({ mode: 'serial' })

const SKILLS = [
  { noun: 'batting', next: 'Next: bowling ›' },
  { noun: 'bowling', next: 'Next: fielding ›' },
  { noun: 'fielding', next: 'Done' },
]
const WORDS = ['Learning', 'Solid', 'Strong', 'Star', 'Not sure']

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

test('S0-08 rating all 11 others in 3 skills takes 33 taps plus 3 Next, and reload keeps them', async ({
  page,
}) => {
  await signIn(page, 'Kabir')
  await expectHome(page, 'Kabir')
  await page.getByRole('link', { name: /Rate 3 skills/ }).click()

  let taps = 0
  for (const [s, skill] of SKILLS.entries()) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `Rate everyone’s ${skill.noun}`,
    )
    const next = page.getByRole('button', { name: skill.next })
    const rows = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: /Not sure$/ }) })
    await expect(rows).toHaveCount(11)

    for (let i = 0; i < 11; i++) {
      await expect(next).toBeDisabled()
      const name = (await rows.nth(i).locator('span').first().textContent())!.trim()
      const word = WORDS[(i + s) % WORDS.length]
      await page.getByRole('button', { name: `${name} ${skill.noun} ${word}`, exact: true }).click()
      taps++
    }
    await expect(page.getByText('11 of 11 rated')).toBeVisible()

    if (s === 0) {
      // S0-08: reload keeps every answer.
      await page.reload()
      await expect(page.getByText('11 of 11 rated')).toBeVisible()
      await expect(page.getByRole('button', { name: /batting/, pressed: true })).toHaveCount(11)
    }
    await next.click()
    taps++
  }

  expect(taps).toBe(33 + 3)
  await expectHome(page, 'Kabir')
  const saved = await sql(
    `select skill::text, count(*)::int as n, count(tier)::int as tiers
       from public.season0_ratings
      where rater_id = (select id from public.players where display_name = 'Kabir')
      group by skill order by skill`,
  )
  // Every fifth answer is "Not sure", stored as NULL.
  expect(saved.rows.map((r) => [r.skill, r.n])).toEqual([
    ['bat', 11],
    ['bowl', 11],
    ['field', 11],
  ])
  expect(saved.rows.every((r) => r.tiers < 11)).toBe(true)
})
