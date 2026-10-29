import { renderToString } from 'react-dom/server'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { routes } from './routes.tsx'

function render(path: string) {
  return renderToString(
    <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />,
  )
}

const NAV = 'aria-label="Main"'

describe('app shell', () => {
  it.each([
    ['/', 'Home'],
    ['/matches/new', 'Match request'],
    ['/teams', 'Teams'],
    ['/rankings', 'Rankings'],
    ['/me', 'Profile'],
  ])('shows the bottom nav on %s', (path, title) => {
    const html = render(path)
    expect(html).toContain(title)
    expect(html).toContain(NAV)
  })

  it.each([
    ['/sign-in', 'Sign in'],
    ['/season0', 'Season 0'],
    ['/rate', 'Rate a player'],
    ['/matches/abc/captains', 'Captain matchup vote'],
  ])('hides the bottom nav on %s', (path, title) => {
    const html = render(path)
    expect(html).toContain(title)
    expect(html).not.toContain(NAV)
  })

  it('marks only the current tab active', () => {
    const html = render('/rankings')
    expect(html.match(/aria-current="page"/g)).toHaveLength(1)
    expect(html.match(/<a[^>]*aria-current="page"[^>]*>/)?.[0]).toContain('href="/rankings"')
  })
})
