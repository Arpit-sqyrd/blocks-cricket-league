// The tier colour of a player card (docs/PLAN.md → "Visual system"): bronze below 6, silver
// from 6 to below 7.5, gold from 7.5. Unrated players have no tier.

export type Tier = 'bronze' | 'silver' | 'gold'

export function tierOf(overall: number | null | undefined): Tier | null {
  if (overall === null || overall === undefined) return null
  if (overall >= 7.5) return 'gold'
  if (overall >= 6) return 'silver'
  return 'bronze'
}
