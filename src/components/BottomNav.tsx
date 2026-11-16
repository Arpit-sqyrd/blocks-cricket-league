import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import { useRatingsOn } from '../auth/session.ts'
import styles from './BottomNav.module.css'

type NavItem = { to: string; label: string; icon: ReactNode; end?: boolean }

// Icons are the mockup's own SVGs (design-reference/Main.dc.html).
const ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'Home',
    end: true,
    icon: <path d="M4 11l8-7 8 7v9h-5v-6h-6v6H4z" strokeLinejoin="round" />,
  },
  {
    to: '/rankings',
    label: 'Rankings',
    icon: (
      <path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v2a3 3 0 0 0 3 3M16 6h3v2a3 3 0 0 1-3 3M12 13v4M8 20h8" />
    ),
  },
  {
    to: '/me',
    label: 'Me',
    icon: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c0-4 4-6 8-6s8 2 8 6" />
      </>
    ),
  },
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
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {item.icon}
          </svg>
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}
