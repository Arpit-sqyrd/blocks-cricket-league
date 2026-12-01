import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Navigate } from 'react-router'
import { adminRequestsQuery, useMe } from '../auth/session.ts'
import { TitleBar } from '../components/TitleBar.tsx'
import { api, type AdminPlayer } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime } from '../lib/format.ts'
import styles from './Admin.module.css'

// Admin (docs/PLAN.md → Screens): approve or reject join and PIN reset requests, make admins,
// remove players, and remove a photo (Task 48). People are listed as Players, then Spectators;
// removed people are left out (Jerry, 2026-12-01). People only: nothing here ever shows a rating. The database
// enforces every rule; this screen just asks.

const adminPlayersQuery = queryOptions({
  queryKey: ['admin', 'players'],
  queryFn: api.adminListPlayers,
})

/** An action that needs a second look: an in-app confirm under its row, with buttons that say
 * what they do (not the browser's OK / Cancel). */
type Ask = {
  key: string
  text: string
  yes: string
  no: string
  danger: boolean
  action: () => Promise<void>
}

export default function Admin() {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const requests = useQuery({ ...adminRequestsQuery, enabled: !!me?.isAdmin })
  const players = useQuery({ ...adminPlayersQuery, enabled: !!me?.isAdmin })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  if (!me?.isAdmin) return <Navigate to="/" replace />

  async function act(action: () => Promise<void>) {
    setAsk(null)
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

  const confirmFor = (key: string) =>
    ask?.key === key ? (
      <Confirm ask={ask} busy={busy} onYes={() => act(ask.action)} onNo={() => setAsk(null)} />
    ) : null

  const joins = requests.data?.joins ?? []
  const resets = requests.data?.resets ?? []
  // Removed people stay in the database (their name stays taken) but aren't listed here.
  // The server already sorts by name, so each group stays alphabetical.
  const members = (players.data ?? []).filter((p) => p.active)
  const spectators = members.filter((p) => p.kind === 'spectator')
  const personRow = (p: AdminPlayer) => (
    <PlayerRow
      key={p.id}
      player={p}
      isMe={p.id === me.id}
      busy={busy}
      setAsk={setAsk}
      confirm={confirmFor(`player-${p.id}`)}
    />
  )

  return (
    <section className={styles.screen}>
      <div className={styles.bar}>
        <TitleBar back="/me" backLabel="Back to Me" />
      </div>
      <header>
        <h1 className={styles.title}>Admin</h1>
      </header>
      <p className={styles.message} role="alert">
        {message}
      </p>

      <section aria-labelledby="joins-title" className={styles.section}>
        <h2 id="joins-title" className={styles.heading}>
          Waiting to join
        </h2>
        {requests.isError && <Retry onClick={() => requests.refetch()} />}
        {requests.isSuccess && joins.length === 0 && <p className={styles.sub}>None waiting.</p>}
        <ul className={styles.list}>
          {joins.map((r) => (
            <li key={r.id} className={styles.item}>
              <div className={styles.row}>
                <span className={styles.who}>
                  <strong>{r.display_name}</strong>
                  <small>
                    {r.kind === 'spectator' ? 'Spectator' : 'Player'} ·{' '}
                    {formatDateTime(r.created_at)}
                  </small>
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
                      setAsk({
                        key: `join-${r.id}`,
                        text: `Reject ${r.display_name}’s request? They’ll see “Not approved”.`,
                        yes: 'Reject request',
                        no: 'Keep request',
                        danger: true,
                        action: () => api.adminDecideJoin(r.id, false),
                      })
                    }
                  >
                    Reject
                  </button>
                </span>
              </div>
              {confirmFor(`join-${r.id}`)}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="resets-title" className={styles.section}>
        <h2 id="resets-title" className={styles.heading}>
          PIN resets
        </h2>
        {requests.isSuccess && resets.length === 0 && <p className={styles.sub}>None waiting.</p>}
        {resets.length > 0 && (
          <p className={styles.sub}>Confirm it’s really them before approving.</p>
        )}
        <ul className={styles.list}>
          {resets.map((r) => (
            <li key={r.id} className={styles.item}>
              <div className={styles.row}>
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
                    onClick={() =>
                      setAsk({
                        key: `reset-${r.id}`,
                        text: `Reject ${r.display_name}’s PIN reset? They’ll need to ask again.`,
                        yes: 'Reject reset',
                        no: 'Keep request',
                        danger: true,
                        action: () => api.adminDecideReset(r.id, false),
                      })
                    }
                  >
                    Reject
                  </button>
                </span>
              </div>
              {confirmFor(`reset-${r.id}`)}
            </li>
          ))}
        </ul>
      </section>

      <PeopleSection
        id="players-title"
        title="Players"
        people={members.filter((p) => p.kind !== 'spectator')}
        error={players.isError}
        onRetry={() => players.refetch()}
        row={personRow}
      />
      {spectators.length > 0 && (
        <PeopleSection
          id="spectators-title"
          title="Spectators"
          people={spectators}
          row={personRow}
        />
      )}
    </section>
  )
}

function PeopleSection({
  id,
  title,
  people,
  error = false,
  onRetry,
  row,
}: {
  id: string
  title: string
  people: AdminPlayer[]
  error?: boolean
  onRetry?: () => void
  row: (p: AdminPlayer) => ReactNode
}) {
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h2 id={id} className={styles.heading}>
        {title}
      </h2>
      {error && onRetry && <Retry onClick={onRetry} />}
      <ul className={styles.list}>{people.map(row)}</ul>
    </section>
  )
}

function Confirm({
  ask,
  busy,
  onYes,
  onNo,
}: {
  ask: Ask
  busy: boolean
  onYes: () => void
  onNo: () => void
}) {
  return (
    <div
      className={ask.danger ? styles.confirmDanger : styles.confirm}
      role="group"
      aria-label={ask.yes}
    >
      <p className={styles.confirmText}>{ask.text}</p>
      <div className={styles.pair}>
        <button
          type="button"
          className={ask.danger ? styles.danger : styles.approve}
          disabled={busy}
          onClick={onYes}
        >
          {ask.yes}
        </button>
        <button type="button" className={styles.button} onClick={onNo}>
          {ask.no}
        </button>
      </div>
    </div>
  )
}

function PlayerRow({
  player: p,
  isMe,
  busy,
  setAsk,
  confirm,
}: {
  player: AdminPlayer
  isMe: boolean
  busy: boolean
  setAsk: (ask: Ask) => void
  confirm: ReactNode
}) {
  const name = isMe ? `${p.display_name} (you)` : p.display_name
  const key = `player-${p.id}`
  // The section already says Player or Spectator, so only Admin is tagged.
  const tags = p.is_admin ? ['Admin'] : []
  const hasPhoto = p.avatar_version !== null && p.avatar_version !== undefined
  // Never offer to remove yourself, or your own admin role, from here (smoke test 2026-11-20).
  const adminButton = !(isMe && p.is_admin)
  const removeButton = !isMe
  return (
    <li className={styles.item}>
      <div className={`${styles.row} ${styles.playerRow}`}>
        <span className={styles.who}>
          <strong>{name}</strong>
          {tags.length > 0 && <small>{tags.join(' · ')}</small>}
        </span>
        {(adminButton || removeButton || hasPhoto) && (
          <span className={styles.buttons}>
            {adminButton && (
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                aria-label={`${p.is_admin ? 'Remove admin' : 'Make admin'}: ${p.display_name}`}
                onClick={() =>
                  setAsk(
                    p.is_admin
                      ? {
                          key,
                          text: `Remove ${p.display_name} as admin?`,
                          yes: 'Remove admin',
                          no: 'Keep admin',
                          danger: true,
                          action: () => api.adminSetAdmin(p.id, false),
                        }
                      : {
                          key,
                          text: `Make ${p.display_name} an admin? They can approve requests and manage players.`,
                          yes: 'Make admin',
                          no: 'Not now',
                          danger: false,
                          action: () => api.adminSetAdmin(p.id, true),
                        },
                  )
                }
              >
                {p.is_admin ? 'Remove admin' : 'Make admin'}
              </button>
            )}
            {hasPhoto && (
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                aria-label={`Remove photo: ${p.display_name}`}
                onClick={() =>
                  setAsk({
                    key,
                    text: `Remove ${p.display_name}’s photo? Their initial shows instead.`,
                    yes: 'Remove photo',
                    no: 'Keep photo',
                    danger: true,
                    action: () => api.adminRemoveAvatar(p.id),
                  })
                }
              >
                Remove photo
              </button>
            )}
            {removeButton && (
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                aria-label={`Remove: ${p.display_name}`}
                onClick={() =>
                  setAsk({
                    key,
                    text: `Remove ${p.display_name}? They’re signed out and no longer listed.`,
                    yes: 'Remove player',
                    no: 'Keep player',
                    danger: true,
                    action: () => api.adminSetActive(p.id, false),
                  })
                }
              >
                Remove
              </button>
            )}
          </span>
        )}
      </div>
      {confirm}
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
