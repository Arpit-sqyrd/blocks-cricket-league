import type { Balance, SkillTriple } from '../lib/api.ts'
import { formatScore } from '../lib/format.ts'
import styles from './BalanceMeter.module.css'

// Team averages only (docs/PLAN.md → Match screen): % even, then each skill's split between the
// sides. Uneven sides read "6 v 5". Never individual ratings.

const SKILLS: { key: keyof SkillTriple; label: string }[] = [
  { key: 'bat', label: 'Bat' },
  { key: 'bowl', label: 'Bowl' },
  { key: 'field', label: 'Field' },
]

export function BalanceMeter(props: {
  balance: Balance | undefined
  sizeA: number
  sizeB: number
}) {
  const { balance, sizeA, sizeB } = props
  const even = balance?.evenness ?? null
  return (
    <div className={styles.meter}>
      <div className={styles.head}>
        <span className={styles.label}>Balance</span>
        <span className={styles.sizes}>
          {sizeA} v {sizeB}
        </span>
        <span className={styles.even} aria-live="polite">
          {even !== null ? `${even}% even` : '—'}
        </span>
      </div>
      <div
        className={styles.track}
        role="meter"
        aria-label="How even the teams are"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={even ?? 0}
      >
        <span className={styles.fill} style={{ width: `${even ?? 0}%` }} />
      </div>
      {SKILLS.map(({ key, label }) => {
        const a = balance?.a[key] ?? null
        const b = balance?.b[key] ?? null
        const share = a !== null && b !== null && a + b > 0 ? (a / (a + b)) * 100 : 50
        return (
          <div key={key} className={styles.row}>
            <span className={styles.value}>{formatScore(a)}</span>
            <span className={styles.mid}>
              <span className={styles.skill}>{label}</span>
              <span className={styles.split} aria-hidden="true">
                <span className={styles.splitA} style={{ width: `${share}%` }} />
              </span>
            </span>
            <span className={styles.value}>{formatScore(b)}</span>
          </div>
        )
      })}
    </div>
  )
}
