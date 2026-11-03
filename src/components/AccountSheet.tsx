import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { claimErrorMessage } from '../auth/messages.ts'
import { playersQuery, useIdentity, type Me } from '../auth/session.ts'
import styles from './AccountSheet.module.css'
import { MatchAlerts } from './MatchAlerts.tsx'

type Props = { me: Me; open: boolean; onClose: () => void }

// Opened from the avatar. Always offers Sign out; in test mode it also lists every player so one
// tester can act as anyone (docs/PLAN.md → Sign in, "Switch player").
export function AccountSheet({ me, open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const identity = useIdentity()
  const testMode = me.config.test_mode
  const players = useQuery({ ...playersQuery, enabled: open && testMode })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  async function run(action: () => Promise<string | null>) {
    setBusy(true)
    setMessage(null)
    try {
      const error = await action()
      if (error) setMessage(error)
    } catch {
      setMessage("Couldn't reach the server. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const switchTo = (id: string) =>
    run(async () => {
      const result = await identity.switchTo(id)
      return claimErrorMessage(result) && "That player's PIN isn't 0000. Sign in from the list."
    })
  const signOut = () =>
    run(async () => {
      await identity.signOut()
      return null
    })

  return (
    <dialog ref={ref} className={styles.sheet} aria-labelledby="account-title" onClose={onClose}>
      <h2 id="account-title" className={styles.title}>
        Signed in as {me.name}
      </h2>

      {open && <MatchAlerts />}

      {me.isAdmin && (
        <Link to="/admin" className={styles.admin} onClick={onClose}>
          Admin · requests and players ›
        </Link>
      )}

      {testMode && (
        <section className={styles.section} aria-labelledby="switch-title">
          <h3 id="switch-title" className={styles.heading}>
            Switch player
          </h3>
          <p className={styles.hint}>Test mode · every player's PIN is 0000</p>
          {players.isPending && <p className={styles.hint}>Loading players…</p>}
          <ul className={styles.list}>
            {players.data
              ?.filter((p) => p.id !== me.id)
              .map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={styles.player}
                    disabled={busy}
                    onClick={() => switchTo(p.id)}
                  >
                    {p.display_name}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      )}

      <p className={styles.message} role="alert">
        {message}
      </p>
      <div className={styles.actions}>
        <button type="button" className={styles.signOut} disabled={busy} onClick={signOut}>
          Sign out
        </button>
        <button type="button" className={styles.close} onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  )
}
