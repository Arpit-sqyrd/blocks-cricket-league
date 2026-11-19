import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { playersQuery, useMe } from '../auth/session.ts'
import {
  api,
  type Ball,
  type BallInput,
  type Extra,
  type Innings,
  type Match,
  type Participant,
  type Score,
  type Team,
  type WicketKind,
} from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import {
  allowedWickets,
  ballLabel,
  ballsLeft,
  currentInnings,
  economy,
  howOutText,
  lastWicket,
  needText,
  nextBatters,
  other,
  outBatters,
  overLabel,
  PENALTY,
  requiredRate,
  resultText,
  runRate,
  sideOf,
  strikeRate,
  teamLabel,
  total,
  WICKET_NAMES,
  yetToBat,
} from '../lib/score.ts'
import { Counter, Court } from '../components/Ground.tsx'
import { Icon } from '../components/Icon.tsx'
import { TitleBar } from '../components/TitleBar.tsx'
import ui from '../styles/ui.module.css'
import styles from './Score.module.css'

// Live score (docs/superpowers/specs/2026-11-10-live-score-design.md): the scorer's setup, pad,
// extras and wicket sheets, and the read-only live view for everyone else. The database counts
// every run and decides every rule; this screen only sends what happened on each ball.
// Look: design-reference/ground-v3.html, "Live scoring (umpire)" (fixes 26–30).

type Names = (id: string | null | undefined) => string
type Ctx = {
  match: Match
  participants: Participant[]
  nameOf: Names
  teamName: (team: Team) => string
  meId: string | undefined
}
type SheetState =
  | null
  | { kind: 'extra'; extra: Extra }
  | { kind: 'wicket'; extra: Extra | null; runs: number; extraRuns: number }
/** The confirmation after each ball (ground-v3 → Feedback and motion). */
type Toast = { id: number; text: string; dot?: { label: string; className: string }; undo: boolean }

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')
const BTN = cx(ui.btn, ui.primary)
const BTN_2 = cx(ui.btn, ui.secondary, ui.sm)
const TOAST_MS = 4_000

export default function ScoreScreen() {
  const { matchId } = useParams()
  return <ScoreView key={matchId} matchId={matchId!} />
}

function ScoreView({ matchId }: { matchId: string }) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const request = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => api.getMatch(matchId),
    refetchInterval: (q) => (q.state.data?.match.status === 'live' ? 10_000 : false),
  })
  const live = request.data?.match.status === 'live'
  const score = useQuery({
    queryKey: ['score', matchId],
    queryFn: () => api.getScore(matchId),
    // Everyone at the ground follows the score as the scorer taps.
    refetchInterval: live ? 3_000 : false,
  })
  const act = useMutation({
    mutationFn: (call: () => Promise<Score | null>) => call(),
    onSuccess: (data) => queryClient.setQueryData(['score', matchId], data),
    onError: () => queryClient.invalidateQueries({ queryKey: ['score', matchId] }),
  })
  const [sheet, setSheet] = useState<SheetState>(null)
  const [toast, setToast] = useState<Toast | null>(null)

  // The toast leaves on its own after a few seconds; a new ball restarts the clock.
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(t)
  }, [toast])

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const nameOf: Names = (id) => (id ? (names.get(id) ?? 'Someone') : '')

  // A finished match isn't live: its page is the scorecard. While live, the heading is the red
  // Live tag (read as "Live score").
  const heading = (
    <h1 className={styles.barTitle}>
      {live ? (
        <span className={ui.tagLive}>
          Live<span className={ui.srOnly}> score</span>
        </span>
      ) : request.isPending ? (
        <>
          <span className={ui.srOnly}>Live score</span>
          <span className={cx(ui.skel, styles.tagSkel)} aria-hidden="true" />
        </>
      ) : (
        'Scorecard'
      )}
    </h1>
  )
  const bar = (right?: ReactNode) => (
    <TitleBar
      back={`/matches/${matchId}`}
      backLabel="Back to the match"
      title={heading}
      right={right}
    />
  )

  if (request.isPending || score.isPending) {
    // Loading keeps the final shape (UX-14): the score header, the crease and the over.
    return (
      <section className={styles.screen}>
        {bar()}
        <div className={styles.body} aria-hidden="true">
          <div className={styles.head}>
            <div className={styles.headLeft}>
              <span className={cx(ui.skel, styles.skCaption)} />
              <span className={cx(ui.skel, styles.skTotal)} />
            </div>
          </div>
          <span className={cx(ui.skel, styles.skCourt)} />
          <span className={cx(ui.skel, styles.skRow)} />
        </div>
        <p className={ui.srOnly} role="status">
          Loading…
        </p>
      </section>
    )
  }
  if (!request.data || score.isError) {
    return (
      <section className={styles.screen}>
        {bar()}
        <div className={styles.body}>
          <div className={ui.errorCard}>
            <p className={cx(ui.body, ui.grow)}>
              {request.data ? 'Couldn’t load the score.' : 'Match not found.'}
            </p>
            {score.isError && (
              <button type="button" className={cx(BTN_2, ui.auto)} onClick={() => score.refetch()}>
                Try again
              </button>
            )}
          </div>
        </div>
      </section>
    )
  }

  const { match, participants } = request.data
  const ctx: Ctx = {
    match,
    participants,
    nameOf,
    teamName: (team) => teamLabel(team, match, nameOf),
    meId: me?.id,
  }
  const amIn = participants.some((p) => p.player_id === me?.id && !p.left_at)
  const sc = score.data ?? null
  const busy = act.isPending
  const run = (call: () => Promise<Score | null>, after?: () => void) =>
    act.mutate(call, { onSuccess: () => after?.() })
  const record = (ball: BallInput) => {
    const said = sc ? ballToast(ball, currentInnings(sc), nameOf) : null
    run(
      () => api.recordBall(matchId, ball),
      () => {
        setSheet(null)
        if (said) setToast({ id: Date.now(), undo: true, ...said })
      },
    )
  }
  const undo = () =>
    run(
      () => api.undoBall(matchId),
      () => {
        setSheet(null)
        setToast({ id: Date.now(), text: 'Last ball undone', undo: false })
      },
    )

  let body: ReactNode
  let right: ReactNode = null
  let padding = false
  if (!sc) {
    body =
      live && amIn ? (
        <Setup
          ctx={ctx}
          first={null}
          busy={busy}
          onStart={(setup) => run(() => api.startInnings(matchId, setup))}
        />
      ) : (
        <p className={ui.caption}>
          {live ? 'Nobody is scoring this match yet.' : 'This match wasn’t scored.'}
        </p>
      )
  } else if (live && sc.scorer_id === me?.id) {
    const cur = currentInnings(sc)
    if (!cur.ended) {
      padding = true
      // Undo stays one tap away at the top; the over-end sheet has its own.
      if (cur.bowler_id)
        right = (
          <button
            type="button"
            className={styles.barAction}
            aria-label="Undo last ball"
            disabled={busy}
            onClick={undo}
          >
            <Icon name="undo" size={18} />
            Undo
          </button>
        )
      body = (
        <Pad
          ctx={ctx}
          score={sc}
          innings={cur}
          busy={busy}
          sheet={sheet}
          setSheet={setSheet}
          onBall={(ball) => record(ball)}
          onUndo={undo}
          onBowler={(id) => run(() => api.setBowler(matchId, id))}
        />
      )
    } else if (cur.number === 1) {
      body = (
        <>
          <div className={styles.panel}>
            <p className={ui.label}>Innings break</p>
            <p className={cx(ui.scoreM, styles.breakScore)}>
              {ctx.teamName(cur.batting_team)} {total(cur)} ({overLabel(cur.legal_balls)})
            </p>
            <p className={ui.body}>
              {ctx.teamName(other(cur.batting_team))} need {sc.target ?? cur.runs + 1} to win
            </p>
          </div>
          <Setup
            ctx={ctx}
            first={cur}
            busy={busy}
            onStart={(setup) => run(() => api.startInnings(matchId, setup))}
          />
          <UndoButton busy={busy} onUndo={undo} />
        </>
      )
    } else {
      body = (
        <>
          <LiveView ctx={ctx} score={sc} />
          <UndoButton busy={busy} onUndo={undo} />
        </>
      )
    }
  } else {
    body = (
      <>
        <LiveView ctx={ctx} score={sc} />
        {live && amIn && (
          <>
            <p className={ui.caption}>Scored by {nameOf(sc.scorer_id)}.</p>
            <button
              type="button"
              className={BTN_2}
              disabled={busy}
              onClick={() => run(() => api.takeOverScoring(matchId))}
            >
              Take over scoring
            </button>
          </>
        )}
      </>
    )
  }

  return (
    <section className={cx(styles.screen, padding && styles.screenPad)}>
      {bar(right)}
      <div className={styles.body}>
        {body}
        <p className={styles.error} role="alert">
          {act.error ? errorMessage(act.error) : null}
        </p>
      </div>
      {/* Always in the page so screen readers hear each new confirmation. */}
      <div className={styles.toastRegion} role="status">
        {toast && (
          <div className={styles.toast} key={toast.id}>
            {toast.dot && (
              <span className={cx(styles.toastDot, toast.dot.className)} aria-hidden="true">
                {toast.dot.label}
              </span>
            )}
            <span className={ui.grow}>{toast.text}</span>
            {toast.undo && (
              <button type="button" className={styles.toastUndo} disabled={busy} onClick={undo}>
                <Icon name="undo" size={16} />
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function UndoButton({ busy, onUndo }: { busy: boolean; onUndo: () => void }) {
  return (
    <button type="button" className={BTN_2} disabled={busy} onClick={onUndo}>
      <Icon name="undo" size={18} />
      Undo last ball
    </button>
  )
}

/** What the toast says about the ball just recorded: "Four to Rohan", "Wide", "Wicket: Rohan". */
function ballToast(ball: BallInput, innings: Innings, nameOf: Names): Pick<Toast, 'text' | 'dot'> {
  const striker = nameOf(innings.striker_id)
  if (ball.wicket)
    return {
      text: `Wicket: ${nameOf(ball.outId ?? innings.striker_id)}`,
      dot: { label: 'W', className: styles.dotOut },
    }
  if (ball.extra === 'wide') {
    const ran = ball.extraRuns ?? 0
    return {
      text: ran > 0 ? `Wide + ${ran} run${ran === 1 ? '' : 's'}` : 'Wide',
      dot: { label: 'Wd', className: styles.dotExtra },
    }
  }
  if (ball.extra === 'no_ball')
    return {
      text: ball.runs > 0 ? `No ball + ${runsName(ball.runs)} to ${striker}` : 'No ball',
      dot: { label: 'Nb', className: styles.dotExtra },
    }
  const words =
    ball.runs === 0
      ? 'Dot ball'
      : ball.runs === 4
        ? 'Four'
        : ball.runs === 6
          ? 'Six'
          : runsName(ball.runs)
  return {
    text: `${words} to ${striker}`,
    dot: { label: String(ball.runs), className: dotClassFor(ball.runs, null, null) },
  }
}

// ---------------------------------------------------------------- setup

type SetupValues = {
  battingTeam: Team
  overs: number
  striker: string
  nonStriker: string
  bowler: string
}

function Setup({
  ctx,
  first,
  busy,
  onStart,
}: {
  ctx: Ctx
  /** The first innings, when this sets up the second. */
  first: Innings | null
  busy: boolean
  onStart: (setup: SetupValues) => void
}) {
  const [overs, setOvers] = useState(6)
  const [chosenTeam, setChosenTeam] = useState<Team>('A')
  const [openers, setOpeners] = useState<string[]>([])
  const [bowler, setBowler] = useState<string | null>(null)
  const battingTeam = first ? other(first.batting_team) : chosenTeam
  const batting = sideOf(ctx.participants, battingTeam)
  const bowling = sideOf(ctx.participants, other(battingTeam))
  const ready = openers.length === 2 && !!bowler

  const pickTeam = (team: Team) => {
    setChosenTeam(team)
    setOpeners([])
    setBowler(null)
  }

  return (
    <>
      {first ? (
        <h2 className={ui.headline}>Second innings · {ctx.teamName(battingTeam)} bat</h2>
      ) : (
        <>
          <div className={styles.panel}>
            <p className={ui.label} id="overs-label">
              Overs per side
            </p>
            <div className={styles.stepper} role="group" aria-labelledby="overs-label">
              <button
                type="button"
                className={styles.step}
                aria-label="Fewer overs"
                disabled={overs <= 1}
                onClick={() => setOvers(overs - 1)}
              >
                −
              </button>
              <p className={ui.scoreL} aria-live="polite">
                {overs}
              </p>
              <button
                type="button"
                className={styles.step}
                aria-label="More overs"
                disabled={overs >= 20}
                onClick={() => setOvers(overs + 1)}
              >
                +
              </button>
            </div>
          </div>
          <Choice
            label="Batting first"
            options={(['A', 'B'] as const).map((t) => ({ id: t, name: ctx.teamName(t) }))}
            chosen={[chosenTeam]}
            onPick={(id) => pickTeam(id as Team)}
          />
        </>
      )}
      <Choice
        label="Opening batters"
        hint="Pick 2. Your first pick takes strike."
        options={batting.map((id) => ({ id, name: ctx.nameOf(id) }))}
        chosen={openers}
        onPick={(id) =>
          setOpeners(
            openers.includes(id)
              ? openers.filter((x) => x !== id)
              : openers.length < 2
                ? [...openers, id]
                : openers,
          )
        }
      />
      <Choice
        label="Opening bowler"
        options={bowling.map((id) => ({ id, name: ctx.nameOf(id) }))}
        chosen={bowler ? [bowler] : []}
        onPick={(id) => setBowler(id)}
      />
      <button
        type="button"
        className={BTN}
        disabled={!ready || busy}
        onClick={() =>
          onStart({
            battingTeam,
            overs: first ? first.overs : overs,
            striker: openers[0],
            nonStriker: openers[1],
            bowler: bowler!,
          })
        }
      >
        {first ? 'Start second innings' : 'Start scoring'}
      </button>
    </>
  )
}

function Choice({
  label,
  hint,
  options,
  chosen,
  disabled = [],
  onPick,
}: {
  label: string
  hint?: string
  options: { id: string; name: string; note?: string }[]
  chosen: string[]
  disabled?: string[]
  onPick: (id: string) => void
}) {
  return (
    <div className={styles.panel} role="group" aria-label={label}>
      <p className={ui.label}>{label}</p>
      {hint && <p className={ui.caption}>{hint}</p>}
      <div className={styles.chips}>
        {options.map((o) => {
          const on = chosen.includes(o.id)
          return (
            <button
              key={o.id}
              type="button"
              className={cx(ui.btn, ui.sm, ui.auto, on ? ui.selected : ui.secondary)}
              aria-pressed={on}
              disabled={disabled.includes(o.id)}
              onClick={() => onPick(o.id)}
            >
              {o.name}
              {o.note ? ` (${o.note})` : ''}
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- the scorer's pad

const RUNS = [0, 1, 2, 3, 4, 6]
const runsName = (n: number) => (n === 1 ? '1 run' : `${n} runs`)
const keyClass = (n: number) => (n === 6 ? styles.keySix : n === 4 ? styles.keyFour : styles.key)

function Pad({
  ctx,
  score,
  innings,
  busy,
  sheet,
  setSheet,
  onBall,
  onUndo,
  onBowler,
}: {
  ctx: Ctx
  score: Score
  innings: Innings
  busy: boolean
  sheet: SheetState
  setSheet: (s: SheetState) => void
  onBall: (ball: BallInput) => void
  onUndo: () => void
  onBowler: (id: string) => void
}) {
  const needBowler = !innings.bowler_id
  return (
    <>
      <ScoreHead ctx={ctx} score={score} innings={innings} />
      <Crease ctx={ctx} innings={innings} />
      {innings.free_hit && <p className={styles.freeHit}>Free hit</p>}
      <div className={styles.pad} role="group" aria-label="Runs off the bat">
        {RUNS.map((n) => (
          <button
            key={n}
            type="button"
            className={keyClass(n)}
            aria-label={runsName(n)}
            disabled={busy || needBowler}
            onClick={() => onBall({ runs: n })}
          >
            {n}
          </button>
        ))}
      </div>
      <div className={styles.extras}>
        <button
          type="button"
          className={BTN_2}
          disabled={busy || needBowler}
          onClick={() => setSheet({ kind: 'extra', extra: 'wide' })}
        >
          Wide
        </button>
        <button
          type="button"
          className={BTN_2}
          disabled={busy || needBowler}
          onClick={() => setSheet({ kind: 'extra', extra: 'no_ball' })}
        >
          No ball
        </button>
        <button
          type="button"
          className={cx(ui.btn, ui.danger, ui.sm)}
          disabled={busy || needBowler}
          onClick={() => setSheet({ kind: 'wicket', extra: null, runs: 0, extraRuns: 0 })}
        >
          Wicket
        </button>
      </div>
      <p className={ui.caption}>
        Need to hand over? Anyone in the match can tap “Take over scoring” on their phone.
      </p>

      {needBowler ? (
        <BowlerSheet ctx={ctx} innings={innings} busy={busy} onPick={onBowler} onUndo={onUndo} />
      ) : sheet?.kind === 'extra' ? (
        <ExtraSheet
          ctx={ctx}
          innings={innings}
          extra={sheet.extra}
          busy={busy}
          onDone={onBall}
          onWicket={(runs, extraRuns) =>
            setSheet({ kind: 'wicket', extra: sheet.extra, runs, extraRuns })
          }
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === 'wicket' ? (
        <WicketSheet
          key={`${sheet.extra}-${sheet.runs}-${sheet.extraRuns}`}
          ctx={ctx}
          innings={innings}
          extra={sheet.extra}
          runs={sheet.runs}
          extraRuns={sheet.extraRuns}
          busy={busy}
          onOut={onBall}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  )
}

// A bottom sheet over the pad. With onClose, a tap on the dimmed area or Escape closes it; the
// over-end sheet has none, because the next bowler must be picked.
function Sheet({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose?: () => void
}) {
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      className={styles.scrim}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  )
}

function ExtraSheet({
  ctx,
  innings,
  extra,
  busy,
  onDone,
  onWicket,
  onClose,
}: {
  ctx: Ctx
  innings: Innings
  extra: Extra
  busy: boolean
  onDone: (ball: BallInput) => void
  onWicket: (runs: number, extraRuns: number) => void
  onClose: () => void
}) {
  const [n, setN] = useState(0)
  const wide = extra === 'wide'
  const options = wide ? [0, 1, 2, 3, 4] : RUNS
  return (
    <Sheet title={wide ? 'Wide · runs run?' : 'No ball · runs off the bat?'} onClose={onClose}>
      <div className={styles.pad} role="group" aria-label={wide ? 'Runs run' : 'Runs off the bat'}>
        {options.map((r) => (
          <button
            key={r}
            type="button"
            className={cx(keyClass(r), r === n && styles.keyOn)}
            aria-label={runsName(r)}
            aria-pressed={r === n}
            onClick={() => setN(r)}
          >
            {r}
          </button>
        ))}
      </div>
      <div className={styles.panel}>
        <div className={styles.line}>
          <span>{wide ? 'Wide' : 'No ball'}</span>
          <span>
            +{PENALTY} <span className={styles.dim}>extra</span>
          </span>
        </div>
        {n > 0 && (
          <div className={styles.line}>
            <span>{wide ? 'Runs run' : ctx.nameOf(innings.striker_id)}</span>
            <span>
              +{n} <span className={styles.dim}>{wide ? 'extras' : 'to their runs'}</span>
            </span>
          </div>
        )}
        <hr className={styles.sep} />
        <div className={styles.line}>
          <strong>This ball</strong>
          <strong>+{PENALTY + n} · bowled again</strong>
        </div>
      </div>
      <button
        type="button"
        className={styles.linkButton}
        onClick={() => onWicket(wide ? 0 : n, wide ? n : 0)}
      >
        Run out on this ball? Wicket ›
      </button>
      <button
        type="button"
        className={BTN}
        disabled={busy}
        onClick={() =>
          onDone(wide ? { runs: 0, extra, extraRuns: n } : { runs: n, extra, extraRuns: 0 })
        }
      >
        Done
      </button>
      <button type="button" className={BTN_2} onClick={onClose}>
        Cancel
      </button>
    </Sheet>
  )
}

function WicketSheet({
  ctx,
  innings,
  extra,
  runs,
  extraRuns,
  busy,
  onOut,
  onClose,
}: {
  ctx: Ctx
  innings: Innings
  extra: Extra | null
  runs: number
  extraRuns: number
  busy: boolean
  onOut: (ball: BallInput) => void
  onClose: () => void
}) {
  const kinds = allowedWickets(extra, innings.free_hit)
  const [kind, setKind] = useState<WicketKind | null>(kinds.length === 1 ? kinds[0] : null)
  const [outId, setOutId] = useState<string | null>(innings.striker_id)
  const [fielder, setFielder] = useState<string | null>(null)
  // Runs completed before a run out: on a wide they are runs run, otherwise off the bat.
  const [completed, setCompleted] = useState(extra === 'wide' ? extraRuns : runs)
  const [next, setNext] = useState<string | null>(null)
  const last = lastWicket(innings, ctx.participants)
  const fielding = sideOf(ctx.participants, other(innings.batting_team))
  const comingIn = nextBatters(innings, ctx.participants)
  const runOut = kind === 'run_out'
  const ready = !!kind && (kind !== 'caught' || !!fielder) && (last || !!next)
  const who = runOut ? outId : innings.striker_id

  const out = () => {
    const ball: BallInput = {
      extra,
      wicket: kind,
      runs: extra === 'wide' ? 0 : runOut ? completed : 0,
      extraRuns: extra === 'wide' ? (runOut ? completed : 0) : 0,
      outId: who,
      fielderId: kind === 'bowled' ? null : fielder,
      nextBatter: last ? null : next,
    }
    onOut(ball)
  }

  return (
    <Sheet title={kind && who ? `How was ${ctx.nameOf(who)} out?` : 'Wicket'} onClose={onClose}>
      {extra && (
        <p className={ui.caption}>
          On a {extra === 'wide' ? 'wide' : 'no ball'}
          {innings.free_hit ? ' (free hit)' : ''}: only{' '}
          {kinds.map((k) => WICKET_NAMES[k].toLowerCase()).join(' or ')}.
        </p>
      )}
      {!extra && innings.free_hit && <p className={ui.caption}>Free hit: only a run out.</p>}
      <Choice
        label="How out"
        options={kinds.map((k) => ({ id: k, name: WICKET_NAMES[k] }))}
        chosen={kind ? [kind] : []}
        onPick={(id) => setKind(id as WicketKind)}
      />
      {runOut && (
        <>
          <Choice
            label="Who’s out"
            options={[innings.striker_id, innings.non_striker_id]
              .filter((id): id is string => !!id)
              .map((id) => ({ id, name: ctx.nameOf(id) }))}
            chosen={outId ? [outId] : []}
            onPick={setOutId}
          />
          <Choice
            label="Runs completed"
            options={(extra === 'wide' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]).map((r) => ({
              id: String(r),
              name: String(r),
            }))}
            chosen={[String(completed)]}
            onPick={(id) => setCompleted(Number(id))}
          />
        </>
      )}
      {kind && kind !== 'bowled' && (
        <Choice
          label={
            kind === 'caught'
              ? 'Caught by'
              : kind === 'stumped'
                ? 'Stumped by'
                : 'Fielder (optional)'
          }
          options={fielding.map((id) => ({ id, name: ctx.nameOf(id) }))}
          chosen={fielder ? [fielder] : []}
          onPick={(id) => setFielder(fielder === id ? null : id)}
        />
      )}
      {last ? (
        <p className={ui.caption}>That’s the last wicket. The innings ends.</p>
      ) : (
        <Choice
          label="Next batter"
          options={comingIn.map((id) => ({ id, name: ctx.nameOf(id) }))}
          chosen={next ? [next] : []}
          onPick={setNext}
        />
      )}
      <button
        type="button"
        className={cx(ui.btn, ui.danger)}
        disabled={!ready || busy}
        onClick={out}
      >
        Out
      </button>
      <button type="button" className={BTN_2} onClick={onClose}>
        Cancel
      </button>
    </Sheet>
  )
}

function BowlerSheet({
  ctx,
  innings,
  busy,
  onPick,
  onUndo,
}: {
  ctx: Ctx
  innings: Innings
  busy: boolean
  onPick: (id: string) => void
  onUndo: () => void
}) {
  const fielding = sideOf(ctx.participants, other(innings.batting_team))
  const last = innings.last_over_bowler_id
  return (
    <Sheet title="Who bowls next?">
      <p className={ui.caption}>
        End of over {overLabel(innings.legal_balls)}. {ctx.teamName(innings.batting_team)}{' '}
        {total(innings)}.
      </p>
      <Choice
        label="Bowler"
        options={fielding.map((id) => ({
          id,
          name: ctx.nameOf(id),
          note: id === last ? 'bowled last over' : undefined,
        }))}
        chosen={[]}
        disabled={busy ? fielding : last ? [last] : []}
        onPick={onPick}
      />
      <UndoButton busy={busy} onUndo={onUndo} />
    </Sheet>
  )
}

// ---------------------------------------------------------------- the scorer's header and crease

/** "Team Priya · over 4, ball 5" over the total; on the right what's needed, or what's left. */
function ScoreHead({ ctx, score, innings }: { ctx: Ctx; score: Score; innings: Innings }) {
  const legal = innings.legal_balls
  const left = ballsLeft(innings)
  const chasing = innings.number === 2 && score.target != null
  return (
    <div className={styles.head}>
      <div className={styles.headLeft}>
        <p className={ui.caption}>
          {ctx.teamName(innings.batting_team)} · over {Math.floor(legal / 6) + 1}, ball{' '}
          {(legal % 6) + 1}
        </p>
        <p className={ui.scoreXl} aria-live="polite">
          {total(innings)}
        </p>
      </div>
      <div className={styles.headRight}>
        {chasing ? (
          <>
            <p className={ui.caption}>Need</p>
            <p className={ui.scoreL}>
              {Math.max(0, score.target! - innings.runs)} off {left}
            </p>
          </>
        ) : (
          <>
            <p className={ui.caption}>
              {left} {left === 1 ? 'ball' : 'balls'} left
            </p>
            <p className={ui.scoreL}>
              {overLabel(legal)} <span className={ui.vs}>of</span> {innings.overs}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

function dotClassFor(runs: number, extra: Extra | null, wicket: WicketKind | null) {
  if (wicket) return styles.dotOut
  if (extra) return styles.dotExtra
  if (runs === 6) return styles.dotSix
  if (runs === 4) return styles.dotFour
  return styles.dot
}
const dotClass = (ball: Ball) => dotClassFor(ball.runs, ball.extra, ball.wicket)

/** This over's balls as small cricket balls, with dashed slots for the legal balls still to come. */
function ThisOver({ innings }: { innings: Innings }) {
  const bowled = innings.this_over.filter((b) => b.legal).length
  const empty = Math.max(0, 6 - bowled)
  return (
    <ol className={styles.dots} aria-label="This over">
      {innings.this_over.length === 0 && <li className={ui.srOnly}>New over</li>}
      {innings.this_over.map((b) => (
        <li key={b.seq} className={dotClass(b)}>
          {ballLabel(b)}
        </li>
      ))}
      {Array.from({ length: empty }, (_, i) => (
        <li key={`e${i}`} className={styles.dotEmpty} aria-hidden="true" />
      ))}
    </ol>
  )
}

// The crease (The Ground, screen 5; v3 fixes 26–27): the two batters at either end of the pitch,
// the striker marked with a gold ball, each label on one line. Under it, the bowler and this over.
function Crease({ ctx, innings }: { ctx: Ctx; innings: Innings }) {
  const batter = (id: string | null, onStrike: boolean) => {
    if (!id) return null
    const b = innings.batters.find((x) => x.player_id === id)
    return (
      <li className={styles.atCrease} key={id}>
        <Counter
          name={ctx.nameOf(id)}
          side={innings.batting_team}
          showName={false}
          onStrike={onStrike}
          me={id === ctx.meId}
        />
        <span className={styles.creaseLabel}>
          <b>{ctx.nameOf(id)}</b> {b?.runs ?? 0} ({b?.balls ?? 0})
          {onStrike && <span className={ui.srOnly}> (on strike)</span>}
        </span>
      </li>
    )
  }
  const bowler = innings.bowlers.find((b) => b.player_id === innings.bowler_id)
  return (
    <>
      <Court className={styles.crease}>
        <span className={styles.creasePitch} aria-hidden="true" />
        <ul className={styles.creaseList} aria-label="At the crease">
          {batter(innings.striker_id, true)}
          {batter(innings.non_striker_id, false)}
        </ul>
      </Court>
      <div className={styles.overRow}>
        <p className={ui.caption}>
          <b className={styles.bowlerName}>
            {innings.bowler_id ? ctx.nameOf(innings.bowler_id) : 'New bowler'}
          </b>{' '}
          bowling
          {bowler && (
            <span className={styles.figures}>
              {' '}
              · {overLabel(bowler.legal_balls)}-{bowler.runs}-{bowler.wickets}
            </span>
          )}
        </p>
        <ThisOver innings={innings} />
      </div>
    </>
  )
}

// ---------------------------------------------------------------- everyone else

// Everyone else (The Ground, screen 6, approved 2026-11-16): square and sober like a TV or
// newspaper scorecard. A thin strip of ground shows who's at the crease; under it the total, the
// target, innings tabs, and proper batting and bowling tables with hairline rules.
function LiveView({ ctx, score }: { ctx: Ctx; score: Score }) {
  const cur = currentInnings(score)
  const [shown, setShown] = useState<number | null>(null)
  const inn = score.innings.find((i) => i.number === shown) ?? cur
  const need = needText(score)
  const rrr = requiredRate(score)
  const crr = runRate(cur)
  const headline = score.result
    ? resultText(score.result, ctx.teamName)
    : (need &&
        `${ctx.teamName(cur.batting_team)} ${need.charAt(0).toLowerCase()}${need.slice(1)}`) ||
      (cur.ended && cur.number === 1
        ? `Innings break · ${ctx.teamName(other(cur.batting_team))} need ${score.target ?? cur.runs + 1}`
        : `${ctx.teamName(cur.batting_team)} batting`)
  const atCrease = !cur.ended && !score.result
  const striker = cur.batters.find((b) => b.player_id === cur.striker_id)
  const nonStriker = cur.batters.find((b) => b.player_id === cur.non_striker_id)
  const bowler = cur.bowlers.find((b) => b.player_id === cur.bowler_id)

  return (
    <div className={styles.bcast}>
      {atCrease && (
        <div className={styles.bStrip} aria-label="At the crease" role="group">
          <span className={styles.bStripPitch} aria-hidden="true" />
          {striker && (
            <span className={`${styles.bWho} ${styles.bWhoL}`}>
              {ctx.nameOf(striker.player_id)} *{' '}
              <b>
                {striker.runs} ({striker.balls})
              </b>
            </span>
          )}
          {nonStriker && (
            <span className={`${styles.bWho} ${styles.bWhoR}`}>
              {ctx.nameOf(nonStriker.player_id)}{' '}
              <b>
                {nonStriker.runs} ({nonStriker.balls})
              </b>
            </span>
          )}
          {bowler && (
            <span className={`${styles.bWho} ${styles.bWhoB}`}>
              {ctx.nameOf(bowler.player_id)}{' '}
              <b>
                {overLabel(bowler.legal_balls)}–{bowler.runs}–{bowler.wickets}
              </b>
            </span>
          )}
        </div>
      )}
      <div className={styles.bHead}>
        <div>
          <p className={styles.bLabel}>
            {ctx.teamName(cur.batting_team)} · {cur.number === 1 ? '1st' : '2nd'} innings
          </p>
          <p className={styles.bTotalRow}>
            <span className={styles.bTotal}>{total(cur)}</span>
            <span className={styles.bOvers}>{overLabel(cur.legal_balls)} ov</span>
          </p>
        </div>
        <div className={styles.bReq}>
          {score.target != null && !score.result && cur.number === 2 ? (
            <>
              <span>Target {score.target}</span>
              <span className={styles.bReqBig}>
                {Math.max(0, score.target - cur.runs)} off {ballsLeft(cur)}
              </span>
              {rrr && <span>Req. rate {rrr}</span>}
            </>
          ) : (
            crr && <span>Run rate {crr}</span>
          )}
        </div>
      </div>
      <p className={styles.bHeadline} aria-live="polite">
        {headline}
      </p>
      {atCrease && cur.free_hit && <p className={styles.bFreeHit}>Free hit</p>}
      {atCrease && (
        <div className={styles.bOver}>
          <span className={styles.bSmall}>This over</span>
          <ThisOver innings={cur} />
        </div>
      )}
      <h2 className={ui.srOnly}>Full scorecard</h2>
      {score.innings.length > 1 && (
        <div className={styles.bTabs} role="group" aria-label="Innings">
          {score.innings.map((i) => (
            <button
              key={i.number}
              type="button"
              aria-pressed={i === inn}
              className={i === inn ? styles.bTabOn : styles.bTab}
              onClick={() => setShown(i.number)}
            >
              {`${ctx.teamName(i.batting_team)} ${total(i)}`}
            </button>
          ))}
        </div>
      )}
      <Scorecard ctx={ctx} innings={inn} />
    </div>
  )
}

function Scorecard({ ctx, innings }: { ctx: Ctx; innings: Innings }) {
  const toBat = yetToBat(innings, ctx.participants)
  const out = outBatters(innings)
  return (
    <div>
      <table className={styles.table}>
        <caption className={ui.srOnly}>Batting: {ctx.teamName(innings.batting_team)}</caption>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col">R</th>
            <th scope="col">B</th>
            <th scope="col">4s</th>
            <th scope="col">6s</th>
            <th scope="col">SR</th>
          </tr>
        </thead>
        <tbody>
          {innings.batters.map((b) => {
            const here =
              !innings.ended &&
              (b.player_id === innings.striker_id || b.player_id === innings.non_striker_id)
            return (
              <tr key={b.player_id} className={here ? styles.rowOn : undefined}>
                <td>
                  <Link to={`/players/${b.player_id}`} className={styles.who}>
                    {ctx.nameOf(b.player_id)}
                    {b.player_id === innings.striker_id && !innings.ended ? ' *' : ''}
                  </Link>
                  <span className={styles.how}>{howOutText(b, ctx.nameOf)}</span>
                </td>
                <td className={styles.num}>{b.runs}</td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{strikeRate(b)}</td>
              </tr>
            )
          })}
          <tr className={styles.rowSum}>
            <td>Extras</td>
            <td>{innings.extras}</td>
            <td colSpan={4} className={styles.sumTotal}>
              {`Total ${total(innings)} (${overLabel(innings.legal_balls)} ov)`}
            </td>
          </tr>
        </tbody>
      </table>
      {(toBat.length > 0 || out.length > 0) && (
        <p className={styles.fow}>
          {toBat.length > 0 && (
            <>
              <b>Yet to bat</b> {toBat.map((id) => ctx.nameOf(id)).join(', ')}
            </>
          )}
          {toBat.length > 0 && out.length > 0 && ' · '}
          {out.length > 0 && (
            <>
              <b>Out</b> {out.map((b) => `${ctx.nameOf(b.player_id)} ${b.runs}`).join(', ')}
            </>
          )}
        </p>
      )}
      <table className={styles.table}>
        <caption className={ui.srOnly}>Bowling</caption>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col">O</th>
            <th scope="col">R</th>
            <th scope="col">W</th>
            <th scope="col">Econ</th>
          </tr>
        </thead>
        <tbody>
          {innings.bowlers.map((b) => (
            <tr
              key={b.player_id}
              className={
                !innings.ended && b.player_id === innings.bowler_id ? styles.rowOn : undefined
              }
            >
              <td>
                <Link to={`/players/${b.player_id}`} className={styles.who}>
                  {ctx.nameOf(b.player_id)}
                </Link>
              </td>
              <td>{overLabel(b.legal_balls)}</td>
              <td>{b.runs}</td>
              <td className={styles.num}>{b.wickets}</td>
              <td>{economy(b)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The Match screen's score card (Live and Over stages). */
export function MatchScoreCard({
  score,
  match,
  nameOf,
  meId,
  amIn,
}: {
  score: Score | null | undefined
  match: Match
  nameOf: Names
  meId: string | undefined
  amIn: boolean
}) {
  const live = match.status === 'live'
  const link = `/matches/${match.id}/score`
  if (!score) {
    return live && amIn ? (
      <Link to={link} className={BTN}>
        Score this match
      </Link>
    ) : null
  }
  const teamName = (team: Team) => teamLabel(team, match, nameOf)
  const cur = currentInnings(score)
  const need = needText(score)
  return (
    <div className={styles.panel}>
      {score.innings.map((inn) => (
        <div key={inn.number} className={styles.line}>
          <span>{teamName(inn.batting_team)}</span>
          <span>
            <span className={ui.scoreM}>{total(inn)}</span>{' '}
            <span className={styles.dim}>({overLabel(inn.legal_balls)})</span>
          </span>
        </div>
      ))}
      <p className={ui.headline}>
        {score.result
          ? resultText(score.result, teamName)
          : (need ??
            (cur.ended && cur.number === 1
              ? `Target ${score.target ?? cur.runs + 1}`
              : `${teamName(cur.batting_team)} batting`))}
      </p>
      <Link to={link} className={BTN_2}>
        {live && score.scorer_id === meId
          ? 'Open scoring ›'
          : live
            ? 'Live score ›'
            : 'Scorecard ›'}
      </Link>
    </div>
  )
}
