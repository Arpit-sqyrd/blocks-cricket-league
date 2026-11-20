import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { playersQuery, showTips, useMe } from '../auth/session.ts'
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
import { photoOf } from '../lib/players.ts'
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
import { Icon } from '../components/Icon.tsx'
import { TitleBar } from '../components/TitleBar.tsx'
import ui from '../styles/ui.module.css'
import styles from './Score.module.css'

// Live score (docs/superpowers/specs/2026-11-10-live-score-design.md): the scorer's setup, pad,
// extras and wicket sheets, and the read-only live view for everyone else. The database counts
// every run and decides every rule; this screen only sends what happened on each ball.
// Look: design-reference/match-day.html (Phase 6i, Task 47): "Before the first ball", "Scoring"
// and "Innings break", with the Wide, No ball, Out and "Who bowls next?" sheets.
// Task 48: spectators only watch; "on strike" and the No ball rule are first-visit tips; the
// scorer's screen stays awake while scoring.

type Names = (id: string | null | undefined) => string
type Ctx = {
  match: Match
  participants: Participant[]
  nameOf: Names
  teamName: (team: Team) => string
  meId: string | undefined
  /** First-visit tips (Task 48): shown until your 2nd match. */
  tips: boolean
  /** A player's photo URL, or null for the initial. */
  photo: (id: string) => string | null
}
type SheetState = null | { kind: 'extra'; extra: Extra } | { kind: 'wicket'; extra: Extra | null }
/** The short message after each ball. It never carries Undo: that lives top right (DAY-05). */
type Toast = { id: number; text: string; dot?: { label: string; className: string } }

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')
const BTN = cx(ui.btn, ui.primary)
const BTN_2 = cx(ui.btn, ui.secondary, ui.sm)
const TOAST_MS = 4_000

type Lock = { release: () => Promise<void> }
type WakeLockApi = { request: (type: 'screen') => Promise<Lock> }

/**
 * Task 48 (PROF-14): keep the scorer's screen on while `active` (Screen Wake Lock API, where the
 * browser has it). The browser drops the lock when the app goes to the back, so it's taken again
 * when the page is visible; released when scoring ends or the screen closes. Errors are ignored:
 * at worst the phone dims as it always did.
 */
function useWakeLock(active: boolean) {
  useEffect(() => {
    const wakeLock = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock
    if (!active || !wakeLock) return
    let lock: Lock | null = null
    let done = false
    const take = () => {
      Promise.resolve()
        .then(() => wakeLock.request('screen'))
        .then(
          (taken) => {
            if (done) void taken.release().catch(() => {})
            else lock = taken
          },
          () => {},
        )
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') take()
    }
    take()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release().catch(() => {})
      lock = null
    }
  }, [active])
}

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
  // At the innings break the scorer taps "Start second innings" to get its openers and bowler.
  const [secondSetup, setSecondSetup] = useState(false)
  // You're the scorer of a live match: keep the screen awake (Task 48).
  useWakeLock(live && !!score.data && score.data.scorer_id === me?.id)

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
    // Loading keeps the final shape (UX-14): the score header, the batters and the keys.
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
          <span className={cx(ui.skel, styles.skBatters)} />
          <span className={cx(ui.skel, styles.skRow)} />
          <span className={cx(ui.skel, styles.skKeys)} />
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
    tips: showTips(me),
    photo: (id) => photoOf(players.data, id),
  }
  // Spectators (Task 48) watch: no scoring and no take over.
  const amIn =
    me?.kind !== 'spectator' && participants.some((p) => p.player_id === me?.id && !p.left_at)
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
        setSecondSetup(false)
        if (said) setToast({ id: Date.now(), ...said })
      },
    )
  }
  const undo = () =>
    run(
      () => api.undoBall(matchId),
      () => {
        setSheet(null)
        setSecondSetup(false)
        setToast({ id: Date.now(), text: 'Last ball undone' })
      },
    )
  const start = (setup: SetupValues) =>
    run(
      () => api.startInnings(matchId, setup),
      () => {
        setSecondSetup(false)
        setToast(null)
      },
    )

  const alert = (
    <p className={styles.error} role="alert">
      {act.error ? errorMessage(act.error) : null}
    </p>
  )
  // Each branch fills `content`: a body, and for the setup and the break a foot with one main
  // button at the bottom.
  const inBody = (children: ReactNode) => (
    <div className={styles.body}>
      {children}
      {alert}
    </div>
  )
  let content: ReactNode
  let right: ReactNode = null
  let padding = false
  if (!sc) {
    content =
      live && amIn ? (
        <Setup ctx={ctx} first={null} target={null} busy={busy} alert={alert} onStart={start} />
      ) : (
        inBody(
          <p className={ui.caption}>
            {live ? 'Nobody’s scoring yet.' : 'This match wasn’t scored.'}
          </p>,
        )
      )
  } else if (live && sc.scorer_id === me?.id) {
    const cur = currentInnings(sc)
    if (!cur.ended) {
      padding = true
      // Undo has one home: the icon top right (the over-end sheet has its own while it's up).
      if (cur.bowler_id)
        right = (
          <button
            type="button"
            className={ui.iconBtn}
            aria-label="Undo last ball"
            disabled={busy}
            onClick={undo}
          >
            <Icon name="undo" />
          </button>
        )
      content = inBody(
        <Pad
          ctx={ctx}
          score={sc}
          innings={cur}
          busy={busy}
          sheet={sheet}
          setSheet={setSheet}
          onBall={record}
          onUndo={undo}
          onBowler={(id) => run(() => api.setBowler(matchId, id))}
        />,
      )
    } else if (cur.number === 1) {
      const target = sc.target ?? cur.runs + 1
      content = secondSetup ? (
        <Setup ctx={ctx} first={cur} target={target} busy={busy} alert={alert} onStart={start} />
      ) : (
        <InningsBreak
          ctx={ctx}
          innings={cur}
          target={target}
          busy={busy}
          alert={alert}
          onSecond={() => setSecondSetup(true)}
          onUndo={undo}
        />
      )
    } else {
      // The chase is over: the result is on the scorecard; the Match screen takes it from here.
      content = inBody(
        <>
          <LiveView ctx={ctx} score={sc} />
          <Link to={`/matches/${matchId}`} className={BTN}>
            See the result
          </Link>
          <UndoButton busy={busy} onUndo={undo} />
        </>,
      )
    }
  } else {
    content = inBody(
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
      </>,
    )
  }

  return (
    <section className={cx(styles.screen, padding && styles.screenPad)}>
      {bar(right)}
      {content}
      {/* Always in the page so screen readers hear each new message. The dot's label is drawn by
          CSS, not text, so the message reads as just its words ("2 runs to Karan", not "22 runs
          to Karan": smoke test 2026-11-20). */}
      <div className={styles.toastRegion} role="status">
        {toast && (
          <div className={styles.toast} key={toast.id}>
            {toast.dot && (
              <span
                className={cx(styles.toastDot, toast.dot.className)}
                data-label={toast.dot.label}
                aria-hidden="true"
              />
            )}
            <span className={ui.grow}>{toast.text}</span>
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

const runsName = (n: number) => (n === 1 ? '1 run' : `${n} runs`)

/** What the message says about the ball just recorded: "2 runs to Aman", "Out: Aman, caught". */
function ballToast(ball: BallInput, innings: Innings, nameOf: Names): Omit<Toast, 'id'> {
  const striker = nameOf(innings.striker_id)
  const extraRuns = ball.extraRuns ?? 0
  const dot = {
    label: ballLabel({
      runs: ball.runs,
      extra: ball.extra ?? null,
      // The server adds the penalty to a wide's extra runs; the label takes it off again.
      extra_runs: ball.extra === 'wide' ? PENALTY + extraRuns : extraRuns,
      wicket: ball.wicket ?? null,
    }),
    className: dotClassFor(ball.runs, ball.extra ?? null, ball.wicket ?? null),
  }
  if (ball.wicket)
    return {
      text: `Out: ${nameOf(ball.outId ?? innings.striker_id)}, ${WICKET_NAMES[ball.wicket].toLowerCase()}`,
      dot,
    }
  if (ball.extra === 'wide') return { text: extraRuns > 0 ? `Wide + ${extraRuns}` : 'Wide', dot }
  if (ball.extra === 'no_ball')
    return { text: ball.runs > 0 ? `No ball + ${ball.runs} to ${striker}` : 'No ball', dot }
  // A dot ball needs no name (copy-audit.json); runs keep the batter's.
  if (ball.runs === 0) return { text: 'Dot ball', dot }
  const words = ball.runs === 4 ? 'Four' : ball.runs === 6 ? 'Six' : runsName(ball.runs)
  return { text: `${words} to ${striker}`, dot }
}

// ---------------------------------------------------------------- before the first ball

type SetupValues = {
  battingTeam: Team
  overs: number
  striker: string
  nonStriker: string
  bowler: string
}

/** Filled in for you: the first two of the batting side open, the last of the other side bowls. */
function defaults(participants: Participant[], battingTeam: Team) {
  const bowling = sideOf(participants, other(battingTeam))
  return {
    openers: sideOf(participants, battingTeam).slice(0, 2),
    bowler: bowling[bowling.length - 1] ?? null,
  }
}

function Setup({
  ctx,
  first,
  target,
  busy,
  alert,
  onStart,
}: {
  ctx: Ctx
  /** The first innings, when this sets up the second. */
  first: Innings | null
  target: number | null
  busy: boolean
  alert: ReactNode
  onStart: (setup: SetupValues) => void
}) {
  const [overs, setOvers] = useState(6)
  const [chosenTeam, setChosenTeam] = useState<Team>('A')
  const battingTeam = first ? other(first.batting_team) : chosenTeam
  const [picks, setPicks] = useState(() => defaults(ctx.participants, battingTeam))
  const { openers, bowler } = picks
  const batting = sideOf(ctx.participants, battingTeam)
  const bowling = sideOf(ctx.participants, other(battingTeam))
  const ready = openers.length === 2 && !!bowler

  const pickTeam = (team: Team) => {
    setChosenTeam(team)
    setPicks(defaults(ctx.participants, team))
  }
  // Tap a chosen opener to drop them; with two chosen, a third tap replaces the earlier pick.
  const pickOpener = (id: string) =>
    setPicks({
      ...picks,
      openers: openers.includes(id)
        ? openers.filter((x) => x !== id)
        : openers.length < 2
          ? [...openers, id]
          : [openers[1], id],
    })

  return (
    <>
      <div className={styles.body}>
        <div>
          {/* The target was on the break screen just before (copy-regulars.json). */}
          <h2 className={ui.title}>{first ? 'Second innings' : 'First innings'}</h2>
          {first && <p className={ui.srOnly}>{`${ctx.teamName(battingTeam)} need ${target}`}</p>}
        </div>
        {!first && (
          <>
            <div className={styles.field}>
              <p className={ui.label} id="overs-label">
                Overs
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
                <span className={styles.stepNum} aria-live="polite">
                  {overs}
                </span>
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
            <div className={styles.field} role="group" aria-label="Batting first">
              <p className={ui.label}>Batting first</p>
              <div className={ui.seg}>
                {(['A', 'B'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={ui.segItem}
                    aria-pressed={chosenTeam === t}
                    onClick={() => pickTeam(t)}
                  >
                    {ctx.teamName(t)}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        <Chips
          ctx={ctx}
          group="Opening batters"
          label={`Openers · ${ctx.teamName(battingTeam)} · pick 2`}
          hint={openers.length === 2 ? `${ctx.nameOf(openers[0])} on strike` : undefined}
          team={battingTeam}
          ids={batting}
          chosen={openers}
          onPick={pickOpener}
        />
        <Chips
          ctx={ctx}
          group="Opening bowler"
          label={`Opening bowler · ${ctx.teamName(other(battingTeam))}`}
          team={other(battingTeam)}
          ids={bowling}
          chosen={bowler ? [bowler] : []}
          onPick={(id) => setPicks({ ...picks, bowler: id })}
        />
        {alert}
      </div>
      <div className={styles.foot}>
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
          Start scoring
        </button>
      </div>
    </>
  )
}

/** Name chips with each player's team counter, as in the prototype's setup. */
function Chips({
  ctx,
  group,
  label,
  hint,
  team,
  ids,
  chosen,
  onPick,
}: {
  ctx: Ctx
  /** The group's accessible name (kept short and stable for tests). */
  group: string
  label: string
  hint?: string
  team: Team
  ids: string[]
  chosen: string[]
  onPick: (id: string) => void
}) {
  return (
    <div className={styles.field} role="group" aria-label={group}>
      <p className={ui.label}>{label}</p>
      <div className={styles.chips}>
        {ids.map((id) => {
          const name = ctx.nameOf(id)
          return (
            <button
              key={id}
              type="button"
              className={styles.chip}
              aria-pressed={chosen.includes(id)}
              onClick={() => onPick(id)}
            >
              <span
                className={cx(styles.disc, team === 'A' ? styles.discA : styles.discB)}
                aria-hidden="true"
              >
                {ctx.photo(id) ? (
                  <img className={styles.discPhoto} src={ctx.photo(id)!} alt="" />
                ) : (
                  name.slice(0, 1).toUpperCase()
                )}
              </span>
              {name}
            </button>
          )
        })}
      </div>
      {hint && <p className={ui.caption}>{hint}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- innings break

function InningsBreak({
  ctx,
  innings,
  target,
  busy,
  alert,
  onSecond,
  onUndo,
}: {
  ctx: Ctx
  innings: Innings
  target: number
  busy: boolean
  alert: ReactNode
  onSecond: () => void
  onUndo: () => void
}) {
  const overs = overLabel(innings.legal_balls)
  return (
    <>
      <div className={cx(styles.body, styles.bodyCentre)}>
        <div className={styles.result}>
          <p className={ui.label}>Innings break</p>
          <p className={styles.resultNum}>{total(innings)}</p>
          <p className={styles.cap}>
            {ctx.teamName(innings.batting_team)} · {overs} {overs === '1' ? 'over' : 'overs'}
          </p>
          <p className={styles.resultLine}>
            {ctx.teamName(other(innings.batting_team))} need {target} to win
          </p>
          <p className={styles.cap}>from {innings.overs * 6} balls</p>
        </div>
        {alert}
      </div>
      <div className={styles.foot}>
        <button type="button" className={BTN} disabled={busy} onClick={onSecond}>
          Start second innings
        </button>
        <UndoButton busy={busy} onUndo={onUndo} />
      </div>
    </>
  )
}

// ---------------------------------------------------------------- the scorer's pad

const RUNS = [0, 1, 2, 3, 4, 6]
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
  const off = busy || needBowler
  return (
    <>
      <ScoreHead ctx={ctx} score={score} innings={innings} />
      <Batters ctx={ctx} innings={innings} />
      <BowlerLine ctx={ctx} innings={innings} />
      {innings.free_hit && <p className={styles.freeHit}>Free hit</p>}
      <div className={styles.keys} role="group" aria-label="Runs off the bat">
        {RUNS.map((n) => (
          <button
            key={n}
            type="button"
            className={keyClass(n)}
            aria-label={runsName(n)}
            disabled={off}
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
          disabled={off}
          onClick={() => setSheet({ kind: 'extra', extra: 'wide' })}
        >
          Wide
        </button>
        <button
          type="button"
          className={BTN_2}
          disabled={off}
          onClick={() => setSheet({ kind: 'extra', extra: 'no_ball' })}
        >
          No ball
        </button>
        <button
          type="button"
          className={cx(ui.btn, ui.danger, ui.sm)}
          disabled={off}
          onClick={() => setSheet({ kind: 'wicket', extra: null })}
        >
          Out
        </button>
      </div>

      {needBowler ? (
        <BowlerSheet ctx={ctx} innings={innings} busy={busy} onPick={onBowler} onUndo={onUndo} />
      ) : sheet?.kind === 'extra' ? (
        <ExtraSheet
          ctx={ctx}
          innings={innings}
          extra={sheet.extra}
          busy={busy}
          onDone={onBall}
          onWicket={() => setSheet({ kind: 'wicket', extra: sheet.extra })}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === 'wicket' ? (
        <WicketSheet
          key={String(sheet.extra)}
          ctx={ctx}
          innings={innings}
          extra={sheet.extra}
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
        <h2 className={styles.sheetTitle}>{title}</h2>
        {children}
      </div>
    </div>
  )
}

/** A labelled grid of big options in a sheet: a choice (aria-pressed) or one-tap actions. */
function Opts({
  label,
  showLabel = true,
  four = false,
  options,
  chosen,
  disabled = [],
  onPick,
}: {
  label: string
  showLabel?: boolean
  four?: boolean
  options: { id: string; name: string; aria?: string }[]
  /** Omit for one-tap actions. */
  chosen?: (string | null)[]
  disabled?: string[]
  onPick: (id: string) => void
}) {
  return (
    <div className={styles.optGroup} role="group" aria-label={label}>
      {showLabel && <p className={ui.label}>{label}</p>}
      <div className={cx(styles.opts, four && styles.opts4)}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className={styles.opt}
            aria-label={o.aria}
            aria-pressed={chosen ? chosen.includes(o.id) : undefined}
            disabled={disabled.includes(o.id)}
            onClick={() => onPick(o.id)}
          >
            {o.name}
          </button>
        ))}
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
  onWicket: () => void
  onClose: () => void
}) {
  const wide = extra === 'wide'
  const options = wide ? [0, 1, 2, 3, 4] : RUNS
  const penalty = `${PENALTY} run${PENALTY === 1 ? '' : 's'} to the team`
  return (
    <Sheet title={wide ? 'Wide' : 'No ball'} onClose={onClose}>
      {/* The No ball rule is a first-visit tip; the wide's is gone for everyone (Task 48). */}
      {!wide && ctx.tips && (
        <p className={styles.cap}>
          {`${penalty}. Runs off the bat go to ${ctx.nameOf(innings.striker_id)}.`}
        </p>
      )}
      <Opts
        label={wide ? 'Runs they ran' : 'Runs off the bat'}
        four
        options={options.map((r) => ({ id: String(r), name: String(r), aria: runsName(r) }))}
        disabled={busy ? options.map(String) : []}
        onPick={(id) =>
          onDone(
            wide
              ? { runs: 0, extra, extraRuns: Number(id) }
              : { runs: Number(id), extra, extraRuns: 0 },
          )
        }
      />
      <button type="button" className={styles.linkButton} onClick={onWicket}>
        Out on this ball?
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
  busy,
  onOut,
  onClose,
}: {
  ctx: Ctx
  innings: Innings
  extra: Extra | null
  busy: boolean
  onOut: (ball: BallInput) => void
  onClose: () => void
}) {
  const kinds = allowedWickets(extra, innings.free_hit)
  const [kind, setKind] = useState<WicketKind | null>(kinds.length === 1 ? kinds[0] : null)
  const [outId, setOutId] = useState<string | null>(innings.striker_id)
  const [catcher, setCatcher] = useState<string | null>(null)
  // Runs completed before a run out: on a wide they are runs run, otherwise off the bat.
  const [completed, setCompleted] = useState(0)
  const [next, setNext] = useState<string | null>(null)
  const last = lastWicket(innings, ctx.participants)
  const fielding = sideOf(ctx.participants, other(innings.batting_team))
  const comingIn = nextBatters(innings, ctx.participants)
  const runOut = kind === 'run_out'
  // The server needs the catcher for a catch; the other fielders stay optional and unasked.
  const ready = !!kind && (kind !== 'caught' || !!catcher) && (last || !!next)
  const who = runOut ? outId : innings.striker_id
  const name = (id: string) => ({ id, name: ctx.nameOf(id) })

  const out = () =>
    onOut({
      extra,
      wicket: kind,
      runs: extra === 'wide' ? 0 : runOut ? completed : 0,
      extraRuns: extra === 'wide' ? (runOut ? completed : 0) : 0,
      outId: who,
      fielderId: kind === 'caught' ? catcher : null,
      nextBatter: last ? null : next,
    })

  return (
    // The How options list only what's allowed, so no line explains it (copy-regulars.json).
    <Sheet title="Out" onClose={onClose}>
      <Opts
        label="How"
        options={kinds.map((k) => ({ id: k, name: WICKET_NAMES[k] }))}
        chosen={[kind]}
        onPick={(id) => setKind(id as WicketKind)}
      />
      {kind === 'caught' && (
        <Opts
          label="Caught by"
          options={fielding.map(name)}
          chosen={[catcher]}
          onPick={setCatcher}
        />
      )}
      {runOut && (
        <>
          <Opts
            label="Who’s out"
            options={[innings.striker_id, innings.non_striker_id]
              .filter((id): id is string => !!id)
              .map(name)}
            chosen={[outId]}
            onPick={setOutId}
          />
          <Opts
            label="Runs completed"
            four
            options={(extra === 'wide' ? [0, 1, 2, 3, 4] : [0, 1, 2, 3]).map((r) => ({
              id: String(r),
              name: String(r),
              aria: runsName(r),
            }))}
            chosen={[String(completed)]}
            onPick={(id) => setCompleted(Number(id))}
          />
        </>
      )}
      {last ? (
        <p className={styles.cap}>Last wicket. Innings ends.</p>
      ) : (
        <Opts label="Next batter" options={comingIn.map(name)} chosen={[next]} onPick={setNext} />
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
      <p className={styles.cap}>End of over {overLabel(innings.legal_balls)}</p>
      <Opts
        label="Bowler"
        showLabel={false}
        options={fielding.map((id) => ({
          id,
          name: id === last ? `${ctx.nameOf(id)} · last over` : ctx.nameOf(id),
        }))}
        disabled={busy ? fielding : last ? [last] : []}
        onPick={onPick}
      />
      <UndoButton busy={busy} onUndo={onUndo} />
    </Sheet>
  )
}

// ---------------------------------------------------------------- the scorer's header and batters

/** "Team Priya" over the total; on the right the overs, or what's needed while chasing (then the
 * left adds "over 4, ball 5", since the right no longer shows the overs). */
function ScoreHead({ ctx, score, innings }: { ctx: Ctx; score: Score; innings: Innings }) {
  const legal = innings.legal_balls
  const chasing = innings.number === 2 && score.target != null
  return (
    <div className={styles.head}>
      <div className={styles.headLeft}>
        <p className={styles.cap}>
          {ctx.teamName(innings.batting_team)}
          {chasing && ` · over ${Math.floor(legal / 6) + 1}, ball ${(legal % 6) + 1}`}
        </p>
        <p className={styles.total}>{total(innings)}</p>
      </div>
      <div className={styles.headRight}>
        {/* "of" and "off" are words, so they stay in Inter: Bebas has no lowercase. */}
        {chasing ? (
          <>
            <p className={styles.cap}>Need</p>
            <p className={styles.need}>
              {Math.max(0, score.target! - innings.runs)} <span className={styles.ofv}>off</span>{' '}
              {ballsLeft(innings)}
            </p>
          </>
        ) : (
          <>
            <p className={styles.cap}>Overs</p>
            <p className={styles.need}>
              {overLabel(legal)} <span className={styles.ofv}>of</span> {innings.overs}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

/** The two batters as rows; a gold dot marks who's on strike. */
function Batters({ ctx, innings }: { ctx: Ctx; innings: Innings }) {
  const row = (id: string | null, onStrike: boolean) => {
    if (!id) return null
    const b = innings.batters.find((x) => x.player_id === id)
    return (
      <li className={styles.batter} key={id}>
        <span className={onStrike ? styles.strike : styles.strikeOff} aria-hidden="true" />
        <span className={styles.batterName}>{ctx.nameOf(id)}</span>
        {/* The gold dot marks the striker; the words are a first-visit tip (screen readers
            always hear them). */}
        {onStrike && <span className={ctx.tips ? styles.onStrike : ui.srOnly}> on strike</span>}{' '}
        <span className={styles.fig}>
          {b?.runs ?? 0} <small>({b?.balls ?? 0})</small>
        </span>
      </li>
    )
  }
  return (
    <ul className={styles.batters} aria-label="At the crease">
      {row(innings.striker_id, true)}
      {row(innings.non_striker_id, false)}
    </ul>
  )
}

/** "Neha bowling · 0.3-5-1" and this over's balls. */
function BowlerLine({ ctx, innings }: { ctx: Ctx; innings: Innings }) {
  const bowler = innings.bowlers.find((b) => b.player_id === innings.bowler_id)
  return (
    <div className={styles.overline}>
      <p className={styles.cap}>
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

/** This over's balls as small cricket balls; six slots fill, and extras don't use a slot. */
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
  // A headline only when it says something the label and the numbers above don't: the result or
  // the break. "Team X batting" and "need N from M balls" repeated them (smoke test 2026-11-20).
  const headline = score.result
    ? resultText(score.result, ctx.teamName)
    : cur.ended && cur.number === 1
      ? `Innings break · ${ctx.teamName(other(cur.batting_team))} need ${score.target ?? cur.runs + 1}`
      : null
  const chaseWords =
    need && `${ctx.teamName(cur.batting_team)} ${need.charAt(0).toLowerCase()}${need.slice(1)}`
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
                <span aria-hidden="true">
                  {Math.max(0, score.target - cur.runs)} off {ballsLeft(cur)}
                </span>
                {chaseWords && <span className={ui.srOnly}>{chaseWords}</span>}
              </span>
              {rrr && <span>Req. RR {rrr}</span>}
            </>
          ) : (
            crr && <span>Run rate {crr}</span>
          )}
        </div>
      </div>
      <p className={headline ? styles.bHeadline : ui.srOnly} aria-live="polite">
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
      {/* No "Team X batting": the line above names the side with its score. */}
      {(score.result || need || (cur.ended && cur.number === 1)) && (
        <p className={ui.headline}>
          {score.result
            ? resultText(score.result, teamName)
            : (need ?? `Target ${score.target ?? cur.runs + 1}`)}
        </p>
      )}
      <Link to={link} className={BTN_2}>
        {live && score.scorer_id === meId
          ? 'Back to scoring ›'
          : live
            ? 'Live score ›'
            : 'Scorecard ›'}
      </Link>
    </div>
  )
}
