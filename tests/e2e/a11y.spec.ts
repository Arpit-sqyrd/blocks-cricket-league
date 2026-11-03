import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { SIGNED_IN_STATE, sql } from './helpers.ts'

// Task 22: accessibility. UX-01 runs axe-core on every route and fails on anything moderate or
// worse; UX-02 completes Rate and a captain's trade with the keyboard alone.

const ROUTES = ['/', '/season0', '/matches/new', '/rankings', '/teams', '/rate', '/me']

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

  test('UX-01 /sign-in I’m new', async ({ page }) => {
    await page.goto('/sign-in')
    await page.getByRole('button', { name: 'I’m new' }).click()
    await expect(page.getByRole('textbox', { name: 'Your name' })).toBeVisible()
    expect(await axe(page)).toEqual([])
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

    test('UX-01 account sheet open', async ({ page }) => {
      await page.goto('/')
      await page.getByRole('button', { name: 'Account' }).click()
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

  // Trades are gone (Task 30); Task 31 replaces this with making teams by keyboard.
  test.fixme('UX-02 a captain proposes a trade with the keyboard', async ({ page }) => {
    const { rows } = await sql(`
      insert into public.matches (proposed_by, starts_at, venue, status, captain_a, captain_b)
      select d.id, now() + interval '3 hours', 'E2E box arena', 'teams_set', d.id, k.id
        from public.players d, public.players k where d.display_name = 'Dev' and k.display_name = 'Kabir'
      returning id`)
    const matchId: string = rows[0].id
    try {
      await sql(
        `insert into public.match_participants (match_id, player_id)
         select $1, id from public.players
          where display_name in ('Dev', 'Kabir', 'Aman', 'Priya', 'Isha', 'Sachin', 'Neha', 'Karan', 'Rohan', 'Meera')`,
        [matchId],
      )
      await sql('select private.balance_teams($1)', [matchId])
      const { rows: sides } = await sql(
        `select p.display_name, mp.team from public.match_participants mp join public.players p on p.id = mp.player_id
          where mp.match_id = $1 and p.display_name not in ('Dev', 'Kabir') order by p.display_name`,
        [matchId],
      )
      const mine = sides.find((s) => s.team === 'A')!.display_name
      const theirs = sides.find((s) => s.team === 'B')!.display_name

      await page.goto(`/teams?match=${matchId}`)
      await expect(page.getByRole('heading', { level: 1, name: /Teams/ })).toBeVisible()
      await tabTo(page, new RegExp(`^${mine}`))
      await expectFocusRing(page)
      await page.keyboard.press('Space')
      await tabTo(page, new RegExp(`^${theirs}`))
      await page.keyboard.press('Enter')
      await tabTo(page, 'Send to Kabir')
      await page.keyboard.press('Enter')
      await expect(page.getByText(`Waiting for Kabir to accept ${mine} ↔ ${theirs}`)).toBeVisible()
    } finally {
      await sql('delete from public.matches where id = $1', [matchId])
    }
  })
})
