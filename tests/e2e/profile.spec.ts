import { expect, test } from '@playwright/test'
import { enterPin, expectHome, signIn, SIGN_UP_CHOICE, skipIntro, sql } from './helpers.ts'

// Task 48: sign up as a spectator, get approved, answer the alerts sheet, switch to player under
// Me → Your profile, then join a match. Aman is the CI admin (as in signup.spec.ts).

const tag = () =>
  Date.now()
    .toString(36)
    .replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)])

test('PROF-15 spectator to player: sign up, approval, alerts sheet, switch, join', async ({
  page,
  browser,
}) => {
  await sql(`update public.players set is_admin = true where display_name = 'Aman'`)
  const name = `Watcher ${tag()}`

  // Sign up as a spectator.
  await page.goto('/sign-in')
  await skipIntro(page)
  await page.getByRole('button', { name: SIGN_UP_CHOICE }).click()
  await page.getByRole('textbox', { name: 'Your name' }).fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(
    page.getByRole('heading', { level: 1, name: 'How will you take part?' }),
  ).toBeVisible()
  await page.getByRole('radio', { name: /^Spectator/ }).check()
  await page.getByRole('button', { name: 'Choose a PIN' }).click()
  await enterPin(page, '4821')
  await enterPin(page, '4821')
  await expect(page.getByText(`Requested as ${name}, a spectator.`)).toBeVisible()

  // The admin sees what they asked for, and approves.
  const admin = await (await browser.newContext()).newPage()
  await signIn(admin, 'Aman')
  await expectHome(admin, 'Aman')
  await admin.goto('/admin')
  const request = admin.getByRole('listitem').filter({ hasText: name })
  await expect(request.getByText(/^Spectator · /)).toBeVisible()
  await admin.getByRole('button', { name: `Approve ${name}`, exact: true }).click()
  await expect(admin.getByRole('button', { name: `Approve ${name}`, exact: true })).toHaveCount(0)

  // First Home after approval: the alerts sheet, once. It is only offered when the build has a
  // VAPID key (push can work); the CI build has none, so there it must not appear at all.
  // PROF-13 (Home.test.tsx) covers the sheet itself.
  await page.getByRole('button', { name: 'Check again' }).click()
  await expectHome(page, name)
  const alerts = page.getByRole('dialog', { name: 'Turn on alerts?' })
  if (process.env.VITE_VAPID_PUBLIC_KEY) {
    await expect(alerts).toBeVisible()
    await alerts.getByRole('button', { name: 'Not now' }).click()
    await expect(alerts).toHaveCount(0)
  } else {
    await expect(alerts).toHaveCount(0)
  }
  await page.reload()
  await expectHome(page, name)
  await expect(page.getByRole('dialog', { name: 'Turn on alerts?' })).toHaveCount(0)

  // Me → Your profile: switch to player (no question that way).
  // With ratings on (as in CI) Me is the rating Profile with no card, so Settings has a
  // "Your profile" row instead of the card's pencil and tags.
  const { rows: config } = await sql(
    `select value from public.app_config where key = 'ratings_enabled'`,
  )
  const ratings = config[0]?.value === 'true'
  await page.goto('/me')
  if (ratings) {
    await page.getByRole('button', { name: 'Your profile', exact: true }).click()
  } else {
    await expect(page.getByText('Spectator', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Edit your profile' }).click()
  }
  const sheet = page.getByRole('dialog', { name: 'Your profile' })
  await expect(sheet.getByRole('button', { name: 'Spectator', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await sheet.getByRole('button', { name: 'Player', exact: true }).click()
  await expect(sheet.getByRole('button', { name: 'Player', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await sheet.getByRole('button', { name: 'Done' }).click()
  if (!ratings) await expect(page.getByText('Player', { exact: true })).toBeVisible()
  await expect(sheet).toHaveCount(0)
  const { rows } = await sql(`select kind from public.players where display_name = $1`, [name])
  expect(rows[0].kind).toBe('player')

  // Join a match: the join counts them in.
  const { rows: made } = await sql(
    `insert into public.matches (proposed_by, starts_at, venue)
     select id, now() + interval '2 days', 'E2E profile box' from public.players
      where display_name = 'Aman'
     returning id`,
  )
  const matchId: string = made[0].id
  await page.goto(`/matches/${matchId}`)
  await page.getByRole('button', { name: 'I’m in' }).click()
  await expect(page.getByText(`${name} (you)`)).toBeVisible()
  const { rows: joined } = await sql(
    `select count(*)::int as n from public.match_participants mp
       join public.players p on p.id = mp.player_id
      where mp.match_id = $1 and p.display_name = $2 and mp.left_at is null`,
    [matchId, name],
  )
  expect(joined[0].n).toBe(1)
})
