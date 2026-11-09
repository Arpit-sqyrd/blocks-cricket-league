import { useEffect, useRef, useState } from 'react'
import { enablePush, markAlertsOffered } from '../lib/push.ts'
import styles from './Sheet.module.css'
import { closeOnBackdrop } from './sheet.ts'

// The one-time "Turn on match alerts?" sheet after a player's first join (UX-06).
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
      else
        setNote(
          'Notifications are blocked. Allow them in your browser settings, then turn alerts on under Me.',
        )
    } catch {
      setNote('Couldn’t turn on match alerts. Try again under Me.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={ref}
      className={styles.sheet}
      aria-labelledby="alerts-prompt"
      onClose={onClose}
      onClick={closeOnBackdrop}
    >
      <h2 id="alerts-prompt" className={styles.title}>
        Turn on match alerts?
      </h2>
      <p className={styles.hint}>
        Hear when a match is proposed, when teams are out, and when it’s time to rate. Change it any
        time under Me.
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
