import { useState } from 'react'
import { Link } from 'react-router'
import { ratingsOn, useIdentity, useMe } from '../auth/session.ts'
import { Icon } from '../components/Icon.tsx'
import { MatchAlerts } from '../components/MatchAlerts.tsx'
import { ProfileSheet } from '../components/ProfileSheet.tsx'
import sheet from '../components/Sheet.module.css'
import { OFFLINE_ERROR } from '../lib/errors.ts'
import ui from '../styles/ui.module.css'
import PlayerStats from './PlayerStats.tsx'
import Profile from './Profile.tsx'
import styles from './Me.module.css'

// Me (docs/PLAN.md → Screens → Me; Task 48): your profile (your stats while ratings are off,
// Phase 6g), whose card opens Your profile (photo, name, player or spectator), then Settings with
// only Match alerts and Sign out, plus the Admin link for admins.

export default function Me() {
  const { data: me } = useMe()
  const identity = useIdentity()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const ratings = ratingsOn(me)

  async function signOut() {
    setBusy(true)
    setMessage(null)
    try {
      await identity.signOut()
    } catch {
      setMessage(OFFLINE_ERROR)
      setBusy(false)
    }
  }

  return (
    <>
      {ratings ? (
        <Profile />
      ) : (
        me && <PlayerStats playerId={me.id} onEdit={() => setEditing(true)} />
      )}
      <section className={styles.settings} aria-labelledby="settings-title">
        <h2 id="settings-title" className={styles.h2}>
          Settings
        </h2>
        {/* The rating Profile has no card to tap, so it gets a row here instead. */}
        {ratings && (
          <button type="button" className={sheet.player} onClick={() => setEditing(true)}>
            Your profile
          </button>
        )}
        <MatchAlerts />
      </section>
      {me?.isAdmin && (
        <section className={styles.settings} aria-labelledby="admin-title">
          <h2 id="admin-title" className={styles.h2}>
            Admin
          </h2>
          <Link to="/admin" className={styles.admin}>
            <span className={ui.grow}>Requests and players</span>
            <Icon name="chevron" size={16} className={ui.chev} />
          </Link>
        </section>
      )}
      <section className={`${styles.settings} ${styles.account}`} aria-label="Account">
        <p className={sheet.message} role="alert">
          {message}
        </p>
        <button type="button" className={styles.signOut} disabled={busy} onClick={signOut}>
          Sign out
        </button>
      </section>
      <ProfileSheet open={editing} onClose={() => setEditing(false)} />
    </>
  )
}
