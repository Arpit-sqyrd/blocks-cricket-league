import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { enterPin, SIGN_IN_CHOICE, SIGN_UP_CHOICE, SIGNED_IN_STATE, sql } from './helpers.ts'

// Task 22: accessibility. UX-01 runs axe-core on every route and fails on anything moderate or
// worse; UX-02 completes Rate and swaps two players between teams with the keyboard alone.

const ROUTES = ['/', '/season0', '/matches/new', '/rankings', '/teams', '/rate', '/me']

/** A teams_set match today with Dev (the signed-in player) and 7 others, split by the balancer. */
async function teamsMatch() {
  const { rows } = await sql(`
    insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b)
    select d.id, now(), 'E2E a11y box', 'teams_set', a.id, k.id
      from public.players d, public.players a, public.players k
     where d.display_name = 'Dev' and a.display_name = 'Aman' and k.display_name = 'Kabir'
    returning id`)
  const matchId: string = rows[0].id
  await sql(
    `insert into public.match_participants (match_id, player_id)
     select $1, id from public.players
      where display_name in ('Dev', 'Kabir', 'Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan')`,
    [matchId],
  )
  await sql('select private.balance_teams($1)', [matchId])
  return matchId
}

async function sides(matchId: string) {
  const { rows } = await sql(
    'select player_id, team from public.match_participants where match_id = $1 order by player_id',
    [matchId],
  )
  return JSON.stringify(rows)
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  return violations
    .filter((v) => ['moderate', 'serious', 'critical'].includes(v.impact ?? ''))
    .map(
      (v) =>
        `${v.impact} ${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    )
}

test.describe('UX-01 axe on every route', () => {
  test('UX-01 /sign-in', async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(await axe(page)).toEqual([])
  })

  test('UX-01 /sign-in Sign up', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByRole('button', { name: SIGN_UP_CHOICE }).click()
    await expect(page.getByRole('textbox', { name: 'Your name' })).toBeVisible()
    expect(await axe(page)).toEqual([])
  })

  // UX-11: a first sign-in on a fresh device shows "How it works" once, over Home. Walk it with
  // axe on each step; it doesn't come back after a reload.
  test('UX-11 UX-01 How it works after a first sign-in', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByRole('button', { name: SIGN_IN_CHOICE }).click()
    await page.getByRole('textbox', { name: 'Your name' }).fill('Isha')
    await page.getByRole('button', { name: 'Next' }).click()
    await enterPin(page, '0000')

    const intro = page.getByRole('dialog')
    await expect(intro).toBeVisible()
    await expect(intro.getByText('How it works')).toBeVisible()
    expect(await axe(page)).toEqual([])
    const steps = await intro.getByRole('listitem').count()
    for (let i = 1; i < steps; i++) {
      await intro.getByRole('button', { name: 'Next' }).click()
      expect(await axe(page)).toEqual([])
    }
    await intro.getByRole('button', { name: /^(Let’s go|Rate your teammates)$/ }).click()
    await expect(intro).toHaveCount(0)

    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Hi, Isha' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test.describe('signed in', () => {
    test.use({ storageState: SIGNED_IN_STATE })
    for (const route of ROUTES) {
      test(`UX-01 ${route}`, async ({ page }) => {
        await page.goto(route)
        await expect(page.locator('main h1').first()).toBeVisible()
        await page.waitForLoadState('networkidle')
        expect(await axe(page)).toEqual([])
      })
    }

    test('UX-01 /admin', async ({ page }) => {
      await sql(`update public.players set is_admin = true where display_name = 'Dev'`)
      try {
        await page.goto('/admin')
        await expect(page.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible()
        await page.waitForLoadState('networkidle')
        expect(await axe(page)).toEqual([])
      } finally {
        await sql(`update public.players set is_admin = false where display_name = 'Dev'`)
      }
    })

    for (const status of ['teams_set', 'live', 'over'] as const) {
      test(`UX-01 Match screen, ${status}`, async ({ page }) => {
        const matchId = await teamsMatch()
        try {
          await sql(
            `update public.matches
                set status = $2::public.match_status,
                    started_at = case when $2 <> 'teams_set' then now() end,
                    over_at = case when $2 = 'over' then now() end
              where id = $1`,
            [matchId, status],
          )
          await page.goto(`/matches/${matchId}`)
          await expect(
            page.getByRole('heading', { level: 2, name: /^Team / }).first(),
          ).toBeVisible()
          await page.waitForLoadState('networkidle')
          expect(await axe(page)).toEqual([])
        } finally {
          await sql('delete from public.matches where id = $1', [matchId])
        }
      })
    }

    test('UX-01 Live score: setup, pad and wicket sheet', async ({ page }) => {
      const matchId = await teamsMatch()
      try {
        await sql(`update public.matches set status = 'live', started_at = now() where id = $1`, [
          matchId,
        ])
        await page.goto(`/matches/${matchId}/score`)
        await expect(page.getByRole('button', { name: 'Start scoring' })).toBeVisible()
        await page.waitForLoadState('networkidle')
        expect(await axe(page)).toEqual([])

        // Openers and bowler come filled in: one tap starts.
        await page.getByRole('button', { name: 'Start scoring' }).click()
        await expect(page.getByRole('button', { name: '4 runs' })).toBeVisible()
        expect(await axe(page)).toEqual([])

        await page.getByRole('button', { name: 'Out', exact: true }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        expect(await axe(page)).toEqual([])
      } finally {
        await sql('delete from public.matches where id = $1', [matchId])
      }
    })

    test('UX-01 How ratings work sheet open', async ({ page }) => {
      await page.goto('/rankings')
      await page.getByRole('button', { name: 'How ratings work' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.waitForLoadState('networkidle')
      expect(await axe(page)).toEqual([])
    })
  })
})

/** Tabs forward until the focused element's name matches (max 80 presses). */
async function tabTo(page: Page, name: string | RegExp) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      return el ? (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() : ''
    })
    if (typeof name === 'string' ? focused === name : name.test(focused)) return
  }
  throw new Error(`could not reach "${name}" with Tab`)
}

/** Tabs backwards until the focused element matches the CSS selector (max 40 presses). */
async function shiftTabToSelector(page: Page, selector: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Shift+Tab')
    if (await page.evaluate((s) => !!document.activeElement?.matches(s), selector)) return
  }
  throw new Error(`could not reach "${selector}" with Shift+Tab`)
}

async function expectFocusRing(page: Page) {
  const outline = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const s = getComputedStyle(el)
    return `${s.outlineStyle} ${s.outlineWidth}`
  })
  expect(outline).not.toMatch(/^none|^\S+ 0px/)
}

test.describe('UX-02 keyboard only', () => {
  test.use({ storageState: SIGNED_IN_STATE })

  test('UX-02 rating a teammate with the keyboard', async ({ page }) => {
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
      await tabTo(page, 'Batting 6')
      await expectFocusRing(page)
      await page.keyboard.press('Space')
      await tabTo(page, 'Didn’t bowl')
      await page.keyboard.press('Enter')
      await tabTo(page, 'Fielding 7')
      await page.keyboard.press('Space')
      await tabTo(page, 'Next player ›')
      await page.keyboard.press('Enter')
      await expect(page.getByText('Player 2 of 3')).toBeVisible()
    } finally {
      await sql('delete from public.matches where id = $1', [matchId])
    }
  })

  test('UX-02 swapping two players between teams with the keyboard', async ({ page }) => {
    const matchId = await teamsMatch()
    try {
      const before = await sides(matchId)
      await page.goto(`/matches/${matchId}`)
      await expect(page.getByRole('button', { name: 'Start match' })).toBeVisible()
      await tabTo(page, 'Swap Players')
      await expectFocusRing(page)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('button', { name: 'Done swapping' })).toBeFocused()
      // The team columns sit above the link: walk back into Team B, then Team A.
      await shiftTabToSelector(page, '[data-team="B"] button[aria-pressed]')
      await expectFocusRing(page)
      await page.keyboard.press('Enter')
      await shiftTabToSelector(page, '[data-team="A"] button[aria-pressed]')
      await page.keyboard.press('Enter')
      await expect.poll(async () => (await sides(matchId)) !== before).toBe(true)
    } finally {
      await sql('delete from public.matches where id = $1', [matchId])
    }
  })
})
