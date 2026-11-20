import type { ReactNode } from 'react'
import styles from './Ground.module.css'

// "The Ground" (design-reference/the-ground.html): the box-cricket court seen from above, with
// players as counters. Courts are decoration plus the players on them; every word on the grass sits
// on a solid label (Tag) so it reads outdoors. Counters' initials are hidden from screen readers:
// the visible name is what a button or link is called.

export type Side = 'A' | 'B'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 1)
  return letters.toUpperCase()
}

/** A court: grass, chalk boundary, an optional clay pitch in the middle and halfway line. */
export function Court({
  children,
  pitch = false,
  halves = false,
  compact = false,
  className,
}: {
  children?: ReactNode
  pitch?: boolean
  halves?: boolean
  compact?: boolean
  className?: string
}) {
  return (
    <div
      className={[
        styles.court,
        halves ? styles.halves : '',
        compact ? styles.compact : '',
        className ?? '',
      ].join(' ')}
    >
      {pitch && <span className={styles.pitch} aria-hidden="true" />}
      {children}
    </div>
  )
}

/** One half of a court: its team's label and players. `lit` glows it (whose pick, who won). */
export function Half({
  side,
  label,
  lit = false,
  dim = false,
  children,
}: {
  side: Side
  label?: ReactNode
  lit?: boolean
  dim?: boolean
  children?: ReactNode
}) {
  return (
    <div
      className={[
        styles.half,
        lit ? (side === 'A' ? styles.litA : styles.litB) : '',
        dim ? styles.dim : '',
      ].join(' ')}
    >
      {label}
      {children}
    </div>
  )
}

/** A dark label on the grass ("TEAM AMAN", "7 in"), in Bebas Neue. */
export function Tag({
  children,
  as: As = 'span',
  className,
}: {
  children: ReactNode
  as?: 'span' | 'h2' | 'p'
  className?: string
}) {
  return <As className={`${styles.tag} ${className ?? ''}`}>{children}</As>
}

/** A player counter: initials in a team-coloured disc, the name underneath. */
export function Counter({
  name,
  label,
  side = null,
  captain = false,
  me = false,
  size = 'm',
  showName = true,
  note,
  onStrike = false,
  photo = null,
}: {
  name: string
  /** The visible name, when it differs from `name` ("Sachin (you)"). */
  label?: string
  side?: Side | null
  captain?: boolean
  me?: boolean
  size?: 's' | 'm' | 'l'
  showName?: boolean
  /** Extra visible text under the name ("you", "24 (15)"). */
  note?: ReactNode
  /** The batter facing (a gold ball at the counter's foot). */
  onStrike?: boolean
  /** Task 48: the player's photo (avatarUrl); the initial shows when there's none. */
  photo?: string | null
}) {
  const disc = side === 'A' ? styles.a : side === 'B' ? styles.b : styles.n
  return (
    <span className={`${styles.counter} ${styles[size]}`}>
      <span className={`${styles.disc} ${disc} ${me ? styles.me : ''}`} aria-hidden="true">
        {photo ? (
          <span className={styles.photo}>
            <img src={photo} alt="" loading="lazy" decoding="async" />
          </span>
        ) : (
          initials(name)
        )}
        {captain && <span className={styles.c}>C</span>}
        {onStrike && <span className={styles.bat} />}
      </span>
      {showName && <span className={styles.name}>{label ?? name}</span>}
      {note && <span className={styles.note}>{note}</span>}
    </span>
  )
}

/** A row of counters that wraps, centred on its half. */
export function Counters({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className={styles.counters} aria-label={label}>
      {children}
    </ul>
  )
}

/** The floating dark bar at the top of a ground screen. */
export function TopPill({ children }: { children: ReactNode }) {
  return <div className={styles.pill}>{children}</div>
}
