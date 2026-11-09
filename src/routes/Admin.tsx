import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate } from 'react-router'
import { adminRequestsQuery, useMe } from '../auth/session.ts'
import { api, type AdminPlayer } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime } from '../lib/format.ts'
import styles from './Admin.module.css'

// Admin (docs/PLAN.md → Screens): approve or reject join and PIN reset requests, make admins,
// remove and bring back players. People only: nothing here ever shows a rating. The database
// enforces every rule; this screen just asks.

const adminPlayersQuery = queryOptions({
  queryKey: ['admin', 'players'],
  queryFn: api.adminListPlayers,
})

export default function Admin() {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const requests = useQuery({ ...adminRequestsQuery, enabled: !!me?.isAdmin })
  const players = useQuery({ ...adminPlayersQuery, enabled: !!me?.isAdmin })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  if (!me?.isAdmin) return <Navigate to="/" replace />

  async function act(action: () => Promise<void>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    setMessage(null)
    try {
      await action()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
      await queryClient.invalidateQueries({ queryKey: ['admin'] })
      await queryClient.invalidateQueries({ queryKey: ['players'] })
    }
  }

  const joins = requests.data?.joins ?? []
  const resets = requests.data?.resets ?? []

  return (
    <section className={styles.screen}>
      <header>
        <h1 className={styles.title}>Admin</h1>
        <p className={styles.sub}>Let people in, reset PINs and manage players.</p>
      </header>
      <p className={styles.message} role="alert">
        {message}
      </p>

      <section aria-labelledby="joins-title" className={styles.section}>
        <h2 id="joins-title" className={styles.heading}>
          Waiting to join
        </h2>
        {requests.isError && <Retry onClick={() => requests.refetch()} />}
        {requests.isSuccess && joins.length === 0 && (
          <p className={styles.sub}>No one is waiting.</p>
        )}
        <ul className={styles.list}>
          {joins.map((r) => (
            <li key={r.id} className={styles.row}>
              <span className={styles.who}>
                <strong>{r.display_name}</strong>
                <small>{formatDateTime(r.created_at)}</small>
              </span>
              <span className={styles.buttons}>
                <button
                  type="button"
                  className={styles.approve}
                  disabled={busy}
                  aria-label={`Approve ${r.display_name}`}
                  onClick={() => act(() => api.adminDecideJoin(r.id, true))}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={styles.button}
                  disabled={busy}
                  aria-label={`Reject ${r.display_name}`}
                  onClick={() =>
                    act(
                      () => api.adminDecideJoin(r.id, false),
                      `Reject ${r.display_name}’s request? They’ll see “Not approved”.`,
                    )
                  }
                >
                  Reject
                </button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="resets-title" className={styles.section}>
        <h2 id="resets-title" className={styles.heading}>
          PIN resets
        </h2>
        {requests.isSuccess && resets.length === 0 && (
          <p className={styles.sub}>No PIN resets waiting.</p>
        )}
        {resets.length > 0 && (
          <p className={styles.sub}>Check with them that it’s really them before approving.</p>
        )}
        <ul className={styles.list}>
          {resets.map((r) => (
            <li key={r.id} className={styles.row}>
              <span className={styles.who}>
                <strong>{r.display_name}</strong>
                <small>{formatDateTime(r.created_at)}</small>
              </span>
              <span className={styles.buttons}>
                <button
                  type="button"
                  className={styles.approve}
                  disabled={busy}
                  aria-label={`Approve PIN reset for ${r.display_name}`}
                  onClick={() => act(() => api.adminDecideReset(r.id, true))}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={styles.button}
                  disabled={busy}
                  aria-label={`Reject PIN reset for ${r.display_name}`}
                  onClick={() => act(() => api.adminDecideReset(r.id, false))}
                >
                  Reject
                </button>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="players-title" className={styles.section}>
        <h2 id="players-title" className={styles.heading}>
          Players
        </h2>
        {players.isError && <Retry onClick={() => players.refetch()} />}
        <ul className={styles.list}>
          {(players.data ?? []).map((p) => (
            <PlayerRow key={p.id} player={p} isMe={p.id === me.id} busy={busy} act={act} />
          ))}
        </ul>
      </section>
    </section>
  )
}

type Act = (action: () => Promise<void>, confirmText?: string) => Promise<void>

function PlayerRow({
  player: p,
  isMe,
  busy,
  act,
}: {
  player: AdminPlayer
  isMe: boolean
  busy: boolean
  act: Act
}) {
  const name = isMe ? `${p.display_name} (you)` : p.display_name
  return (
    <li className={p.active ? styles.row : `${styles.row} ${styles.removed}`}>
      <span className={styles.who}>
        <strong>{name}</strong>
        <small>{p.active ? (p.is_admin ? 'Admin' : 'Player') : 'Removed'}</small>
      </span>
      <span className={styles.buttons}>
        {p.active && (
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            aria-label={`${p.is_admin ? 'Remove admin' : 'Make admin'}: ${p.display_name}`}
            onClick={() =>
              act(
                () => api.adminSetAdmin(p.id, !p.is_admin),
                p.is_admin
                  ? `Remove ${p.display_name} as admin? They can’t approve requests after this.`
                  : undefined,
              )
            }
          >
            {p.is_admin ? 'Remove admin' : 'Make admin'}
          </button>
        )}
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          aria-label={`${p.active ? 'Remove' : 'Bring back'}: ${p.display_name}`}
          onClick={() =>
            act(
              () => api.adminSetActive(p.id, !p.active),
              p.active
                ? `Remove ${p.display_name}? They’re signed out and hidden until you bring them back.`
                : undefined,
            )
          }
        >
          {p.active ? 'Remove' : 'Bring back'}
        </button>
      </span>
    </li>
  )
}

function Retry({ onClick }: { onClick: () => void }) {
  return (
    <p className={styles.sub}>
      Couldn’t load this list.{' '}
      <button type="button" className={styles.button} onClick={onClick}>
        Try again
      </button>
    </p>
  )
}
