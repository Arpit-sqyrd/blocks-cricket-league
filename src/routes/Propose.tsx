import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import styles from './Propose.module.css'

// Propose (docs/PLAN.md → Screens → Propose): Now or Pick a time, two separate choices, and the
// venue pre-filled as the league's usual ground. Proposing counts you in, then lands on the new
// Match screen.

/** The usual ground (decision 2026-11-09, Jerry); editable for anywhere else. */
const DEFAULT_VENUE = 'Box cricket, M3M Urbana'

/** The server accepts a start up to 30 minutes ago; the form says the same. */
const GRACE_MS = 30 * 60 * 1000

const pad = (n: number) => String(n).padStart(2, '0')
const dateOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Today, and the next whole hour, in the device's time zone. */
function defaults() {
  const next = new Date(Date.now() + 36e5)
  return { date: dateOf(new Date()), time: `${pad(next.getHours())}:00` }
}

type When = 'now' | 'later'
const CHOICES: { when: When; label: string; hint: string }[] = [
  { when: 'now', label: 'Now', hint: 'Starting at the ground' },
  { when: 'later', label: 'Pick a time', hint: 'Choose a date and time' },
]

export default function Propose() {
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

  return (
    <section className={styles.screen}>
      <div className={styles.top}>
        <Link to="/" className={styles.back}>
          ‹ Home
        </Link>
      </div>
      <header className={styles.header}>
        <h1 className={styles.title}>Propose a match</h1>
        <p className={styles.muted}>You’re counted in. Anyone can join from Home.</p>
      </header>
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.choices} role="group" aria-label="When">
          {CHOICES.map((c) => (
            <button
              key={c.when}
              type="button"
              aria-pressed={when === c.when}
              className={when === c.when ? styles.choiceOn : styles.choice}
              onClick={() => setWhen(c.when)}
            >
              <span className={styles.choiceLabel}>{c.label}</span>
              <span className={styles.choiceHint}>{c.hint}</span>
            </button>
          ))}
        </div>
        {when === 'later' && (
          <>
            <label className={styles.field}>
              <span>Date</span>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span>Time</span>
              <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
          </>
        )}
        <label className={styles.field}>
          <span>Venue</span>
          <input
            type="text"
            required
            maxLength={80}
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
          />
        </label>
        <p className={styles.error} role="alert">
          {message}
        </p>
        <button type="submit" className={styles.submit} disabled={propose.isPending}>
          Propose and join
        </button>
      </form>
    </section>
  )
}
