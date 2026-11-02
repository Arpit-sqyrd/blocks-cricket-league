// "% even" on the Teams screen (docs/PLAN.md → Conventions → Numbers): the gap is the sum over
// the three skills of the difference in team averages. get_team_balance computes the same server
// side with app_config.evenness_k; this helper is for the trade preview display.
export function evenness(gap: number, k = 15): number {
  return Math.max(0, Math.round(100 - k * gap))
}
