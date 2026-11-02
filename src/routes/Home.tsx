import { useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session.ts'
import { AccountSheet } from '../components/AccountSheet.tsx'
import { formatDateTime } from '../lib/format.ts'
import styles from './Home.module.css'

// Header from design-reference/Main.dc.html. Before the reveal, Season 0 is the primary action
// (docs/PLAN.md → First 5 seconds). The match cards arrive in Task 13.
export default function Home() {
  const { data: me } = useMe()
  const [sheetOpen, setSheetOpen] = useState(false)
  if (!me) return null
  const revealAt = me.config.season0_reveal_at
  const season0Open = revealAt !== null && new Date(revealAt) > new Date()

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <div className={styles.greeting}>
          <span className={styles.eyebrow}>OFFICE CRICKET LEAGUE</span>
          <h1 className={styles.title}>Hi, {me.name}</h1>
        </div>
        <button
          type="button"
          className={styles.avatar}
          aria-label="Account"
          aria-haspopup="dialog"
          onClick={() => setSheetOpen(true)}
        >
          {me.name.charAt(0).toUpperCase()}
        </button>
      </header>
      {season0Open && (
        <Link to="/season0" className={styles.primary}>
          <span className={styles.primaryEyebrow}>SEASON 0</span>
          <span className={styles.primaryTitle}>Rate 3 skills ›</span>
          <span className={styles.primarySub}>Rankings reveal {formatDateTime(revealAt)}</span>
        </Link>
      )}
      <p className={styles.note}>Coming in Task 13.</p>
      <AccountSheet me={me} open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </section>
  )
}
