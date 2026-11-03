// Display names for sign-up (docs/PLAN.md → Screens → Sign in).

/** Same rule as private.clean_name: 2–20 letters, spaces, dots, apostrophes and hyphens. */
export function cleanName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ')
  return /^\p{L}[\p{L} .'-]*$/u.test(name) && name.length >= 2 && name.length <= 20 ? name : null
}
