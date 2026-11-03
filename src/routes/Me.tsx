import { useState } from 'react'
import { Link } from 'react-router'
import { useIdentity, useMe } from '../auth/session.ts'
import { MatchAlerts } from '../components/MatchAlerts.tsx'
import sheet from '../components/Sheet.module.css'
import Profile from './Profile.tsx'
import styles from './Me.module.css'

// Me (docs/PLAN.md → Screens → Me): your profile, then Settings: Match alerts, Admin (admins
// only) and Sign out. Replaces the avatar's account sheet.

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
      setMessage("Couldn't reach the server. Try again.")
      setBusy(false)
    }
  }

  return (
    <>
      <Profile />
      <section className={styles.settings} aria-labelledby="settings-title">
        <h2 id="settings-title" className={styles.h2}>
          Settings
        </h2>
        <MatchAlerts />
        {me?.isAdmin && (
          <Link to="/admin" className={sheet.admin}>
            Admin · requests and players ›
          </Link>
        )}
        <p className={sheet.message} role="alert">
          {message}
        </p>
        <button type="button" className={sheet.signOut} disabled={busy} onClick={signOut}>
          Sign out
        </button>
      </section>
    </>
  )
}
