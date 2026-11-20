import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { claimErrorMessage } from '../auth/messages.ts'
import { accessQuery, useIdentity } from '../auth/session.ts'
import { PIN_LENGTH, PinPad } from '../components/PinPad.tsx'
import { api, RpcError, type Kind, type Player } from '../lib/api.ts'
import { errorMessage, OFFLINE_ERROR } from '../lib/errors.ts'
import { cleanName } from '../lib/names.ts'
import { Court } from '../components/Ground.tsx'
import styles from './SignIn.module.css'

// Sign in (docs/PLAN.md → Screens): a welcome view first with two plain choices (Task 40: testers
// tapped Sign in by default when they were new), then Sign in (type your name, then your PIN) or
// Sign up (name, then Player or Spectator (Task 48), then a PIN: a join request an admin approves); "Forgot PIN?" asks an admin for a reset. Nobody's
// name is listed before sign-in. What this browser already asked for (get_my_access) decides
// which view comes first.

type Tab = 'welcome' | 'login' | 'signup'
type Step =
  | { kind: 'start'; tab: Tab }
  | { kind: 'enter'; name: string }
  | { kind: 'new-kind'; name: string; as: Kind }
  | { kind: 'new-pin'; name: string; as: Kind }
  | { kind: 'new-confirm'; name: string; as: Kind; first: string }
  | { kind: 'reset-sent'; player: Player; code: string }
  | { kind: 'reset-code'; player: Player }
  | { kind: 'reset-pin'; player: Player; code: string | null }
  | { kind: 'reset-confirm'; player: Player; code: string | null; first: string }

export default function SignIn() {
  const access = useQuery(accessQuery)
  const identity = useIdentity()
  const queryClient = useQueryClient()
  const [stored, setStep] = useState<Step>({ kind: 'start', tab: 'welcome' })
  const [pin, setPin] = useState('')
  const [text, setText] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resetDismissed, setResetDismissed] = useState(false)
  // A wrong name or PIN on Sign in: maybe they're new, so offer Sign up (AUTH-30).
  const [signInFailed, setSignInFailed] = useState(false)

  // An admin approved this browser's join request while it waited: become that player.
  const approved = access.data?.state === 'player'
  useEffect(() => {
    if (approved) void queryClient.resetQueries()
  }, [approved, queryClient])

  // An approved reset this browser asked for goes straight to choosing the new PIN.
  const a = access.data
  const reset = a?.reset
  const step: Step =
    stored.kind === 'start' && reset?.state === 'approved' && !resetDismissed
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
    setSignInFailed(false)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof RpcError ? errorMessage(error) : OFFLINE_ERROR)
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  const signIn = (name: string, value: string) =>
    run(async () => {
      const error = claimErrorMessage(await identity.signIn(name, value))
      if (error) {
        setMessage(error)
        setPin('')
        setSignInFailed(true)
      }
    })

  const sendJoin = (name: string, value: string, as: Kind) =>
    run(async () => {
      try {
        await api.requestJoin(name, value, as)
      } catch (error) {
        if (error instanceof RpcError && ['NAME_TAKEN', 'NAME_INVALID'].includes(error.code)) {
          go({ kind: 'start', tab: 'signup' }, errorMessage(error))
          return
        }
        throw error
      }
      await identity.refresh()
      go({ kind: 'start', tab: 'welcome' })
    })

  const askReset = (name: string) =>
    run(async () => {
      let answer
      try {
        answer = await api.requestPinResetByName(name)
      } catch (error) {
        if (error instanceof RpcError && error.code === 'NOT_ON_ROSTER') {
          setMessage('Name not found. Check the spelling.')
          return
        }
        throw error
      }
      const player: Player = { id: answer.player_id, display_name: answer.display_name }
      // Already approved: finish here with the code shown when they asked.
      if (answer.code === null) return go({ kind: 'reset-code', player })
      go({ kind: 'reset-sent', player, code: answer.code })
      setResetDismissed(false)
      // So "Back to sign in" shows the pending request instead of the stale answer.
      await queryClient.invalidateQueries({ queryKey: accessQuery.queryKey })
    })

  const finishReset = (player: Player, code: string | null, value: string) =>
    run(async () => {
      const result = await api.setNewPin(player.id, value, code)
      if (!result.ok) {
        const tries = result.tries_left
          ? ` ${result.tries_left} ${result.tries_left === 1 ? 'try' : 'tries'} left.`
          : ''
        go({ kind: 'reset-code', player }, `That code doesn’t match.${tries}`)
        return
      }
      await identity.refresh()
    })

  const acknowledge = () =>
    run(async () => {
      await api.acknowledgeAccess()
      await identity.refresh()
      go({ kind: 'start', tab: 'welcome' })
    })

  function onPin(next: string) {
    setPin(next)
    if (next.length < PIN_LENGTH) return
    switch (step.kind) {
      case 'enter':
        return void signIn(step.name, next)
      case 'new-pin':
        return go({ kind: 'new-confirm', name: step.name, as: step.as, first: next })
      case 'new-confirm':
        return next === step.first
          ? void sendJoin(step.name, next, step.as)
          : go(
              { kind: 'new-pin', name: step.name, as: step.as },
              'Those PINs don’t match. Choose again.',
            )
      case 'reset-pin':
        return go({ kind: 'reset-confirm', player: step.player, code: step.code, first: next })
      case 'reset-confirm':
        return next === step.first
          ? void finishReset(step.player, step.code, next)
          : go(
              { kind: 'reset-pin', player: step.player, code: step.code },
              'Those PINs don’t match. Choose again.',
            )
    }
  }

  // ---------------------------------------------------------------- views from get_my_access
  if (a?.state === 'pending') {
    return (
      <Panel
        title="Waiting for approval"
        sub={`Requested as ${a.display_name}, ${a.kind === 'spectator' ? 'a spectator' : 'a player'}.`}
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
      <Panel title="Not approved" sub="Talk to an admin.">
        <button type="button" className={styles.primary} disabled={busy} onClick={acknowledge}>
          Back to sign in
        </button>
        <Message text={message} />
      </Panel>
    )
  }
  if (reset && step.kind === 'start') {
    if (reset.state === 'pending' && !resetDismissed) {
      return (
        <Panel title="PIN reset requested" sub={`For ${reset.display_name}. Waiting for an admin.`}>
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
          sub={
            reset.state === 'rejected'
              ? 'Talk to an admin, then ask again from Forgot PIN.'
              : 'Ask again from Forgot PIN.'
          }
        >
          <button type="button" className={styles.primary} disabled={busy} onClick={acknowledge}>
            Back to sign in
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
        // Sign up goes back one step at a time, keeping the name and the choice.
        if (step.kind === 'new-pin' || step.kind === 'new-confirm')
          return go({ kind: 'new-kind', name: step.name, as: step.as })
        if (step.kind === 'new-kind') {
          go({ kind: 'start', tab: 'signup' })
          return setText(step.name)
        }
        go({ kind: 'start', tab: 'login' })
      }}
      label="Back"
    />
  )

  if (step.kind === 'new-kind') {
    const choices: [Kind, string, string][] = [
      ['player', 'Player', 'Say you’re in, get picked, bat, bowl and score.'],
      ['spectator', 'Spectator', 'Follow matches, the live score and stats. You won’t be picked.'],
    ]
    return (
      <section className={styles.screen}>
        {back}
        <header className={styles.header}>
          <span className={styles.eyebrow}>Office Cricket League</span>
          <h1 className={styles.title}>How will you take part?</h1>
          <p className={styles.sub}>You can change this later under Me.</p>
        </header>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            go({ kind: 'new-pin', name: step.name, as: step.as })
          }}
        >
          <fieldset className={styles.choices}>
            <legend className={styles.srOnly}>How will you take part?</legend>
            {choices.map(([value, title, line]) => (
              <label key={value} className={styles.choice}>
                <input
                  type="radio"
                  name="kind"
                  value={value}
                  className={styles.radioInput}
                  checked={step.as === value}
                  onChange={() => setStep({ ...step, as: value })}
                />
                <span className={styles.choiceText}>
                  <span className={styles.choiceTitle}>{title}</span>
                  <span className={styles.choiceLine}>{line}</span>
                </span>
                <span className={styles.radio} aria-hidden="true" />
              </label>
            ))}
          </fieldset>
          <button type="submit" className={styles.primary}>
            Choose a PIN
          </button>
          <p className={styles.caption}>Signing up as {step.name}</p>
        </form>
      </section>
    )
  }

  if (step.kind === 'reset-code') {
    const submit = () => {
      const code = text.replace(/\s/g, '')
      if (!/^\d{6}$/.test(code)) return setMessage('Enter the 6-digit code.')
      go({ kind: 'reset-pin', player: step.player, code })
    }
    return (
      <section className={styles.screen}>
        {back}
        <header className={styles.header}>
          <h1 className={styles.title}>{step.player.display_name}</h1>
          <p className={styles.sub}>Reset approved. Enter your 6-digit code.</p>
        </header>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <label className={styles.label}>
            6-digit code
            <input
              className={styles.search}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={7}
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
      <Panel title="Request sent" sub="Once an admin approves, choose a new PIN here.">
        <p className={styles.code}>
          Your code: <strong>{step.code.replace(/(\d{3})(\d{3})/, '$1 $2')}</strong>
        </p>
        <p className={styles.sub}>
          Note it. You’ll need it if you finish in another browser or the Home Screen app.
        </p>
        <button
          type="button"
          className={styles.primary}
          onClick={() => go({ kind: 'start', tab: 'login' })}
        >
          Back to sign in
        </button>
      </Panel>
    )
  }

  if (step.kind !== 'start') {
    const PROMPTS: Record<string, string> = {
      enter: 'Enter your PIN',
      'new-pin': 'Choose a 4-digit PIN',
      'new-confirm': 'Confirm your PIN',
      'reset-pin': 'Choose a new PIN',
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
          <div className={styles.links}>
            <button
              type="button"
              className={styles.link}
              disabled={busy}
              onClick={() => askReset(step.name)}
            >
              Forgot PIN?
            </button>
            {signInFailed && (
              <button
                type="button"
                className={styles.link}
                disabled={busy}
                onClick={() => go({ kind: 'start', tab: 'signup' })}
              >
                New here? Sign up
              </button>
            )}
          </div>
        )}
      </section>
    )
  }

  // The welcome view and both name forms share one header, so moving between them never shifts the
  // page: the top row holds Back on the forms and stays empty (same height) on the welcome view.
  const top = (
    <div className={styles.topRow}>
      {step.tab !== 'welcome' && (
        <Back onClick={() => go({ kind: 'start', tab: 'welcome' })} label="Back" />
      )}
    </div>
  )

  if (step.tab === 'welcome') {
    return (
      <section className={`${styles.screen} ${styles.welcome}`}>
        {/* The empty ground before anyone arrives (The Ground, screen 1). */}
        <Court pitch className={styles.welcomeCourt}>
          <span className={styles.welcomeBoard} aria-hidden="true">
            <span>Office Cricket</span>
            <span className={styles.welcomeLeague}>League</span>
          </span>
        </Court>
        <header className={styles.header}>
          <h1 className={styles.title}>Our box cricket, sorted</h1>
          <p className={`${styles.sub} ${styles.subFixed}`}>
            Join matches, pick teams, score live.
          </p>
        </header>
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.primary} ${styles.big}`}
            onClick={() => go({ kind: 'start', tab: 'signup' })}
          >
            Sign up
          </button>
          <button
            type="button"
            className={`${styles.retry} ${styles.big}`}
            onClick={() => go({ kind: 'start', tab: 'login' })}
          >
            Sign in
          </button>
        </div>
        <Message text={message} />
      </section>
    )
  }

  const login = step.tab === 'login'
  const submitName = () => {
    if (login) {
      const name = text.trim()
      if (!name) return setMessage('Enter your name.')
      return go({ kind: 'enter', name })
    }
    const name = cleanName(text)
    if (!name) return setMessage(errorMessage(new RpcError('NAME_INVALID')))
    go({ kind: 'new-kind', name, as: 'player' })
  }

  return (
    <section className={styles.screen}>
      {top}
      <header className={styles.header}>
        <span className={styles.eyebrow}>Office Cricket League</span>
        <h1 className={styles.title}>{login ? 'Sign in' : 'Sign up'}</h1>
        <p className={`${styles.sub} ${styles.subFixed}`}>
          {login ? '' : 'Use the name teammates know you by. An admin approves you.'}
        </p>
      </header>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault()
          submitName()
        }}
      >
        <label className={styles.label}>
          Your name
          <input
            key={step.tab}
            className={styles.search}
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete={login ? 'username' : 'nickname'}
            autoCapitalize="words"
            maxLength={30}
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

function Panel({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <span className={styles.eyebrow}>Office Cricket League</span>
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
