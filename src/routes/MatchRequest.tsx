import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { playersQuery, useMe } from '../auth/session.ts'
import { api } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime } from '../lib/format.ts'
import { isOpen, playersIn, playersOut, quorumText } from '../lib/match.ts'
import styles from './MatchRequest.module.css'

// Match request (docs/PLAN.md → Screens, design-reference/MatchRequest.dc.html) at
// /matches/:matchId, and the propose form at /matches/new. I'm in sends a player with a pending
// rating to Rate first (the soft gate).

export default function MatchRequest() {
  const { matchId } = useParams()
  return matchId ? <RequestView matchId={matchId} /> : <ProposeForm />
}

function BackHome() {
  return (
    <div className={styles.top}>
      <Link to="/" className={styles.back}>
        ‹ Home
      </Link>
    </div>
  )
}

function RequestView({ matchId }: { matchId: string }) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const request = useQuery({ queryKey: ['match', matchId], queryFn: () => api.getMatch(matchId) })
  const [confirmCancel, setConfirmCancel] = useState(false)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['match', matchId] }),
      queryClient.invalidateQueries({ queryKey: ['matches'] }),
    ])
  const answer = useMutation({
    // Soft rating gate: a pending player goes to Rate first, with "Join now, rate later" there.
    mutationFn: async (going: boolean) => {
      if (!going) return api.leaveMatch(matchId)
      if (await api.getPendingRating(matchId)) {
        navigate(`/rate?join=${matchId}`)
        return
      }
      return api.joinMatch(matchId)
    },
    onSettled: refresh,
  })
  const cancel = useMutation({ mutationFn: () => api.cancelMatch(matchId), onSettled: refresh })

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const nameOf = (id: string) => names.get(id) ?? 'Someone'

  if (request.isPending) {
    return (
      <section className={styles.screen}>
        <BackHome />
        <h1 className={styles.title}>Match request</h1>
        <p className={styles.muted} role="status">
          Loading…
        </p>
      </section>
    )
  }
  if (request.isError || !request.data) {
    return (
      <section className={styles.screen}>
        <BackHome />
        <h1 className={styles.title}>Match request</h1>
        {request.isError ? (
          <div className={styles.status}>
            <p className={styles.muted}>Couldn't load this match.</p>
            <button type="button" className={styles.ghost} onClick={() => request.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <p className={styles.muted}>Match not found.</p>
        )}
      </section>
    )
  }

  const { match, participants } = request.data
  const minPlayers = me?.config.min_players ?? 10
  const inList = playersIn(participants)
  const outCount = playersOut(participants).length
  const mine = participants.find((p) => p.player_id === me?.id)
  const amIn = !!mine && !mine.left_at
  const amOut = !!mine?.left_at
  const open = isOpen(match.status)
  const unanswered = players.data
    ? Math.max(0, players.data.length - inList.length - outCount)
    : null
  const busy = answer.isPending || cancel.isPending
  const failure = answer.error ?? cancel.error

  return (
    <section className={styles.screen}>
      <BackHome />
      <header className={styles.header}>
        <span className={styles.eyebrow}>
          MATCH REQUEST · PROPOSED BY {nameOf(match.proposed_by).toUpperCase()}
        </span>
        <h1 className={styles.title}>{formatDateTime(match.starts_at)}</h1>
        <p className={styles.muted}>
          {match.venue}
          {open ? ' · join any time before the toss' : ''}
        </p>
      </header>

      <div className={styles.card}>
        <p className={styles.count}>
          {inList.length}
          <span className={styles.countOf}> / {minPlayers} needed</span>
        </p>
        <div className={styles.slots} aria-hidden="true">
          {Array.from({ length: minPlayers }, (_, i) => (
            <span key={i} className={i < inList.length ? styles.slotOn : styles.slot} />
          ))}
        </div>
        <p className={styles.quorum} aria-live="polite">
          {quorumText(match.status, inList.length, minPlayers)}
        </p>
        {open && (
          <div className={styles.answers}>
            <button
              type="button"
              aria-pressed={amIn}
              className={amIn ? styles.inOn : styles.in}
              disabled={busy}
              onClick={() => !amIn && answer.mutate(true)}
            >
              I’m in
            </button>
            <button
              type="button"
              aria-pressed={amOut}
              className={amOut ? styles.outOn : styles.out}
              disabled={busy}
              onClick={() => !amOut && answer.mutate(false)}
            >
              Can’t make it
            </button>
          </div>
        )}
        {match.status === 'matchup_vote' && (
          <Link to={`/matches/${match.id}/captains`} className={styles.next}>
            Vote for captains ›
          </Link>
        )}
        {(match.status === 'teams_set' || match.status === 'live') && (
          <Link to="/teams" className={styles.next}>
            See the teams ›
          </Link>
        )}
        <p className={styles.error} role="alert">
          {failure ? errorMessage(failure) : null}
        </p>
      </div>

      <div className={styles.who}>
        <h2 className={styles.h2}>Who’s in</h2>
        {inList.length === 0 ? (
          <p className={styles.muted}>Nobody yet. Be the first.</p>
        ) : (
          <ul className={styles.chips}>
            {inList.map((p) => (
              <li key={p.player_id} className={styles.chip}>
                <span className={styles.chipInitial} aria-hidden="true">
                  {nameOf(p.player_id).charAt(0).toUpperCase()}
                </span>
                {nameOf(p.player_id)}
                {p.player_id === me?.id ? ' (you)' : ''}
              </li>
            ))}
          </ul>
        )}
        <p className={styles.muted}>
          {outCount} can’t make it
          {unanswered !== null ? ` · ${unanswered} haven’t answered` : ''}
        </p>
      </div>

      {match.status === 'proposed' && match.proposed_by === me?.id && (
        <div className={styles.cancelRow}>
          {confirmCancel ? (
            <>
              <span className={styles.muted}>Cancel this match for everyone?</span>
              <button
                type="button"
                className={styles.danger}
                disabled={busy}
                onClick={() => cancel.mutate()}
              >
                Yes, cancel it
              </button>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => setConfirmCancel(false)}
              >
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className={styles.ghost} onClick={() => setConfirmCancel(true)}>
              Cancel match
            </button>
          )}
        </div>
      )}

      <p className={styles.note}>
        At {minPlayers} players the match is scheduled and captain voting opens. You can keep
        joining until both captains press start.
      </p>
    </section>
  )
}

/** Tomorrow's date as yyyy-mm-dd in the device's time zone. */
function tomorrow() {
  const d = new Date(Date.now() + 864e5)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function ProposeForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [date, setDate] = useState(tomorrow)
  const [time, setTime] = useState('07:00')
  const [venue, setVenue] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const propose = useMutation({
    mutationFn: (startsAt: string) => api.proposeMatch(startsAt, venue.trim()),
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: ['matches'] })
      navigate(`/matches/${id}`, { replace: true })
    },
    onError: (error) => setMessage(errorMessage(error)),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    const startsAt = new Date(`${date}T${time}`)
    if (Number.isNaN(startsAt.getTime()) || startsAt <= new Date()) {
      setMessage('Pick a time in the future.')
      return
    }
    if (!venue.trim()) {
      setMessage('Add a venue.')
      return
    }
    setMessage(null)
    propose.mutate(startsAt.toISOString())
  }

  return (
    <section className={styles.screen}>
      <BackHome />
      <header className={styles.header}>
        <h1 className={styles.title}>Propose a match</h1>
        <p className={styles.muted}>Proposing doesn’t sign you up; tap I’m in after.</p>
      </header>
      <form className={styles.form} onSubmit={submit} noValidate>
        <label className={styles.field}>
          <span>Date</span>
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Time</span>
          <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Venue</span>
          <input
            type="text"
            required
            maxLength={80}
            placeholder="e.g. Box arena, Sector 18"
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
          />
        </label>
        <p className={styles.error} role="alert">
          {message}
        </p>
        <button type="submit" className={styles.submit} disabled={propose.isPending}>
          Propose match
        </button>
      </form>
    </section>
  )
}
