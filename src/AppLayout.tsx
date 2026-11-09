import { Navigate, Outlet, useLocation, useMatches } from 'react-router'
import { useMe } from './auth/session.ts'
import { BottomNav } from './components/BottomNav.tsx'
import styles from './AppLayout.module.css'

export type RouteHandle = { hideNav?: boolean }

// One centred column (max 480px). Focused flows (sign in, Season 0, Rate) set
// `handle.hideNav` on their route so the bottom nav stays out of the way.
// Also the sign-in gate: no claimed player → Sign in; signed in → never Sign in.
export function AppLayout() {
  const me = useMe()
  const { pathname } = useLocation()
  const hideNav = useMatches().some((m) => (m.handle as RouteHandle | undefined)?.hideNav)
  const onSignIn = pathname === '/sign-in'

  let content
  if (me.isPending) {
    content = (
      <p className={styles.status} role="status">
        Loading…
      </p>
    )
  } else if (me.isError) {
    content = (
      <div className={styles.status}>
        <p role="alert">No connection. Check your signal and try again.</p>
        <button type="button" className={styles.retry} onClick={() => me.refetch()}>
          Try again
        </button>
      </div>
    )
  } else if (!me.data && !onSignIn) {
    content = <Navigate to="/sign-in" replace />
  } else if (me.data && onSignIn) {
    content = <Navigate to="/" replace />
  } else {
    content = <Outlet />
  }

  return (
    <div className={styles.column}>
      <main className={styles.main}>{content}</main>
      {me.data && !hideNav && <BottomNav />}
    </div>
  )
}
