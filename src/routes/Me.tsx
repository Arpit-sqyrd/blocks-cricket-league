import { useState } from 'react'
import { Link } from 'react-router'
import { ratingsOn, useIdentity, useMe } from '../auth/session.ts'
import { MatchAlerts } from '../components/MatchAlerts.tsx'
import { Icon } from '../components/Icon.tsx'
import sheet from '../components/Sheet.module.css'
import ui from '../styles/ui.module.css'
import PlayerStats from './PlayerStats.tsx'
import Profile from './Profile.tsx'
import styles from './Me.module.css'

// Me (docs/PLAN.md → Screens → Me): your profile (your stats while ratings are off, Phase 6g),
// then Settings (Match alerts), a separate
// Admin section (admins only) and Sign out. Replaces the avatar's account sheet.

export default function Me() {
  const { data: me } = useMe()
  const identity = useIdentity()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function signOut() {
    setBusy(true)
    setMessage(null)
    try {
      await identity.signOut()
    } catch {
      setMessage('No connection. Check your signal and try again.')
      setBusy(false)
    }
  }

  return (
    <>
      {ratingsOn(me) ? <Profile /> : me && <PlayerStats playerId={me.id} />}
      <section className={styles.settings} aria-labelledby="settings-title">
        <h2 id="settings-title" className={styles.h2}>
          Settings
        </h2>
        <MatchAlerts />
      </section>
      {me?.isAdmin && (
        <section className={styles.settings} aria-labelledby="admin-title">
          <h2 id="admin-title" className={styles.h2}>
            Admin
          </h2>
          <Link to="/admin" className={styles.admin}>
            <span className={ui.grow}>Join requests and players</span>
            <Icon name="chevron" size={16} className={ui.chev} />
          </Link>
        </section>
      )}
      <section className={styles.settings} aria-label="Account">
        <p className={sheet.message} role="alert">
          {message}
        </p>
        <button type="button" className={styles.signOut} disabled={busy} onClick={signOut}>
          Sign out
        </button>
      </section>
    </>
  )
}
