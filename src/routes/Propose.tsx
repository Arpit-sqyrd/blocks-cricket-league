import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { playersQuery, showTips, useMe } from '../auth/session.ts'
import { Counter } from '../components/Ground.tsx'
import { Icon, type IconName } from '../components/Icon.tsx'
import { TitleBar } from '../components/TitleBar.tsx'
import { api } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime } from '../lib/format.ts'
import { photoOf } from '../lib/players.ts'
import ui from '../styles/ui.module.css'
import styles from './Propose.module.css'

// Propose (docs/PLAN.md → Screens → Propose; ground-v3.html fixes 16-20): one segmented choice
// (Now or Pick a time), the venue as an editable field pre-filled with the league's usual ground, a
// plain summary of what will happen, and a normal primary button. Proposing counts you in, then
// lands on the new Match screen.

/** The usual ground (decision 2026-11-09, Jerry); editable for anywhere else. */
const DEFAULT_VENUE = 'Box cricket, M3M Urbana'

/** The server accepts a start up to 30 minutes ago; the form says the same. */
const GRACE_MS = 30 * 60 * 1000

const pad = (n: number) => String(n).padStart(2, '0')
const dateOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const clock = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** Today, and the next whole hour, in the device's time zone. */
function defaults() {
  const next = new Date(Date.now() + 36e5)
  return { date: dateOf(new Date()), time: `${pad(next.getHours())}:00` }
}

type When = 'now' | 'later'
const CHOICES: { when: When; label: string; icon: IconName }[] = [
  { when: 'now', label: 'Now', icon: 'zap' },
  { when: 'later', label: 'Pick a time', icon: 'calendar' },
]

export default function Propose() {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Now is selected first (Jerry, 2026-11-17): most matches are proposed at the ground.
  const [when, setWhen] = useState<When>('now')
  const [date, setDate] = useState(() => defaults().date)
  const [time, setTime] = useState(() => defaults().time)
  const [venue, setVenue] = useState(DEFAULT_VENUE)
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
    const startsAt = when === 'now' ? new Date() : new Date(`${date}T${time}`)
    if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() < Date.now() - GRACE_MS) {
      setMessage('That time has passed. Pick a later one.')
      return
    }
    if (!venue.trim()) {
      setMessage('Add a venue.')
      return
    }
    setMessage(null)
    propose.mutate(startsAt.toISOString())
  }

  // A plain summary of what will happen (fix 17).
  const later = new Date(`${date}T${time}`)
  const summary =
    when === 'now'
      ? `Starts now · ${clock(new Date())}`
      : Number.isNaN(later.getTime())
        ? 'Pick a date and time'
        : `Starts ${formatDateTime(later.toISOString())}`

  return (
    <section className={styles.screen}>
      <TitleBar back="/" backLabel="Back to Home" />
      <header className={styles.header}>
        <h1>Propose a match</h1>
      </header>
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.group}>
          <span className={ui.label} id="when-label">
            When
          </span>
          <div className={ui.seg} role="group" aria-labelledby="when-label">
            {CHOICES.map((c) => (
              <button
                key={c.when}
                type="button"
                aria-pressed={when === c.when}
                className={ui.segItem}
                onClick={() => setWhen(c.when)}
              >
                <Icon name={c.icon} size={18} />
                {c.label}
              </button>
            ))}
          </div>
          {when === 'later' && (
            <div className={styles.pair}>
              <label className={ui.field}>
                <span className={ui.srOnly}>Date</span>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label className={ui.field}>
                <span className={ui.srOnly}>Time</span>
                <input
                  type="time"
                  required
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </label>
            </div>
          )}
        </div>
        <div className={styles.group}>
          <span className={ui.label}>Where</span>
          <label className={ui.field}>
            <input
              type="text"
              aria-label="Venue"
              required
              maxLength={80}
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
            />
            <Icon name="pencil" size={18} className={styles.pencil} />
          </label>
        </div>
        <div className={`${ui.card} ${ui.row} ${styles.summary}`}>
          {me && (
            <Counter name={me.name} me showName={false} photo={photoOf(players.data, me.id)} />
          )}
          <span className={ui.grow}>
            <span className={styles.summaryTitle}>{summary}</span>
            {/* A first-visit tip (Task 48): gone after your 2nd match. */}
            {showTips(me) && (
              <span className={ui.caption}>
                Make teams once {me?.config.min_players ?? 6} are in
              </span>
            )}
          </span>
        </div>
        <p className={styles.error} role="alert">
          {message}
        </p>
        <button
          type="submit"
          className={`${ui.btn} ${ui.primary} ${styles.submit}`}
          disabled={propose.isPending}
          aria-busy={propose.isPending}
        >
          {propose.isPending && <span className={ui.spinner} aria-hidden="true" />}
          Propose and join
        </button>
      </form>
    </section>
  )
}
