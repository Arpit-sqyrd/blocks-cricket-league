import { useState } from 'react'
import { useMe } from '../auth/session.ts'
import { AccountSheet } from '../components/AccountSheet.tsx'
import styles from './Home.module.css'

// Header from design-reference/Main.dc.html. The match cards arrive in Task 13.
export default function Home() {
  const { data: me } = useMe()
  const [sheetOpen, setSheetOpen] = useState(false)
  if (!me) return null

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
      <p className={styles.note}>Coming in Task 13.</p>
      <AccountSheet me={me} open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </section>
  )
}
