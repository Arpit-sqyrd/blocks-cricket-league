import { NavLink } from 'react-router'
import { useRatingsOn } from '../auth/session.ts'
import { Icon, type IconName } from './Icon.tsx'
import styles from './BottomNav.module.css'

type NavItem = { to: string; label: string; icon: IconName; end?: boolean }

// The tab bar (ground-v3.html, fix 15): an icon over a label on every tab, all the same height,
// the current tab gold.
const ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/rankings', label: 'Rankings', icon: 'trophy' },
  { to: '/me', label: 'Me', icon: 'user' },
]

export function BottomNav() {
  // Phase 6g: while ratings are off there are no Rankings, so the bar is Home · Me.
  const ratingsOn = useRatingsOn()
  const items = ratingsOn ? ITEMS : ITEMS.filter((item) => item.to !== '/rankings')
  return (
    <nav className={styles.nav} aria-label="Main">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => (isActive ? `${styles.item} ${styles.active}` : styles.item)}
        >
          <Icon name={item.icon} size={24} />
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}
