import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react'
import { playersQuery, useMe } from '../auth/session.ts'
import { api, RpcError, type Kind } from '../lib/api.ts'
import { clampFit, cropToBlob, CIRCLE, loadImage, placement, type Fit } from '../lib/avatar.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDate } from '../lib/format.ts'
import { cleanName } from '../lib/names.ts'
import { photoOf } from '../lib/players.ts'
import { Counter } from './Ground.tsx'
import { Icon } from './Icon.tsx'
import sheet from './Sheet.module.css'
import styles from './ProfileSheet.module.css'
import { closeOnBackdrop } from './sheet.ts'

// "Your profile" (Task 48, design-reference/task-48/you-flow.html): one bottom sheet from your
// card on Me. Photo and Name open in the same sheet and come back to it; Player / Spectator
// switches here, and becoming a spectator asks first, inside the sheet, naming the match you'd
// leave. The sheet stays open after each change: no reload, no toast.

type View = 'profile' | 'photo' | 'name'
type Draft = { img: HTMLImageElement; fit: Fit }

const START: Fit = { z: 1, x: 0, y: 0 }

export function ProfileSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [view, setView] = useState<View>('profile')

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={sheet.sheet}
      aria-labelledby="profile-sheet-title"
      onClose={() => {
        setView('profile')
        onClose()
      }}
      // Escape inside Photo or Name goes back to Your profile; a tap outside closes it all.
      onCancel={(e) => {
        if (view !== 'profile') {
          e.preventDefault()
          setView('profile')
        }
      }}
      onClick={closeOnBackdrop}
    >
      {open && view === 'profile' && (
        <ProfileView onPhoto={() => setView('photo')} onName={() => setView('name')} />
      )}
      {open && view === 'photo' && <PhotoView onDone={() => setView('profile')} />}
      {open && view === 'name' && <NameView onDone={() => setView('profile')} />}
    </dialog>
  )
}

function ProfileView({ onPhoto, onName }: { onPhoto: () => void; onName: () => void }) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const matches = useQuery({ queryKey: ['matches'], queryFn: api.listUpcomingMatches })
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (!me) return null
  const kind: Kind = me.kind ?? 'player'
  const photo = photoOf(players.data, me.id)

  // The proposed or teams-set matches you're in: switching to spectator leaves them.
  const leaving = (matches.data ?? []).filter(
    ({ match, participants }) =>
      (match.status === 'proposed' || match.status === 'teams_set') &&
      participants.some((p) => p.player_id === me.id && !p.left_at),
  )
  const first = leaving[0]
  const firstIn = first ? first.participants.filter((p) => !p.left_at).length : 0

  async function switchTo(next: Kind) {
    setBusy(true)
    setMessage(null)
    try {
      await api.setMyKind(next)
      setAsking(false)
      await Promise.all(
        [['me'], ['access'], ['matches'], ['players'], ['match'], ['stats']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2 id="profile-sheet-title" className={sheet.title}>
        Your profile
      </h2>
      <button type="button" className={styles.prow} onClick={onPhoto}>
        <Counter name={me.name} size="s" side="A" showName={false} photo={photo} />
        <span className={styles.k}>Photo</span>
        <span className={styles.v}>
          {photo ? 'Change' : 'Add'}
          <Icon name="chevron" size={16} />
        </span>
      </button>
      <button type="button" className={styles.prow} onClick={onName}>
        <span className={styles.k}>Name</span>
        <span className={styles.v}>
          <span className={styles.name}>{me.name}</span>
          <Icon name="chevron" size={16} />
        </span>
      </button>
      <div className={sheet.section}>
        <p className={styles.label} id="kind-label">
          Taking part as
        </p>
        <div className={styles.seg} role="group" aria-labelledby="kind-label">
          <button
            type="button"
            className={styles.segItem}
            aria-pressed={kind === 'player' && !asking}
            disabled={busy}
            onClick={() => {
              setAsking(false)
              if (kind === 'spectator') void switchTo('player')
            }}
          >
            Player
          </button>
          <button
            type="button"
            className={styles.segItem}
            aria-pressed={kind === 'spectator' || asking}
            disabled={busy}
            onClick={() => kind === 'player' && setAsking(true)}
          >
            Spectator
          </button>
        </div>
        {asking && (
          <div className={styles.confirm} role="group" aria-label="Switch to spectator">
            <p className={styles.confirmText}>
              Watch instead of play? You won’t be picked.
              {leaving.length === 1 && first && (
                <>
                  {' '}
                  You’ll leave <b>{formatDate(first.match.starts_at)}</b> ({firstIn} in, goes to{' '}
                  {firstIn - 1}).
                </>
              )}
              {leaving.length > 1 && ` You’ll leave ${leaving.length} matches.`}
            </p>
            <div className={sheet.actions}>
              <button
                type="button"
                className={sheet.close}
                disabled={busy}
                onClick={() => switchTo('spectator')}
              >
                Switch
              </button>
              <button type="button" className={sheet.later} onClick={() => setAsking(false)}>
                Keep playing
              </button>
            </div>
          </div>
        )}
      </div>
      <p className={sheet.message} role="alert">
        {message}
      </p>
      <button
        type="button"
        className={sheet.later}
        onClick={(e) => e.currentTarget.closest('dialog')?.close()}
      >
        Done
      </button>
    </>
  )
}

function NameView({ onDone }: { onDone: () => void }) {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const [text, setText] = useState(me?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function save() {
    // The sign-up rule: 2–20 letters, spaces, dots, apostrophes and hyphens.
    const name = cleanName(text)
    if (!name) return setMessage(errorMessage(new RpcError('NAME_INVALID')))
    if (name === me?.name) return onDone()
    setBusy(true)
    setMessage(null)
    try {
      await api.setDisplayName(name)
      await Promise.all(
        [['me'], ['access'], ['players'], ['stats']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      onDone()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <h2 id="profile-sheet-title" className={sheet.title}>
        Your name
      </h2>
      <p className={sheet.hint}>
        The name your teammates know you by. Your matches and stats stay with you.
      </p>
      <label className={styles.fieldLabel}>
        Your name
        <input
          className={`${styles.field} ${message ? styles.bad : ''}`}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setMessage(null)
          }}
          maxLength={30}
          autoComplete="nickname"
          autoCapitalize="words"
          autoFocus
        />
      </label>
      <p className={sheet.message} role="alert">
        {message}
      </p>
      <div className={sheet.actions}>
        <button type="submit" className={sheet.close} disabled={busy}>
          Save
        </button>
        <button type="button" className={sheet.later} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  )
}

function PhotoView({ onDone }: { onDone: () => void }) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const crop = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x0: number; y0: number; fit: Fit } | null>(null)
  const photo = me ? photoOf(players.data, me.id) : null

  // The picked file lives as a blob: URL until the sheet moves on.
  useEffect(() => {
    const src = draft?.img.src
    return () => {
      if (src?.startsWith('blob:')) URL.revokeObjectURL(src)
    }
  }, [draft?.img])

  if (!me) return null

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['players'] })

  async function pick(file: File | undefined) {
    if (!file) return
    setMessage(null)
    try {
      setDraft({ img: await loadImage(file), fit: START })
    } catch {
      setMessage('That file isn’t a photo. Pick another.')
    }
  }

  function move(fit: Fit) {
    if (!draft) return
    setDraft({ ...draft, fit: clampFit(fit, draft.img.naturalWidth, draft.img.naturalHeight) })
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!draft) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x0: e.clientX, y0: e.clientY, fit: draft.fit }
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || !crop.current) return
    const diameter = crop.current.clientWidth * CIRCLE || 1
    move({
      z: d.fit.z,
      x: d.fit.x + (e.clientX - d.x0) / diameter,
      y: d.fit.y + (e.clientY - d.y0) / diameter,
    })
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!draft) return
    const step = 0.05
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[e.key]
    if (!delta) return
    e.preventDefault()
    move({ z: draft.fit.z, x: draft.fit.x + delta[0], y: draft.fit.y + delta[1] })
  }

  async function save() {
    if (!draft || !me) return
    setBusy(true)
    setMessage(null)
    try {
      await api.uploadAvatar(me.id, await cropToBlob(draft.img, draft.fit))
      await refresh()
      onDone()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!me) return
    setBusy(true)
    setMessage(null)
    try {
      await api.removeAvatar(me.id)
      await refresh()
      onDone()
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2 id="profile-sheet-title" className={sheet.title}>
        Your photo
      </h2>
      {draft ? (
        <>
          <div
            ref={crop}
            className={styles.crop}
            role="group"
            aria-label="Photo position: drag, or use the arrow keys"
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={onKeyDown}
          >
            <img
              src={draft.img.src}
              alt=""
              draggable={false}
              className={styles.cropImg}
              style={placement(draft.fit, draft.img.naturalWidth, draft.img.naturalHeight)}
            />
            <span className={styles.mask} aria-hidden="true" />
            <span className={styles.ring} aria-hidden="true" />
          </div>
          <label className={styles.zoom}>
            <span className={styles.label}>Zoom</span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={draft.fit.z}
              onChange={(e) => move({ ...draft.fit, z: Number(e.target.value) })}
            />
          </label>
          <p className={`${sheet.hint} ${styles.center}`}>Drag to fit the circle</p>
        </>
      ) : (
        <div className={styles.current}>
          <Counter name={me.name} size="l" side="A" showName={false} photo={photo} />
        </div>
      )}
      <label className={styles.upload}>
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
        {draft ? 'Choose another photo' : 'Upload a photo'}
        <input
          type="file"
          accept="image/*"
          className={styles.file}
          onChange={(e) => {
            void pick(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      <p className={sheet.message} role="alert">
        {message}
      </p>
      <div className={sheet.actions}>
        <button
          type="button"
          className={sheet.close}
          disabled={busy || !draft}
          aria-busy={busy}
          onClick={save}
        >
          Save
        </button>
        <button type="button" className={sheet.later} onClick={onDone}>
          Cancel
        </button>
      </div>
      {photo && !draft && (
        <button type="button" className={sheet.signOut} disabled={busy} onClick={remove}>
          Remove photo
        </button>
      )}
    </>
  )
}
