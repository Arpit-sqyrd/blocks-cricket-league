import { formatScore } from '../lib/format.ts'
import { tierOf } from '../lib/tier.ts'
import { Avatar } from './Avatar.tsx'
import styles from './PlayerCard.module.css'

// The player card (docs/PLAN.md → "Visual system"), EA FC style: a big overall in the tier
// colour, rank, and BAT / BOWL / FIELD. Only values that are already public on the leaderboard.

type Ratings = {
  overall: number | null
  bat: number | null
  bowl: number | null
  field: number | null
  rank: number | null
}

const SKILLS = [
  { key: 'bat', label: 'BAT' },
  { key: 'bowl', label: 'BOWL' },
  { key: 'field', label: 'FIELD' },
] as const

export function PlayerCard(props: {
  id: string
  name: string
  ratings: Ratings | null
  /** Change since the last snapshot, per skill (Profile only). */
  delta?: { bat: number | null; bowl: number | null; field: number | null }
  caption?: string
  /** Profile makes the name its page heading. */
  heading?: boolean
}) {
  const { id, name, ratings, delta, caption, heading } = props
  const Name = heading ? 'h1' : 'p'
  const tier = tierOf(ratings?.overall)
  return (
    <div className={`${styles.card} ${tier ? styles[tier] : styles.unrated}`}>
      <div className={styles.top}>
        <span className={styles.overall}>
          <span className={styles.overallValue}>{formatScore(ratings?.overall)}</span>
          <span className={styles.overallLabel}>OVR</span>
        </span>
        <Avatar id={id} name={name} size={64} />
        <span className={styles.rank}>
          {ratings?.rank != null ? `#${ratings.rank}` : '—'}
          <span className={styles.overallLabel}>RANK</span>
        </span>
      </div>
      <Name className={styles.name}>{name}</Name>
      {caption && <p className={styles.caption}>{caption}</p>}
      <div className={styles.skills}>
        {SKILLS.map(({ key, label }) => {
          const d = delta?.[key] ?? null
          return (
            <span key={key} className={styles.skill}>
              <span className={styles.skillValue}>{formatScore(ratings?.[key])}</span>
              <span className={styles.skillLabel}>{label}</span>
              {d !== null && Math.abs(d) >= 0.05 && (
                <span className={d > 0 ? styles.up : styles.down}>
                  {d > 0 ? '▲' : '▼'} {Math.abs(d).toFixed(1)}
                </span>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}
