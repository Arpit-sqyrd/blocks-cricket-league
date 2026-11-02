// Display formats from docs/PLAN.md → Conventions. Times render in the device time zone;
// tests pass one explicitly.

/** "Sat, 7 Nov" */
export function formatDate(value: string | Date, timeZone?: string): string {
  return formatDateTime(value, timeZone).split(' · ')[0]
}

/** Ratings show one decimal; unrated shows "—". */
export const formatScore = (value: number | null | undefined) =>
  value === null || value === undefined ? '—' : Number(value).toFixed(1)

/** "Sat, 7 Nov · 7:00 AM" */
export function formatDateTime(value: string | Date, timeZone?: string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date)
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
  return `${part({ weekday: 'short' })}, ${part({ day: 'numeric' })} ${part({ month: 'short' })} · ${time}`
}

/** "in 3 days" / "in 5 hours" / "in a few minutes" */
export function untilText(target: Date, now = new Date()) {
  const hours = (target.getTime() - now.getTime()) / 36e5
  if (hours >= 48) return `in ${Math.floor(hours / 24)} days`
  if (hours >= 2) return `in ${Math.floor(hours)} hours`
  return 'in a few minutes'
}
