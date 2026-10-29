import { Outlet, useMatches } from 'react-router'
import { BottomNav } from './components/BottomNav.tsx'
import styles from './AppLayout.module.css'

export type RouteHandle = { hideNav?: boolean }

// One centred column (max 480px). Focused flows (sign in, Season 0, Rate, Captains) set
// `handle.hideNav` on their route so the bottom nav stays out of the way.
export function AppLayout() {
  const hideNav = useMatches().some((m) => (m.handle as RouteHandle | undefined)?.hideNav)
  return (
    <div className={styles.column}>
      <main className={styles.main}>
        <Outlet />
      </main>
      {!hideNav && <BottomNav />}
    </div>
  )
}
