import { useEffect, useRef, useState } from 'react'
import { enablePush, markAlertsOffered } from '../lib/push.ts'
import styles from './Sheet.module.css'

// The one-time "Get a nudge when teams are out?" sheet after a player's first join (UX-06).
// Either answer is remembered on this device; the setting itself lives under Me.

export function AlertsPrompt({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      markAlertsOffered()
      dialog.showModal()
    }
    if (!open && dialog.open) dialog.close()
  }, [open])

  async function turnOn() {
    setBusy(true)
    setNote(null)
    try {
      if (await enablePush()) onClose()
      else setNote('Notifications are blocked for this site. You can turn them on later under Me.')
    } catch {
      setNote("Couldn't turn on match alerts. Try again under Me.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className={styles.sheet} aria-labelledby="alerts-prompt" onClose={onClose}>
      <h2 id="alerts-prompt" className={styles.title}>
        Get a nudge when teams are out?
      </h2>
      <p className={styles.hint}>
        One alert when teams are made, one when a match you might join is proposed, and a reminder
        to rate after your last game. Change it any time under Me.
      </p>
      {note && <p className={styles.hint}>{note}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.close} disabled={busy} onClick={turnOn}>
          Turn on
        </button>
        <button type="button" className={styles.later} onClick={onClose}>
          Not now
        </button>
      </div>
    </dialog>
  )
}
