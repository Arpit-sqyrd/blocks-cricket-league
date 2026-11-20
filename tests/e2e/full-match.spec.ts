import { expect, test, type Browser, type Page } from '@playwright/test'
import { expectHome, signIn, sql } from './helpers.ts'

// Task 24: one match day end to end with the fixture players (docs/PLAN.md → Task 24, E2E-01).
// Sachin proposes, 7 more join, teams are made and two players swapped, start → undo → start, a
// non-captain marks it over, Play again with the same sides, start, over. Everyone rates both
// games (Sachin through the Rate screen with one "didn't see" skip, the rest as test data), except
// Rohan, who leaves game 2 unrated. tick() closes the day; Rohan joins tomorrow's match through
// "Join now, rate later", isn't a suggested captain, sees the old rankings until he finishes, and
// then sees the new ones.
//
// It changes who owes ratings for nearly every fixture player, so it runs in its own Playwright
// project after every other spec (playwright.config.ts → 'journey').

const VENUE = 'E2E full match'
const NEXT_VENUE = 'E2E next day'
const IN_GAME = ['Sachin', 'Aman', 'Priya', 'Isha', 'Neha', 'Karan', 'Rohan', 'Meera']
const NEXT_DAY = ['Kabir', 'Sachin', 'Aman', 'Priya', 'Isha']

async function idOf(name: string): Promise<string> {
  const { rows } = await sql('select id from public.players where display_name = $1', [name])
  return rows[0].id
}

/** A player's match count in the newest leaderboard snapshot. */
async function latestMatchCount(name: string): Promise<number> {
  const { rows } = await sql(
    `select l.rated_matches from public.leaderboard_snapshots l
       join public.players p on p.id = l.player_id
      where p.display_name = $1
        and l.snapshot_at = (select max(snapshot_at) from public.leaderboard_snapshots)`,
    [name],
  )
  return rows[0].rated_matches
}

/** Ratings as test data: every listed rater rates everyone else in each game, all three skills. */
async function rateBySql(matchIds: string[], raters: string[]) {
  await sql(
    `with pairs as (
       select mp.match_id, mp.player_id as rater, o.player_id as ratee
         from public.match_participants mp
         join public.players p on p.id = mp.player_id and p.display_name = any($2)
         join public.match_participants o
           on o.match_id = mp.match_id and o.player_id <> mp.player_id and o.left_at is null
        where mp.match_id = any($1) and mp.left_at is null
     ), progress as (
       insert into public.rating_progress (match_id, rater_id, ratee_id)
       select match_id, rater, ratee from pairs on conflict do nothing
       returning 1
     )
     insert into public.match_ratings (match_id, rater_id, ratee_id, skill, score)
     select match_id, rater, ratee, s.skill,
            (4 + abs(hashtext(rater::text || ratee::text || s.skill::text)) % 6)::smallint
       from pairs cross join (values ('bat'::public.skill), ('bowl'), ('field')) s(skill)
     on conflict do nothing`,
    [matchIds, raters],
  )
}

/**
 * Rate a queue of `count` players on the Rate screen. The next card arrives when the queue
 * refetches, so each card's name is read only once the heading has moved on.
 */
async function rateQueue(page: Page, count: number, unseenAt = -1) {
  const heading = page.getByRole('heading', { level: 1 })
  let previous = ''
  for (let i = 0; i < count; i++) {
    if (previous) await expect(heading).not.toHaveText(previous)
    await expect(page.getByText(new RegExp(`player ${i + 1} of ${count}$`, 'i'))).toBeVisible()
    const name = (await heading.textContent())!.trim()
    if (i === unseenAt) {
      await page.getByRole('button', { name: 'Didn’t see enough of this player' }).click()
    } else {
      for (const [s, skill] of ['Batting', 'Bowling', 'Fielding'].entries()) {
        const score = 5 + ((i + s) % 5)
        await page.getByRole('button', { name: `${skill} ${score}`, exact: true }).click()
      }
      await page.getByRole('button', { name: 'Next player ›' }).click()
    }
    previous = name
  }
}

/** Aman's row on the Rankings screen, by the match count it should show. */
function amanRow(page: Page, matches: number) {
  const count = `${matches} ${matches === 1 ? 'match' : 'matches'}`
  return page
    .getByRole('list', { name: 'Overall rankings' })
    .getByRole('link', { name: new RegExp(`^\\d+\\. Aman, .*, ${count}(,|$)`) })
}

test('E2E-01 full match: propose, join, teams, swap, start, undo, over, play again, rate, close, rankings', async ({
  browser,
}) => {
  // Two games, 21 rating cards through the UI and four signed-in phones.
  test.setTimeout(300_000)
  const pages = new Map<string, Page>()
  async function phone(b: Browser, name: string) {
    let page = pages.get(name)
    if (!page) {
      page = await b.newPage()
      await signIn(page, name)
      await expectHome(page, name)
      pages.set(name, page)
    }
    return page
  }

  try {
    // A clean start: nobody owes ratings from earlier specs, the rankings are revealed, and the
    // newest snapshot predates this match day.
    await sql(
      `insert into public.rating_progress (match_id, rater_id, ratee_id, unseen)
       select mp.match_id, mp.player_id, o.player_id, true
         from public.match_participants mp
         join public.matches m on m.id = mp.match_id and m.status in ('over', 'closed')
         join public.match_participants o
           on o.match_id = mp.match_id and o.player_id <> mp.player_id and o.left_at is null
        where mp.left_at is null
       on conflict do nothing`,
    )
    await sql(`update public.app_config set value = 'soft' where key = 'rating_gate'`)
    await sql(
      `update public.app_config set value = least(value::timestamptz, now() - interval '1 minute')::text
        where key = 'season0_reveal_at'`,
    )
    await sql('select private.reveal_season0()')
    await sql('select public.recompute_ratings()')
    const before = await latestMatchCount('Aman')

    // MR-12 / MR-01: Sachin proposes for now and is in.
    const sachin = await phone(browser, 'Sachin')
    await sachin.goto('/matches/new')
    await expect(sachin.getByRole('heading', { level: 1, name: 'Propose a match' })).toBeVisible()
    await sachin.getByRole('button', { name: 'Now' }).click()
    await sachin.getByLabel('Venue').fill(VENUE)
    await sachin.getByRole('button', { name: 'Propose and join' }).click()
    await expect(sachin.getByText('Sachin (you)')).toBeVisible()
    const game1 = sachin.url().split('/').pop()!

    // Six join as test data, the seventh (Aman) from his phone: 8 in.
    await sql(
      `insert into public.match_participants (match_id, player_id)
       select $1, id from public.players where display_name = any($2)`,
      [game1, IN_GAME.filter((n) => n !== 'Sachin' && n !== 'Aman')],
    )
    const aman = await phone(browser, 'Aman')
    await aman.goto(`/matches/${game1}`)
    await aman.getByRole('button', { name: 'I’m in' }).click()
    // Task 48 copy pass: no "Enough to make teams" line; the 6th ball lights and Make teams wakes.
    await expect(aman.getByRole('img', { name: '6 of 6 needed' })).toBeVisible()
    await expect(aman.getByRole('button', { name: 'Make teams' })).toBeEnabled()
    // Task 47: Make teams opens the captains step; with ratings on its button makes balanced teams.
    await aman.getByRole('button', { name: 'Make teams' }).click()
    await expect(aman.getByRole('heading', { level: 1, name: 'Captains' })).toBeVisible()
    await aman.getByRole('button', { name: 'Make teams' }).click()
    await expect(aman.getByRole('heading', { level: 1, name: 'Teams are set' })).toBeVisible()

    // SWAP-01: Swap Players from Sachin's phone, one from each side.
    await sachin.reload()
    const teams = () =>
      sql(
        `select player_id, team from public.match_participants where match_id = $1 order by player_id`,
        [game1],
      )
    const split = (await teams()).rows
    await sachin.getByRole('button', { name: 'Swap Players' }).click()
    await sachin.locator('[data-team="A"] button[aria-pressed]').first().click()
    await sachin.locator('[data-team="B"] button[aria-pressed]').first().click()
    await expect
      .poll(async () => (await teams()).rows.filter((r, i) => r.team !== split[i].team).length)
      .toBe(2)
    await sachin.getByRole('button', { name: 'Done swapping' }).click()

    // LIFE-19 / LIFE-03: start with a confirm, undo, start again.
    const start = async (page: Page) => {
      await page.getByRole('button', { name: 'Start match' }).click()
      // Task 47: Start match asks once, in a sheet.
      const sheet = page.getByRole('dialog', { name: 'Start the match?' })
      await expect(sheet.getByText(/^\d v \d\. Teams lock after this\.$/)).toBeVisible()
      await sheet.getByRole('button', { name: 'Start', exact: true }).click()
    }
    await start(sachin)
    await sachin.getByRole('button', { name: /^Undo start · / }).click()
    await expect(sachin.getByRole('button', { name: 'Start match' })).toBeVisible()
    await start(sachin)
    await expect(sachin.getByRole('button', { name: 'End match' })).toBeVisible()

    // LIFE-05: a player who isn't a captain marks it over.
    const { rows: caps } = await sql(
      `select p.display_name from public.matches m
         join public.players p on p.id in (m.captain_a, m.captain_b) where m.id = $1`,
      [game1],
    )
    const captains = caps.map((r) => r.display_name as string)
    const ender = await phone(
      browser,
      IN_GAME.find((n) => n !== 'Rohan' && !captains.includes(n))!,
    )
    await ender.goto(`/matches/${game1}`)
    await ender.getByRole('button', { name: 'End match' }).click()
    await ender
      .getByRole('group', { name: 'End the match' })
      .getByRole('button', { name: 'End match' })
      .click()
    await expect(ender.getByRole('link', { name: /Rate your teammates/ })).toBeVisible()

    // LIFE-18: Play again with the same sides, start, over.
    await ender.getByRole('button', { name: 'Same teams' }).click()
    await expect(ender.getByText('Match 2 today')).toBeVisible()
    const game2 = ender.url().split('/').pop()!
    expect(game2).not.toBe(game1)
    await start(ender)
    await ender.getByRole('button', { name: 'End match' }).click()
    await ender
      .getByRole('group', { name: 'End the match' })
      .getByRole('button', { name: 'End match' })
      .click()
    await expect(ender.getByRole('link', { name: /Rate your teammates/ })).toBeVisible()

    // RATE-28: Sachin rates both games in order, skipping one teammate as unseen.
    await sachin.goto('/rate')
    await expect(sachin.getByText('Match 1 of 2 · player 1 of 7')).toBeVisible()
    await rateQueue(sachin, 7, 2)
    await expect(sachin.getByRole('heading', { level: 1, name: 'Match rated' })).toBeVisible()
    await sachin.getByRole('button', { name: 'Next match ›' }).click()
    await expect(sachin.getByText('Match 2 of 2 · player 1 of 7')).toBeVisible()
    await rateQueue(sachin, 7)
    await expect(
      sachin.getByRole('heading', { level: 1, name: 'Latest rankings unlocked' }),
    ).toBeVisible()

    // The others rate as test data; Rohan rates game 1 only.
    await rateBySql(
      [game1, game2],
      IN_GAME.filter((n) => n !== 'Sachin' && n !== 'Rohan'),
    )
    await rateBySql([game1], ['Rohan'])

    // The day closes 48 hours after the last game (tick() via test-only SQL).
    await sql(
      `update public.matches set over_at = now() - interval '49 hours' where id = any($1)`,
      [[game1, game2]],
    )
    await sql('select public.tick()')
    const { rows: closed } = await sql(
      `select count(*)::int as n from public.matches where id = any($1) and status = 'closed'`,
      [[game1, game2]],
    )
    expect(closed[0].n).toBe(2)
    const after = await latestMatchCount('Aman')
    expect(after).toBe(before + 2)

    // Tomorrow's match: Rohan still owes game 2.
    const { rows: next } = await sql(
      `insert into public.matches (proposed_by, starts_at, venue)
       select id, now() + interval '1 day', $1 from public.players where display_name = 'Kabir'
       returning id`,
      [NEXT_VENUE],
    )
    const nextId: string = next[0].id
    await sql(
      `insert into public.match_participants (match_id, player_id)
       select $1, id from public.players where display_name = any($2)`,
      [nextId, NEXT_DAY],
    )

    // RATE-16: I'm in sends Rohan to Rate first; he joins now and rates later.
    const rohan = await phone(browser, 'Rohan')
    const banner = 'Rate your last match to see the latest rankings ›'
    // v3: Home shows it as a card; Rankings and Me keep the one-line banner.
    await expect(rohan.getByRole('link', { name: /^Rate your last match/ })).toBeVisible()
    await rohan.goto(`/matches/${nextId}`)
    await rohan.getByRole('button', { name: 'I’m in' }).click()
    await expect(rohan.getByRole('button', { name: 'Join now, rate later' })).toBeVisible()
    await rohan.getByRole('button', { name: 'Join now, rate later' }).click()
    await expect(rohan.getByText('Rohan (you)')).toBeVisible()

    // A player who owes ratings is never a suggested captain.
    const { rows: pairs } = await sql(
      'select captain_a, captain_b from private.captain_pairs($1)',
      [nextId],
    )
    expect(pairs.length).toBeGreaterThan(0)
    const rohanId = await idOf('Rohan')
    expect(pairs.flatMap((p) => [p.captain_a, p.captain_b])).not.toContain(rohanId)

    // RATE-21: Rohan sees the rankings from before this match day; Sachin sees the new ones.
    await rohan.goto('/rankings')
    await expect(rohan.getByRole('link', { name: banner })).toBeVisible()
    await expect(amanRow(rohan, before)).toBeVisible()
    await sachin.goto('/rankings')
    await expect(amanRow(sachin, after)).toBeVisible()
    await expect(sachin.getByRole('link', { name: banner })).toHaveCount(0)

    // Rohan finishes game 2 and the latest rankings unlock.
    await rohan.goto('/rate')
    await rateQueue(rohan, 7)
    await expect(
      rohan.getByRole('heading', { level: 1, name: 'Latest rankings unlocked' }),
    ).toBeVisible()
    await rohan.getByRole('button', { name: 'See the rankings ›' }).click()
    await expect(amanRow(rohan, after)).toBeVisible()
    await expect(rohan.getByRole('link', { name: banner })).toHaveCount(0)
  } finally {
    await sql('delete from public.matches where venue = any($1)', [[VENUE, NEXT_VENUE]])
    await sql('select public.recompute_ratings()')
  }
})
