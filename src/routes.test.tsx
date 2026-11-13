import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { meQuery, type Me } from './auth/session.ts'
import { routes } from './routes.tsx'

const SACHIN: Me = {
  id: 'p1',
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 10 },
}

// The session is seeded into the cache, so rendering never touches Supabase. Most screens load on
// first use (routes.tsx), so the router is given time to load the screen before rendering.
async function render(path: string, me: Me | null = SACHIN) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(meQuery.queryKey, me)
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  await new Promise<void>((resolve) => {
    if (router.state.initialized) return resolve()
    router.subscribe((state) => state.initialized && resolve())
  })
  return renderToString(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const NAV = 'aria-label="Main"'

describe('app shell', () => {
  it.each([
    ['/', 'Office Cricket League'],
    ['/matches/new', 'Propose a match'],
    ['/rankings', 'Rankings'],
    ['/me', 'Sachin'],
  ])('shows the bottom nav on %s', async (path, title) => {
    const html = await render(path)
    expect(html).toContain(title)
    expect(html).toContain(NAV)
  })

  it.each([
    ['/season0', 'Season 0'],
    ['/rate', 'Rate a player'],
  ])('hides the bottom nav on %s', async (path, title) => {
    const html = await render(path)
    expect(html).toContain(title)
    expect(html).not.toContain(NAV)
  })

  it('AUTH-01 shows Sign in without the nav when no player is claimed', async () => {
    const html = await render('/sign-in', null)
    expect(html).toContain('Sign in')
    expect(html).not.toContain(NAV)
  })

  it('AUTH-06 an unclaimed session sees no app screen', async () => {
    const html = await render('/rankings', null)
    expect(html).not.toContain('Rankings')
    expect(html).not.toContain(NAV)
  })

  it('UX-07 the bottom bar is Home, Rankings, Me', async () => {
    const nav = (await render('/')).split(NAV)[1]
    const links = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
    expect(links).toEqual(['/', '/rankings', '/me'])
  })

  it('OFF-07 with ratings off the bottom bar is Home, Me', async () => {
    const off: Me = { ...SACHIN, config: { ...SACHIN.config, ratings_enabled: false } }
    const nav = (await render('/', off)).split(NAV)[1]
    const links = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
    expect(links).toEqual(['/', '/me'])
  })

  it('marks only the current tab active', async () => {
    const html = await render('/rankings')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0]).toContain('href="/rankings"')
  })
})
