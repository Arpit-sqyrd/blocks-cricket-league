// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { meQuery, type Me } from '../auth/session.ts'
import { ratingsOnly } from './RatingsOnly.tsx'

const me = (on: boolean): Me => ({
  id: 'p1',
  name: 'Sachin',
  isAdmin: false,
  config: { season0_reveal_at: null, min_players: 6, ratings_enabled: on },
})

const Rankings = ratingsOnly(() => <p>Rankings screen</p>)

function renderAt(on: boolean) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(meQuery.queryKey, me(on))
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/rankings']}>
        <Routes>
          <Route path="/rankings" element={<Rankings />} />
          <Route path="/" element={<p>Home screen</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(cleanup)

describe('rating screens', () => {
  it('OFF-07 with ratings off, /rankings, /rate and /season0 go to Home', async () => {
    renderAt(false)
    expect(await screen.findByText('Home screen')).toBeTruthy()
    expect(screen.queryByText('Rankings screen')).toBeNull()
  })

  it('OFF-07 with ratings on, the screen shows', () => {
    renderAt(true)
    expect(screen.getByText('Rankings screen')).toBeTruthy()
  })
})
