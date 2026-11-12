// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Balance } from '../lib/api.ts'
import { BalanceMeter } from './BalanceMeter.tsx'

afterEach(cleanup)

// Each skill's bar is Team A's share of the two averages: over 50% leans to A, under to B.
const bars = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"] > span')].map((el) =>
    parseFloat(el.style.width),
  )

const balance: Balance = {
  a: { bat: 8.0, bowl: 6.0, field: 7.0 },
  b: { bat: 6.0, bowl: 8.0, field: 7.0 },
  gap: 0.5,
  evenness: 82,
}

describe('BalanceMeter', () => {
  it('BAL-09 shows % even from get_team_balance on the meter', () => {
    render(<BalanceMeter balance={balance} sizeA={4} sizeB={4} />)
    expect(screen.getByText('82% even')).toBeTruthy()
    expect(
      screen.getByRole('meter', { name: 'How even the teams are' }).getAttribute('aria-valuenow'),
    ).toBe('82')
  })

  it('BAL-09 each skill bar leans to the stronger side, level when equal', () => {
    const { container } = render(<BalanceMeter balance={balance} sizeA={4} sizeB={4} />)
    const [bat, bowl, field] = bars(container)
    expect(bat).toBeGreaterThan(50) // Team A bats better
    expect(bowl).toBeLessThan(50) // Team B bowls better
    expect(field).toBe(50)
    expect(screen.getAllByText('8.0')).toHaveLength(2) // A's bat, B's bowl
  })

  it('BAL-09 uneven sides read "6 v 5"', () => {
    render(<BalanceMeter balance={balance} sizeA={6} sizeB={5} />)
    expect(screen.getByText('6 v 5')).toBeTruthy()
  })

  it('BAL-09 no balance yet: a dash and level bars, never a broken number', () => {
    const { container } = render(<BalanceMeter balance={undefined} sizeA={3} sizeB={3} />)
    // The % even reads a dash, and so does every average (6 dashes in the rows).
    expect(screen.getAllByText('—')).toHaveLength(7)
    expect(bars(container)).toEqual([50, 50, 50])
  })
})
