import type { ReactNode } from 'react'
import { Link } from 'react-router'
import ui from '../styles/ui.module.css'
import { Icon } from './Icon.tsx'
import styles from './TitleBar.module.css'

// The bar at the top of every screen below Home (ground-v3.html, fix 6 and 31): a 44×44 back
// button named for where it goes, an optional centred title, and an optional action on the right.
export function TitleBar({
  back,
  backLabel,
  title,
  right,
}: {
  /** Where back goes. */
  back: string
  /** Its accessible name ("Back to Home"). */
  backLabel: string
  title?: ReactNode
  right?: ReactNode
}) {
  return (
    <div className={styles.bar}>
      <Link to={back} className={ui.iconBtn} aria-label={backLabel}>
        <Icon name="back" />
      </Link>
      <div className={styles.middle}>{title}</div>
      <div className={styles.right}>{right}</div>
    </div>
  )
}
