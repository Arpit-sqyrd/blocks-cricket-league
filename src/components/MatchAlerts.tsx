import { useEffect, useState } from 'react'
import { currentSubscription, disablePush, enablePush, pushSupported } from '../lib/push.ts'
import styles from './AccountSheet.module.css'

// Match alerts on this device (Task 20). Hidden where web push isn't available, e.g. iPhone
// Safari before the app is added to the Home Screen (the install sheet explains that).
export function MatchAlerts() {
  const supported = pushSupported()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (!supported) return
    let live = true
    currentSubscription()
      .then((sub) => live && setOn(!!sub))
      .catch(() => live && setOn(false))
    return () => {
      live = false
    }
  }, [supported])

  if (!supported) return null

  async function toggle() {
    setBusy(true)
    setNote(null)
    try {
      if (on) {
        await disablePush()
        setOn(false)
      } else if (await enablePush()) {
        setOn(true)
      } else {
        setNote('Notifications are blocked for this site. Allow them in your browser settings.')
      }
    } catch {
      setNote("Couldn't change match alerts. Try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={styles.section} aria-labelledby="alerts-title">
      <h3 id="alerts-title" className={styles.heading}>
        Match alerts
      </h3>
      <p className={styles.hint}>
        New matches, captain votes, trades and a reminder to rate after your last game.
      </p>
      <button
        type="button"
        className={styles.player}
        aria-pressed={!!on}
        disabled={busy || on === null}
        onClick={toggle}
      >
        {on ? 'On on this phone · turn off' : 'Turn on match alerts'}
      </button>
      {note && <p className={styles.hint}>{note}</p>}
    </section>
  )
}
