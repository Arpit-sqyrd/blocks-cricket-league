import styles from './Skeleton.module.css'

// A placeholder card while a section loads (docs/PLAN.md → Home: "per-card skeletons"). Hidden
// from screen readers; the section's own status text says what is loading.
export function Skeleton({ height = 96 }: { height?: number }) {
  return <div className={styles.card} style={{ height }} aria-hidden="true" />
}
