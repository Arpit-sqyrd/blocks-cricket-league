import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { claimErrorMessage } from '../auth/messages.ts'
import { playersQuery, useIdentity } from '../auth/session.ts'
import { PIN_LENGTH, PinPad } from '../components/PinPad.tsx'
import type { Player } from '../lib/api.ts'
import styles from './SignIn.module.css'

// Sign in (docs/PLAN.md → Screens): pick your name, then enter your PIN, or choose one and
// confirm it on first use. Claimed names show a lock.
type Step =
  | { kind: 'pick' }
  | { kind: 'enter'; player: Player }
  | { kind: 'choose'; player: Player }
  | { kind: 'confirm'; player: Player; first: string }

const PROMPTS = {
  enter: 'Enter your PIN',
  choose: 'First time? Choose a PIN',
  confirm: 'Confirm your PIN',
}

export default function SignIn() {
  const players = useQuery(playersQuery)
  const identity = useIdentity()
  const [step, setStep] = useState<Step>({ kind: 'pick' })
  const [search, setSearch] = useState('')
  const [pin, setPin] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function pick(player: Player) {
    setStep(player.claimed ? { kind: 'enter', player } : { kind: 'choose', player })
    setPin('')
    setMessage(null)
  }

  async function submit(player: Player, value: string) {
    setBusy(true)
    try {
      const result = await identity.claim(player.id, value)
      const error = claimErrorMessage(result)
      if (error) {
        setMessage(error)
        setPin('')
      }
    } catch {
      setMessage("Couldn't reach the server. Try again.")
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  function onPin(next: string) {
    setPin(next)
    if (next.length < PIN_LENGTH || step.kind === 'pick') return
    if (step.kind === 'enter') {
      void submit(step.player, next)
    } else if (step.kind === 'choose') {
      setStep({ kind: 'confirm', player: step.player, first: next })
      setPin('')
      setMessage(null)
    } else if (next === step.first) {
      void submit(step.player, next)
    } else {
      setStep({ kind: 'choose', player: step.player })
      setPin('')
      setMessage("Those PINs don't match. Choose again.")
    }
  }

  if (step.kind !== 'pick') {
    return (
      <section className={styles.screen}>
        <button type="button" className={styles.back} onClick={() => setStep({ kind: 'pick' })}>
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
          Not you?
        </button>
        <header className={styles.header}>
          <h1 className={styles.title}>{step.player.display_name}</h1>
          <p className={styles.sub}>{PROMPTS[step.kind]}</p>
        </header>
        <PinPad value={pin} onChange={onPin} disabled={busy} />
        <p className={styles.message} role="alert">
          {message}
        </p>
      </section>
    )
  }

  const query = search.trim().toLowerCase()
  const shown = (players.data ?? []).filter((p) => p.display_name.toLowerCase().includes(query))

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <span className={styles.eyebrow}>OFFICE CRICKET LEAGUE</span>
        <h1 className={styles.title}>Sign in</h1>
        <p className={styles.sub}>Pick your name to start.</p>
      </header>
      <input
        className={styles.search}
        type="search"
        aria-label="Find your name"
        placeholder="Find your name"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {players.isPending && <p className={styles.sub}>Loading players…</p>}
      {players.isError && (
        <div className={styles.status}>
          <p className={styles.sub}>Couldn't load the players.</p>
          <button type="button" className={styles.retry} onClick={() => players.refetch()}>
            Try again
          </button>
        </div>
      )}
      {players.isSuccess && shown.length === 0 && (
        <p className={styles.sub}>
          {query ? `No one called “${search.trim()}”.` : 'No players on the roster yet.'}
        </p>
      )}
      <ul className={styles.list}>
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" className={styles.player} onClick={() => pick(p)}>
              <span>{p.display_name}</span>
              {p.claimed ? (
                <svg
                  className={styles.lock}
                  role="img"
                  aria-label="PIN set"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                >
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
              ) : (
                <span className={styles.new}>New</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
