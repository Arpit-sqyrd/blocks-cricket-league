import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { claimErrorMessage } from '../auth/messages.ts'
import { accessQuery, playersQuery, useIdentity } from '../auth/session.ts'
import { PIN_LENGTH, PinPad } from '../components/PinPad.tsx'
import { api, RpcError, type Player } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { cleanName } from '../lib/names.ts'
import styles from './SignIn.module.css'

// Sign in (docs/PLAN.md → Screens): pick your name and enter your PIN; or "I'm new" to send a
// join request an admin approves; or "Forgot PIN?" to ask an admin for a reset. What this
// browser already asked for (get_my_access) decides which of those views comes first.

type Step =
  | { kind: 'pick' }
  | { kind: 'enter'; player: Player }
  | { kind: 'new-name' }
  | { kind: 'new-pin'; name: string }
  | { kind: 'new-confirm'; name: string; first: string }
  | { kind: 'reset-sent'; player: Player; code: string }
  | { kind: 'reset-code'; player: Player }
  | { kind: 'reset-pin'; player: Player; code: string | null }
  | { kind: 'reset-confirm'; player: Player; code: string | null; first: string }

const OFFLINE = "Couldn't reach the server. Try again."

export default function SignIn() {
  const players = useQuery(playersQuery)
  const access = useQuery(accessQuery)
  const identity = useIdentity()
  const queryClient = useQueryClient()
  const [stored, setStep] = useState<Step>({ kind: 'pick' })
  const [search, setSearch] = useState('')
  const [pin, setPin] = useState('')
  const [text, setText] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetDismissed, setResetDismissed] = useState(false)

  // An admin approved this browser's join request while it waited: become that player.
  const approved = access.data?.state === 'player'
  useEffect(() => {
    if (approved) void queryClient.resetQueries()
  }, [approved, queryClient])

  // An approved reset this browser asked for goes straight to choosing the new PIN.
  const a = access.data
  const reset = a?.reset
  const step: Step =
    stored.kind === 'pick' && reset?.state === 'approved' && !resetDismissed
      ? {
          kind: 'reset-pin',
          player: { id: reset.player_id, display_name: reset.display_name },
          code: null,
        }
      : stored

  function go(next: Step, note: string | null = null) {
    setStep(next)
    setPin('')
    setText('')
    setMessage(note)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof RpcError ? errorMessage(error) : OFFLINE)
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  const signIn = (player: Player, value: string) =>
    run(async () => {
      const error = claimErrorMessage(await identity.claim(player.id, value))
      if (error) {
        setMessage(error)
        setPin('')
      }
    })

  const sendJoin = (name: string, value: string) =>
    run(async () => {
      try {
        await api.requestJoin(name, value)
      } catch (error) {
        if (error instanceof RpcError && ['NAME_TAKEN', 'NAME_INVALID'].includes(error.code)) {
          go({ kind: 'new-name' }, errorMessage(error))
          return
        }
        throw error
      }
      await identity.refresh()
      go({ kind: 'pick' })
    })

  const askReset = (player: Player) =>
    run(async () => {
      try {
        const { code } = await api.requestPinReset(player.id)
        go({ kind: 'reset-sent', player, code })
        setResetDismissed(false)
        // So "Back to sign in" shows the pending request instead of the stale answer.
        await queryClient.invalidateQueries({ queryKey: accessQuery.queryKey })
      } catch (error) {
        // Already approved: finish here with the code shown when they asked.
        if (error instanceof RpcError && error.code === 'REQUEST_PENDING') {
          go({ kind: 'reset-code', player })
          return
        }
        throw error
      }
    })

  const finishReset = (player: Player, code: string | null, value: string) =>
    run(async () => {
      const result = await api.setNewPin(player.id, value, code)
      if (!result.ok) {
        const tries = result.tries_left ? ` ${result.tries_left} left.` : ''
        go({ kind: 'reset-code', player }, `That code doesn't match.${tries}`)
        return
      }
      await identity.refresh()
    })

  const acknowledge = () =>
    run(async () => {
      await api.acknowledgeAccess()
      await identity.refresh()
      go({ kind: 'pick' })
    })

  function onPin(next: string) {
    setPin(next)
    if (next.length < PIN_LENGTH) return
    switch (step.kind) {
      case 'enter':
        return void signIn(step.player, next)
      case 'new-pin':
        return go({ kind: 'new-confirm', name: step.name, first: next })
      case 'new-confirm':
        return next === step.first
          ? void sendJoin(step.name, next)
          : go({ kind: 'new-pin', name: step.name }, "Those PINs don't match. Choose again.")
      case 'reset-pin':
        return go({ kind: 'reset-confirm', player: step.player, code: step.code, first: next })
      case 'reset-confirm':
        return next === step.first
          ? void finishReset(step.player, step.code, next)
          : go(
              { kind: 'reset-pin', player: step.player, code: step.code },
              "Those PINs don't match. Choose again.",
            )
    }
  }

  // ---------------------------------------------------------------- views from get_my_access
  if (a?.state === 'pending') {
    return (
      <Panel
        title="Waiting for approval"
        sub={`Hi ${a.display_name}, an admin will let you in soon.`}
      >
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={() => access.refetch()}>
            Check again
          </button>
          <button
            type="button"
            className={styles.retry}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api.cancelJoinRequest()
                await identity.refresh()
              })
            }
          >
            Cancel request
          </button>
        </div>
        <Message text={message} />
      </Panel>
    )
  }
  if (a?.state === 'rejected') {
    return (
      <Panel title="Not approved" sub="Your request wasn't approved. Talk to the league admin.">
        <button type="button" className={styles.primary} disabled={busy} onClick={acknowledge}>
          OK
        </button>
        <Message text={message} />
      </Panel>
    )
  }
  if (reset && step.kind === 'pick') {
    if (reset.state === 'pending' && !resetDismissed) {
      return (
        <Panel
          title="PIN reset requested"
          sub={`Waiting for an admin to approve it for ${reset.display_name}.`}
        >
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={() => access.refetch()}>
              Check again
            </button>
            <button type="button" className={styles.retry} onClick={() => setResetDismissed(true)}>
              Back to sign in
            </button>
          </div>
        </Panel>
      )
    } else if (reset.state === 'rejected' || reset.state === 'expired') {
      return (
        <Panel
          title={reset.state === 'rejected' ? 'PIN reset not approved' : 'PIN reset expired'}
          sub="Ask again from Forgot PIN, and check with the admin."
        >
          <button type="button" className={styles.primary} disabled={busy} onClick={acknowledge}>
            OK
          </button>
          <Message text={message} />
        </Panel>
      )
    }
  }

  // ---------------------------------------------------------------- the steps
  const back = (
    <Back
      onClick={() => {
        if (step.kind === 'reset-pin' && step.code === null) setResetDismissed(true)
        go({ kind: 'pick' })
      }}
      label={step.kind === 'enter' ? 'Not you?' : 'Back'}
    />
  )

  if (step.kind === 'new-name' || step.kind === 'reset-code') {
    const isName = step.kind === 'new-name'
    const submit = () => {
      if (isName) {
        const name = cleanName(text)
        if (!name) return setMessage(errorMessage(new RpcError('NAME_INVALID')))
        go({ kind: 'new-pin', name })
      } else {
        const code = text.replace(/\s/g, '')
        if (!/^\d{6}$/.test(code)) return setMessage('Enter the 6-digit code.')
        go({ kind: 'reset-pin', player: step.player, code })
      }
    }
    return (
      <section className={styles.screen}>
        {back}
        <header className={styles.header}>
          <h1 className={styles.title}>{isName ? 'I’m new' : step.player.display_name}</h1>
          <p className={styles.sub}>
            {isName
              ? 'Choose the name your teammates know you by. An admin will let you in.'
              : 'Your reset is approved. Enter the code you saw when you asked.'}
          </p>
        </header>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <label className={styles.label}>
            {isName ? 'Your name' : '6-digit code'}
            <input
              className={styles.search}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoComplete={isName ? 'nickname' : 'one-time-code'}
              inputMode={isName ? 'text' : 'numeric'}
              maxLength={isName ? 30 : 7}
              autoFocus
            />
          </label>
          <button type="submit" className={styles.primary}>
            Next
          </button>
        </form>
        <Message text={message} />
      </section>
    )
  }

  if (step.kind === 'reset-sent') {
    return (
      <Panel
        title="Request sent"
        sub="An admin will check it's really you. Then open the app here and choose a new PIN."
      >
        <p className={styles.code}>
          Your code: <strong>{step.code.replace(/(\d{3})(\d{3})/, '$1 $2')}</strong>
        </p>
        <p className={styles.sub}>You'll only need it if you finish in another app or browser.</p>
        <button type="button" className={styles.primary} onClick={() => go({ kind: 'pick' })}>
          Back to sign in
        </button>
      </Panel>
    )
  }

  if (step.kind !== 'pick') {
    const PROMPTS: Record<string, string> = {
      enter: 'Enter your PIN',
      'new-pin': 'Choose a 4-digit PIN',
      'new-confirm': 'Confirm your PIN',
      'reset-pin': 'Approved: choose a new PIN',
      'reset-confirm': 'Confirm your new PIN',
    }
    const title = 'player' in step ? step.player.display_name : step.name
    return (
      <section className={styles.screen}>
        {back}
        <header className={styles.header}>
          <h1 className={styles.title}>{title}</h1>
          <p className={styles.sub}>{PROMPTS[step.kind]}</p>
        </header>
        <PinPad value={pin} onChange={onPin} disabled={busy} />
        <Message text={message} />
        {step.kind === 'enter' && (
          <button
            type="button"
            className={styles.link}
            disabled={busy}
            onClick={() => askReset(step.player)}
          >
            Forgot PIN?
          </button>
        )}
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
          {query
            ? `No one called “${search.trim()}”.`
            : 'No players yet. Be the first: tap I’m new.'}
        </p>
      )}
      <ul className={styles.list}>
        {shown.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className={styles.player}
              onClick={() => go({ kind: 'enter', player: p })}
            >
              <span>{p.display_name}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.newHere}>
        <p className={styles.sub}>Not on the list?</p>
        <button type="button" className={styles.retry} onClick={() => go({ kind: 'new-name' })}>
          I’m new
        </button>
      </div>
    </section>
  )
}

function Panel({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <span className={styles.eyebrow}>OFFICE CRICKET LEAGUE</span>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.sub}>{sub}</p>
      </header>
      {children}
    </section>
  )
}

function Message({ text }: { text: string | null }) {
  return (
    <p className={styles.message} role="alert">
      {text}
    </p>
  )
}

function Back({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className={styles.back} onClick={onClick}>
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
      {label}
    </button>
  )
}
