import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { playersQuery, ratingsOn, useMe } from '../auth/session.ts'
import { AlertsPrompt } from '../components/AlertsPrompt.tsx'
import { BalanceMeter } from '../components/BalanceMeter.tsx'
import { Counter, Court } from '../components/Ground.tsx'
import { Icon } from '../components/Icon.tsx'
import sheetStyles from '../components/Sheet.module.css'
import { closeOnBackdrop } from '../components/sheet.ts'
import { TitleBar } from '../components/TitleBar.tsx'
import barStyles from '../components/TitleBar.module.css'
import { api, type CaptainPair, type Participant, type Score } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime } from '../lib/format.ts'
import {
  clock,
  isOpen,
  pickTurn,
  playersIn,
  playersOut,
  statusLine,
  undoLeft,
} from '../lib/match.ts'
import { shouldOfferAlerts } from '../lib/push.ts'
import { overLabel, resultText, teamStars, total } from '../lib/score.ts'
import ui from '../styles/ui.module.css'
import styles from './Match.module.css'
import { MatchScoreCard } from './Score.tsx'

// The Match screen (docs/PLAN.md → Task 47, design-reference/match-day.html): one screen whose
// step follows the match's status. Each step has one job and one main button at the bottom; the
// rest sits in the ⋯ sheet.
//   proposed  → Who's in (one switch, six balls, names) → Step 1 Captains (local, no server call)
//   teams_set → Step 2 Toss → Step 3 Picking (ratings off) → Teams are set (Swap Players, Start)
//   live      → the score, both teams, End match, Undo start
//   over      → Result (both totals, each team's top scorer and bowler), Rate, Play again, Done
// The steps are view logic over the server state: captains and the toss's "seen" are local, so
// another phone shows the toss until someone picks or it taps Start picking. Everything is done by
// anyone in the match; the database enforces it. Gold only for you / selected.

const PLAY_AGAIN_MS = 2 * 36e5
const BALLS = [0, 1, 2, 3, 4, 5]

export default function MatchScreen() {
  const { matchId } = useParams()
  // A new key per match, so Play again lands on a fresh screen.
  return <MatchView key={matchId} matchId={matchId!} />
}

type Team = 'A' | 'B'
type SheetKind = 'more' | 'cancel' | 'caps' | 'start' | null

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 1)
  return letters.toUpperCase()
}

/** A small person disc: team colour once on a side, dashed before; a gold ring for you. */
function Disc({ name, side, me }: { name: string; side?: Team | null; me?: boolean }) {
  const colour = side === 'A' ? styles.discA : side === 'B' ? styles.discB : ''
  return (
    <span className={`${styles.disc} ${colour} ${me ? styles.discMe : ''}`} aria-hidden="true">
      {initials(name)}
    </span>
  )
}

function MoreIcon() {
  return (
    <svg
      width={22}
      height={22}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </svg>
  )
}

/** A bottom sheet (<dialog>, like AlertsPrompt): Escape or a tap outside closes it. */
function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className={`${sheetStyles.sheet} ${styles.sheet}`}
      aria-label={title}
      onClose={onClose}
      onClick={closeOnBackdrop}
    >
      {open && (
        <>
          <h2 className={styles.sheetTitle}>{title}</h2>
          {children}
        </>
      )}
    </dialog>
  )
}

function MatchView({ matchId }: { matchId: string }) {
  const { data: me } = useMe()
  // Phase 6g: with ratings off there's no balance meter, no overalls and nothing to rate, and
  // captains pick the teams in turns.
  const on = ratingsOn(me)
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const request = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => api.getMatch(matchId),
    // Everyone at the ground sees the same picks and sides.
    refetchInterval: (q) => {
      const status = q.state.data?.match.status
      return status === 'teams_set' || status === 'live' ? 10_000 : false
    },
  })
  const status = request.data?.match.status
  const proposed = status === 'proposed' || status === 'matchup_vote'
  const hasTeams =
    status === 'teams_set' || status === 'live' || status === 'over' || status === 'closed'
  const balance = useQuery({
    queryKey: ['balance', matchId],
    queryFn: () => api.getTeamBalance(matchId),
    enabled: hasTeams,
  })
  const amIn = !!request.data?.participants.some((p) => p.player_id === me?.id && !p.left_at)
  // The live score (Phase 6d), when the game is being or was scored.
  const score = useQuery({
    queryKey: ['score', matchId],
    queryFn: () => api.getScore(matchId),
    enabled: status === 'live' || status === 'over' || status === 'closed',
    refetchInterval: status === 'live' ? 5_000 : false,
  })

  // Local steps: Captains before make_teams; the toss stays until you tap Start picking.
  const [captainsStep, setCaptainsStep] = useState(false)
  const [chosen, setChosen] = useState<CaptainPair | null>(null)
  const [tossSeen, setTossSeen] = useState(false)
  const [sheet, setSheet] = useState<SheetKind>(null)
  const [capSel, setCapSel] = useState<string[]>([])
  const [swapping, setSwapping] = useState(false)
  const [swapSel, setSwapSel] = useState<string | null>(null)
  const [confirmOver, setConfirmOver] = useState(false)
  // A sheet's own close event (Escape, backdrop, or closing it to open the next) clears only itself.
  const closeSheet = (kind: SheetKind) => () => setSheet((s) => (s === kind ? null : s))
  const suggestions = useQuery({
    queryKey: ['captains', matchId],
    queryFn: () => api.suggestCaptains(matchId),
    enabled: proposed && captainsStep && amIn,
  })
  // Leaving "proposed" (teams made, here or on another phone) ends the captains step.
  useEffect(() => {
    if (!proposed) setCaptainsStep(false)
  }, [proposed])

  // The clock, for the undo countdown and Play again. Ticks only while live.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (status !== 'live') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [status])

  // UX-06: right after a first join (here, or from Home or Rate), offer match alerts once.
  const location = useLocation()
  const [offerAlerts, setOfferAlerts] = useState(
    () => !!(location.state as { joined?: boolean } | null)?.joined && shouldOfferAlerts(),
  )

  const refresh = () =>
    Promise.all(
      [['match', matchId], ['balance', matchId], ['captains', matchId], ['matches']].map(
        (queryKey) => queryClient.invalidateQueries({ queryKey }),
      ),
    )
  const answer = useMutation({
    // Soft rating gate: a pending player goes to Rate first, with "Join now, rate later" there.
    mutationFn: async (going: boolean) => {
      if (!going) return api.leaveMatch(matchId)
      if (await api.getPendingRating(matchId)) {
        navigate(`/rate?join=${matchId}`)
        return
      }
      await api.joinMatch(matchId)
      if (shouldOfferAlerts()) setOfferAlerts(true)
    },
    onSettled: refresh,
  })
  const make = useMutation({
    mutationFn: (captains?: CaptainPair) => api.makeTeams(matchId, captains),
    // A new toss: every phone shows it again until someone picks.
    onSuccess: () => setTossSeen(false),
    onSettled: refresh,
  })
  // Ratings off (Phase 6g): captains pick in turns; anyone in the match taps the picks.
  const pick = useMutation({
    mutationFn: (playerId: string) => api.pickPlayer(matchId, playerId),
    onSettled: refresh,
  })
  const undoPick = useMutation({ mutationFn: () => api.undoPick(matchId), onSettled: refresh })
  const swap = useMutation({
    mutationFn: ([a, b]: [string, string]) => api.swapPlayers(matchId, a, b),
    onSettled: refresh,
  })
  const start = useMutation({
    mutationFn: () => api.startMatch(matchId),
    onSuccess: () => setNow(Date.now()),
    onSettled: () => {
      setSheet(null)
      return refresh()
    },
  })
  const undo = useMutation({ mutationFn: () => api.undoStart(matchId), onSettled: refresh })
  // The result comes only from the live score (Jerry, 2026-11-16): End match is just a confirm.
  const over = useMutation({
    mutationFn: () => api.markOver(matchId),
    onSettled: () => {
      setConfirmOver(false)
      return refresh()
    },
  })
  const cancel = useMutation({
    mutationFn: () => api.cancelMatch(matchId),
    onSettled: () => {
      setSheet(null)
      return refresh()
    },
  })
  const again = useMutation({
    mutationFn: (newSides: boolean) => api.playAgain(matchId, newSides),
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: ['matches'] })
      navigate(`/matches/${id}`)
    },
  })

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? 'Someone') : '')
  // Teams go by their captain's name ("Team Aman"); a letter only before captains are set.
  const teamName = (team: Team) => {
    const captain = request.data?.match[team === 'A' ? 'captain_a' : 'captain_b']
    return captain ? `Team ${nameOf(captain)}` : `Team ${team}`
  }

  if (request.isPending || !request.data) {
    return (
      <section className={styles.screen}>
        <Bar />
        {/* Same shape as the loaded header (label, title, venue line), so it doesn't grow. */}
        <header className={styles.header}>
          <span className={ui.label} aria-hidden="true">
            &nbsp;
          </span>
          <h1 className={ui.title}>Match</h1>
          <p className={ui.caption} aria-hidden="true">
            &nbsp;
          </p>
        </header>
        {request.isPending ? (
          <p className={ui.caption} role="status">
            Loading…
          </p>
        ) : request.isError ? (
          <div className={ui.errorCard}>
            <p className={`${ui.body} ${ui.grow}`}>Couldn’t load this match.</p>
            <button type="button" className={styles.retry} onClick={() => request.refetch()}>
              Try again
            </button>
          </div>
        ) : (
          <p className={ui.caption}>Match not found.</p>
        )}
      </section>
    )
  }

  const { match, participants } = request.data
  const minPlayers = me?.config.min_players ?? 6
  const inList = playersIn(participants)
  const outList = playersOut(participants)
  const mine = participants.find((p) => p.player_id === me?.id)
  const amOut = !!mine?.left_at
  const open = isOpen(match.status)
  const need = Math.max(0, minPlayers - inList.length)
  const isCaptain = (id: string) => id === match.captain_a || id === match.captain_b
  const captainId = (team: Team) => (team === 'A' ? match.captain_a : match.captain_b)
  const game = balance.data?.game_of_day ?? 1
  const left = match.status === 'live' ? undoLeft(match.started_at, now) : 0
  const canPlayAgain =
    match.status === 'over' &&
    !!match.over_at &&
    now - new Date(match.over_at).getTime() < PLAY_AGAIN_MS
  const canCancel = match.proposed_by === me?.id && (proposed || match.status === 'teams_set')
  const busy =
    answer.isPending ||
    make.isPending ||
    pick.isPending ||
    undoPick.isPending ||
    swap.isPending ||
    start.isPending ||
    undo.isPending ||
    over.isPending ||
    cancel.isPending ||
    again.isPending
  const failure =
    answer.error ??
    make.error ??
    pick.error ??
    undoPick.error ??
    swap.error ??
    start.error ??
    undo.error ??
    over.error ??
    cancel.error ??
    again.error
  const side = (team: Team) => inList.filter((p) => p.team === team)
  // Picking: ratings off, teams out, and players still without a side.
  const pool = inList.filter((p) => !p.team)
  const isPicking = !on && match.status === 'teams_set' && pool.length > 0
  const turn = pickTurn(participants, match.first_pick)
  const anyPicked = inList.some((p) => p.team && p.picked_at)
  // "Pick 4 of 6": captains aren't picked, so the count is everyone else in the match.
  const toPick = inList.filter((p) => !isCaptain(p.player_id)).length
  const pickNumber = toPick - pool.length + 1
  const eyebrow = game > 1 ? `Match ${game} today` : `Proposed by ${nameOf(match.proposed_by)}`
  const isMe = (id: string | null | undefined) => !!id && id === me?.id
  const label = (id: string) => `${nameOf(id)}${isMe(id) ? ' (you)' : ''}`

  type View = 'who' | 'captains' | 'toss' | 'picking' | 'teams' | 'live' | 'result' | 'cancelled'
  const view: View = proposed
    ? captainsStep && amIn
      ? 'captains'
      : 'who'
    : match.status === 'teams_set'
      ? isPicking
        ? !anyPicked && match.first_pick && !tossSeen
          ? 'toss'
          : 'picking'
        : 'teams'
      : match.status === 'live'
        ? 'live'
        : match.status === 'cancelled'
          ? 'cancelled'
          : 'result'

  // The captains on the Captains step: your choice, else the top suggestion.
  const pair = chosen ?? suggestions.data?.[0] ?? null

  // ---- the ⋯ sheet: what's left once each screen has its one main button
  const canChangeCaptains = amIn && (view === 'captains' || view === 'teams')
  const canLeave = amIn && open
  const hasMore = canChangeCaptains || canLeave || canCancel
  const moreButton = hasMore && (
    <button type="button" className={ui.iconBtn} aria-label="More" onClick={() => setSheet('more')}>
      <MoreIcon />
    </button>
  )
  const openCaptains = () => {
    const current =
      view === 'captains'
        ? pair
        : match.captain_a && match.captain_b
          ? { captain_a: match.captain_a, captain_b: match.captain_b }
          : null
    setCapSel(current ? [current.captain_a, current.captain_b] : [])
    setSheet('caps')
  }

  // ---- shared pieces

  // The answer: one switch, your answer is the lit (gold) half.
  const answers = (
    <div className={ui.seg} role="group" aria-label="Your answer">
      <button
        type="button"
        aria-pressed={amIn}
        className={`${ui.segItem} ${styles.answer}`}
        disabled={busy}
        onClick={() => !amIn && answer.mutate(true)}
      >
        {amIn ? (
          <>
            <Icon name="check" size={18} />
            You’re in
          </>
        ) : (
          'I’m in'
        )}
      </button>
      <button
        type="button"
        aria-pressed={amOut}
        className={`${ui.segItem} ${styles.answer}`}
        disabled={busy}
        onClick={() => !amOut && answer.mutate(false)}
      >
        {amOut && <Icon name="check" size={18} />}
        Can’t make it
      </button>
    </div>
  )

  // A team as a plain column: its name in Bebas with the count, a row per player (C for the
  // captain), dashed empty slots while picking. In swap mode non-captains are toggle buttons;
  // on the result the rows open the player's stats.
  const teamCol = (
    team: Team,
    { lit = false, slots = 0, swap: swappable = false, links = false } = {},
  ) => {
    // Captain first, then in the order they were picked.
    const list = [...side(team)].sort(
      (x, y) =>
        Number(isCaptain(y.player_id)) - Number(isCaptain(x.player_id)) ||
        (x.picked_at ?? '').localeCompare(y.picked_at ?? ''),
    )
    const rows = list.map((p) => {
      const captain = isCaptain(p.player_id)
      const inner = (
        <>
          <Disc name={nameOf(p.player_id)} side={team} me={isMe(p.player_id)} />
          <span className={styles.rowName}>{label(p.player_id)}</span>
          {captain && (
            <>
              <small className={styles.cap} aria-hidden="true">
                C
              </small>
              <span className={ui.srOnly}> (captain)</span>
            </>
          )}
        </>
      )
      if (swappable && !captain)
        return (
          <li key={p.player_id}>
            <button
              type="button"
              className={styles.row}
              aria-pressed={swapSel === p.player_id}
              disabled={busy}
              onClick={() => tapSwap(p)}
            >
              {inner}
            </button>
          </li>
        )
      if (links)
        return (
          <li key={p.player_id}>
            <Link to={`/players/${p.player_id}`} className={styles.row}>
              {inner}
            </Link>
          </li>
        )
      return (
        <li key={p.player_id} className={`${styles.row} ${styles.arrive}`}>
          {inner}
        </li>
      )
    })
    return (
      <div
        className={`${styles.team} ${lit ? (team === 'A' ? styles.turnA : styles.turnB) : ''}`}
        data-team={team}
      >
        <h2 className={styles.teamHead}>
          <span className={styles.teamName}>{teamName(team)}</span>{' '}
          <span className={styles.teamCount}>{list.length}</span>
        </h2>
        <ul className={styles.rows}>
          {rows}
          {Array.from({ length: Math.max(0, slots - list.length) }, (_, i) => (
            <li key={`empty-${i}`} className={styles.empty} aria-hidden="true" />
          ))}
        </ul>
      </div>
    )
  }

  // Swap Players: tap one on each side. Same side again replaces the first tap.
  function tapSwap(p: Participant) {
    if (!swapSel) return setSwapSel(p.player_id)
    if (swapSel === p.player_id) return setSwapSel(null)
    const first = inList.find((x) => x.player_id === swapSel)
    if (!first || first.team === p.team) return setSwapSel(p.player_id)
    swap.mutate([swapSel, p.player_id])
    setSwapSel(null)
  }

  const header = (title: ReactNode, caption?: ReactNode, tag?: ReactNode) => (
    <header className={styles.header}>
      <span className={ui.label}>{eyebrow}</span>
      <h1 className={ui.title}>{title}</h1>
      {(caption || tag) && (
        <p className={`${ui.caption} ${styles.meta}`}>
          {caption && <span className={styles.venue}>{caption}</span>}
          {tag}
        </p>
      )}
    </header>
  )

  // ---- each step: its bar, its body and its one main button at the bottom
  let bar: ReactNode = <Bar right={moreButton} />
  let body: ReactNode
  let foot: ReactNode = null

  if (view === 'who') {
    const n = inList.length
    body = (
      <>
        {header(formatDateTime(match.starts_at), match.venue)}
        <div className={styles.hero}>
          <div>
            <p className={styles.count}>
              <span className={ui.scoreXl}>{n}</span>
              <span className={styles.countOf}>in</span>
            </p>
            <p className={ui.caption} aria-live="polite">
              {need ? `${need} more and you can make teams` : 'Enough to make teams'}
            </p>
          </div>
          <span className={styles.balls} role="img" aria-label={`${Math.min(n, 6)} of 6 needed`}>
            {BALLS.map((i) => (
              <span key={i} className={i < n ? styles.ballOn : styles.ball} />
            ))}
          </span>
        </div>
        {answers}
        <div className={styles.section}>
          <h2 className={ui.label}>Who’s in</h2>
          {n === 0 ? (
            <p className={ui.caption}>Nobody yet. Be the first.</p>
          ) : (
            <ul className={styles.names}>
              {inList.map((p) => (
                <li key={p.player_id}>
                  <Link to={`/players/${p.player_id}`} className={styles.chip}>
                    <Disc name={nameOf(p.player_id)} me={isMe(p.player_id)} />
                    <span className={styles.chipName}>{label(p.player_id)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {outList.length > 0 && (
            <p className={ui.caption}>
              {outList.length} can’t make it: {outList.map((p) => nameOf(p.player_id)).join(', ')}
            </p>
          )}
        </div>
      </>
    )
    foot = (
      <>
        <button
          type="button"
          className={styles.primary}
          disabled={need > 0 || !amIn || busy}
          onClick={() => {
            setChosen(null)
            setCaptainsStep(true)
          }}
        >
          {need ? `Make teams · ${need} more needed` : 'Make teams'}
        </button>
        {!amIn && <p className={styles.footNote}>Anyone who’s in can make teams.</p>}
      </>
    )
  } else if (view === 'captains') {
    bar = (
      <div className={styles.bar}>
        <div className={barStyles.bar}>
          <button
            type="button"
            className={ui.iconBtn}
            aria-label="Back to who’s in"
            onClick={() => setCaptainsStep(false)}
          >
            <Icon name="back" />
          </button>
          <div className={`${barStyles.middle} ${styles.mid}`}>{on ? '' : 'Step 1 of 3'}</div>
          <div className={barStyles.right}>{moreButton}</div>
        </div>
      </div>
    )
    const pairSide = (id: string, team: Team) => (
      <div className={styles.who}>
        <Counter name={nameOf(id)} side={team} me={isMe(id)} size="l" showName={false} />
        <span className={styles.whoName}>{label(id)}</span>
      </div>
    )
    body = (
      <>
        <header className={styles.header}>
          <h1 className={ui.title}>Captains</h1>
          <p className={ui.caption}>
            {chosen
              ? 'Your choice. Anyone in the match can change them.'
              : 'Suggested from who’s captained least lately.'}
          </p>
        </header>
        <Court className={styles.pairCourt}>
          {pair ? (
            <div className={styles.pair}>
              {pairSide(pair.captain_a, 'A')}
              <span className={styles.vs}>v</span>
              {pairSide(pair.captain_b, 'B')}
            </div>
          ) : (
            <p className={styles.pairNote} role="status">
              {suggestions.isPending ? 'Finding captains…' : 'Choose two captains.'}
            </p>
          )}
        </Court>
        <button type="button" className={styles.link} onClick={openCaptains}>
          Choose different captains
        </button>
      </>
    )
    foot = (
      <button
        type="button"
        className={styles.primary}
        disabled={!pair || busy}
        onClick={() => pair && make.mutate(pair)}
      >
        {on ? 'Make teams' : 'Toss for first pick'}
      </button>
    )
  } else if (view === 'toss') {
    const winner = match.first_pick ?? 'A'
    const who = captainId(winner)
    bar = <Bar title={<span className={styles.mid}>Step 2 of 3</span>} />
    body = (
      <div className={styles.toss}>
        <div className={styles.coinWrap} aria-hidden="true">
          <div className={styles.coin}>OCL</div>
        </div>
        <div className={styles.tossText}>
          <h1 className={ui.title} aria-live="polite">
            {isMe(who) ? 'You pick first' : `${nameOf(who)} picks first`}
          </h1>
          <p className={ui.caption}>Then you take turns. The smaller side always picks next.</p>
        </div>
      </div>
    )
    foot = (
      <button type="button" className={styles.primary} onClick={() => setTossSeen(true)}>
        Start picking
      </button>
    )
  } else if (view === 'picking') {
    const capId = captainId(turn)
    const mineTurn = isMe(capId)
    const slots = Math.ceil(inList.length / 2)
    bar = (
      <Bar
        title={
          <span className={styles.mid}>{`Step 3 of 3 · pick ${pickNumber} of ${toPick}`}</span>
        }
        right={
          amIn && (
            <button
              type="button"
              className={ui.iconBtn}
              aria-label="Undo last pick"
              disabled={busy || !anyPicked}
              onClick={() => undoPick.mutate()}
            >
              <Icon name="undo" />
            </button>
          )
        }
      />
    )
    body = (
      <>
        {/* Whose pick is the headline, in their team's colour. */}
        <header className={styles.turn}>
          <span className={turn === 'A' ? styles.stripeA : styles.stripeB} aria-hidden="true" />
          <div className={styles.header}>
            <h1 className={ui.title} aria-live="polite">
              {mineTurn ? 'Your pick' : `${nameOf(capId)}’s pick`}
            </h1>
            <p className={ui.caption}>
              {mineTurn
                ? 'Tap who you want.'
                : amIn
                  ? `${nameOf(capId)} says who; anyone can tap.`
                  : 'Anyone in the match can tap.'}
            </p>
          </div>
        </header>
        <div className={styles.teams}>
          {teamCol('A', { lit: turn === 'A', slots })}
          {teamCol('B', { lit: turn === 'B', slots })}
        </div>
        <div className={styles.section} role="group" aria-label="Pick teams">
          <h2 className={ui.label}>Still to pick · {pool.length}</h2>
          <ul className={styles.bench}>
            {pool.map((p) => (
              <li key={p.player_id}>
                {amIn ? (
                  <button
                    type="button"
                    className={styles.tile}
                    disabled={busy}
                    onClick={() => pick.mutate(p.player_id)}
                  >
                    <Disc name={nameOf(p.player_id)} me={isMe(p.player_id)} />
                    <span className={styles.rowName}>{label(p.player_id)}</span>
                    <span className={ui.srOnly}> to {teamName(turn)}</span>
                  </button>
                ) : (
                  <span className={`${styles.tile} ${styles.tileStatic}`}>
                    <Disc name={nameOf(p.player_id)} me={isMe(p.player_id)} />
                    <span className={styles.rowName}>{label(p.player_id)}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </>
    )
    if (!amIn)
      foot = (
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={() => answer.mutate(true)}
        >
          I’m in
        </button>
      )
  } else if (view === 'teams') {
    const a = side('A').length
    const b = side('B').length
    body = (
      <>
        <header className={styles.header}>
          {game > 1 && <span className={ui.label}>{eyebrow}</span>}
          <h1 className={ui.title}>Teams are set</h1>
          <p className={ui.caption}>
            {inList.length} players · {a} v {b}
            {swapping && ' · tap one player on each side to swap'}
          </p>
        </header>
        <div className={styles.teams}>
          {teamCol('A', { swap: swapping })}
          {teamCol('B', { swap: swapping })}
        </div>
        {amIn && (
          <button
            type="button"
            className={styles.link}
            onClick={() => {
              setSwapping(!swapping)
              setSwapSel(null)
            }}
          >
            {swapping ? 'Done swapping' : 'Swap Players'}
          </button>
        )}
        {on && <BalanceMeter balance={balance.data} sizeA={a} sizeB={b} />}
      </>
    )
    foot = amIn ? (
      <>
        <button
          type="button"
          className={styles.primary}
          disabled={swapping || need > 0 || busy}
          onClick={() => setSheet('start')}
        >
          Start match
        </button>
        {need > 0 && (
          <p className={styles.footNote}>{statusLine(match.status, inList.length, minPlayers)}</p>
        )}
      </>
    ) : (
      <>
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={() => answer.mutate(true)}
        >
          I’m in
        </button>
        <p className={styles.footNote}>Anyone who’s in can start the match.</p>
      </>
    )
  } else if (view === 'live') {
    body = (
      <>
        {header(
          formatDateTime(match.starts_at),
          match.venue,
          <span className={ui.tagLive}>Live</span>,
        )}
        <p className={styles.pop}>Match on</p>
        {score.isPending && score.fetchStatus !== 'idle' ? (
          <p className={ui.caption} role="status">
            Loading…
          </p>
        ) : (
          <MatchScoreCard
            score={score.data}
            match={match}
            nameOf={nameOf}
            meId={me?.id}
            amIn={amIn}
          />
        )}
        <div className={styles.teams}>
          {teamCol('A')}
          {teamCol('B')}
        </div>
      </>
    )
    foot = amIn && (
      <>
        {confirmOver ? (
          <div className={styles.confirm} role="group" aria-label="End the match">
            <p className={styles.confirmText}>
              {on
                ? 'Is the match over? Rating opens for everyone who played.'
                : score.data
                  ? 'Is the match over? The live score decides the result.'
                  : 'Is the match over? Nobody kept score, so there’s no result.'}
            </p>
            <div className={styles.twoUp}>
              <button
                type="button"
                className={styles.primarySmall}
                disabled={busy}
                onClick={() => over.mutate()}
              >
                End match
              </button>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setConfirmOver(false)}
              >
                Keep playing
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() => setConfirmOver(true)}
          >
            End match
          </button>
        )}
        {left > 0 && (
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            onClick={() => undo.mutate()}
          >
            <Icon name="undo" size={18} />
            Undo start · {clock(left)}
          </button>
        )}
        {left > 0 && !!score.data && (
          <p className={styles.footNote}>Undoing also clears the score.</p>
        )}
      </>
    )
  } else if (view === 'result') {
    body = (
      <>
        {header(formatDateTime(match.starts_at), match.venue)}
        {score.isPending && score.fetchStatus !== 'idle' ? (
          <p className={ui.caption} role="status">
            Loading…
          </p>
        ) : (
          <ResultCard score={score.data ?? null} teamName={teamName} nameOf={label} />
        )}
        {score.data && (
          <Link to={`/matches/${match.id}/score`} className={styles.scorecard}>
            Scorecard
            <Icon name="chevron" size={18} />
          </Link>
        )}
        {on && match.status === 'over' && amIn && (
          <Link to="/rate" className={styles.rateCard}>
            <span className={styles.rateText}>
              <span className={ui.headline}>Rate your teammates</span>
              <span className={ui.caption}>
                Best done after your last match today. Unlocks the latest rankings.
              </span>
            </span>
            <Icon name="chevron" size={16} className={ui.chev} />
          </Link>
        )}
        {hasTeams && (
          <div className={styles.teams}>
            {teamCol('A', { links: true })}
            {teamCol('B', { links: true })}
          </div>
        )}
        {canPlayAgain && amIn && (
          <div className={styles.section}>
            <h2 className={ui.label}>Play again</h2>
            <div className={styles.twoUp}>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => again.mutate(false)}
              >
                Same teams
              </button>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => again.mutate(true)}
              >
                New teams
              </button>
            </div>
          </div>
        )}
      </>
    )
    foot = (
      <Link to="/" className={styles.primary}>
        Done
      </Link>
    )
  } else {
    body = header(
      formatDateTime(match.starts_at),
      match.venue,
      <span className={ui.tagMuted}>Cancelled</span>,
    )
    foot = (
      <Link to="/" className={styles.primary}>
        Done
      </Link>
    )
  }

  const inCount = inList.length
  return (
    <section className={styles.screen}>
      {bar}
      <div key={view} className={styles.stage}>
        {body}
      </div>

      <div className={styles.foot}>
        <p className={styles.error} role="alert">
          {failure ? errorMessage(failure) : null}
        </p>
        {foot}
      </div>

      <BottomSheet open={sheet === 'more'} onClose={closeSheet('more')} title="More">
        <div className={styles.menu}>
          {canChangeCaptains && (
            <button type="button" onClick={openCaptains}>
              Change captains
            </button>
          )}
          {canLeave && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSheet(null)
                setCaptainsStep(false)
                answer.mutate(false)
              }}
            >
              I can’t make it any more
            </button>
          )}
          {canCancel && (
            <button type="button" className={styles.menuDanger} onClick={() => setSheet('cancel')}>
              Cancel match
            </button>
          )}
        </div>
        <button type="button" className={styles.secondary} onClick={() => setSheet(null)}>
          Close
        </button>
      </BottomSheet>

      <BottomSheet
        open={sheet === 'cancel'}
        onClose={closeSheet('cancel')}
        title="Cancel this match?"
      >
        <p className={ui.caption}>It’s cancelled for everyone, and can’t be undone.</p>
        <button
          type="button"
          className={styles.danger}
          disabled={busy}
          onClick={() => cancel.mutate()}
        >
          Yes, cancel it
        </button>
        <button type="button" className={styles.secondary} onClick={() => setSheet(null)}>
          Keep it
        </button>
      </BottomSheet>

      <BottomSheet open={sheet === 'caps'} onClose={closeSheet('caps')} title="Choose two captains">
        <p className={ui.caption}>
          {capSel.length === 2
            ? '2 of 2 chosen · tap one to change'
            : `${capSel.length} of 2 chosen`}
        </p>
        <div className={styles.names}>
          {inList.map((p) => {
            const picked = capSel.includes(p.player_id)
            return (
              <button
                key={p.player_id}
                type="button"
                className={styles.chip}
                aria-pressed={picked}
                disabled={!picked && capSel.length >= 2}
                onClick={() =>
                  setCapSel(
                    picked ? capSel.filter((x) => x !== p.player_id) : [...capSel, p.player_id],
                  )
                }
              >
                <Disc name={nameOf(p.player_id)} me={isMe(p.player_id)} />
                <span className={styles.chipName}>{label(p.player_id)}</span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          className={styles.primary}
          disabled={capSel.length !== 2 || busy}
          onClick={() => {
            const next = { captain_a: capSel[0], captain_b: capSel[1] }
            setSheet(null)
            // Before teams: just the choice. After: new captains, a fresh split and a new toss.
            if (view === 'captains') setChosen(next)
            else make.mutate(next)
          }}
        >
          Make them captains
        </button>
        <button type="button" className={styles.secondary} onClick={() => setSheet(null)}>
          Cancel
        </button>
      </BottomSheet>

      <BottomSheet open={sheet === 'start'} onClose={closeSheet('start')} title="Start the match?">
        <p className={ui.caption}>
          {inCount} players, {side('A').length} v {side('B').length}. Teams can’t change after this.
        </p>
        <button
          type="button"
          className={styles.primary}
          disabled={busy}
          onClick={() => start.mutate()}
        >
          Start
        </button>
        <button type="button" className={styles.secondary} onClick={() => setSheet(null)}>
          Not yet
        </button>
      </BottomSheet>

      <AlertsPrompt open={offerAlerts} onClose={() => setOfferAlerts(false)} />
    </section>
  )
}

// The title bar (ground-v3.html, fix 6): back to Home, an optional middle and a right action. It
// runs to the page edge, outside the gutter, like every screen's bar.
function Bar({ title, right }: { title?: ReactNode; right?: ReactNode }) {
  return (
    <div className={styles.bar}>
      <TitleBar back="/" backLabel="Back to Home" title={title} right={right} />
    </div>
  )
}

// ---------------------------------------------------------------- the result (match-day.html)

// One card: the result in words, then a column per team (in batting order): its total, its name,
// its top scorer (from the innings it batted) and top bowler (from the innings it bowled). The
// result comes only from the live score, so a match nobody scored says so and names no winner.
function ResultCard({
  score,
  teamName,
  nameOf,
}: {
  score: Score | null
  teamName: (team: Team) => string
  nameOf: (id: string) => string
}) {
  if (!score)
    return (
      <div className={styles.result}>
        <p className={ui.label}>Result</p>
        <p className={ui.title}>No score kept</p>
      </div>
    )
  const order: Team[] = score.innings[0]?.batting_team === 'B' ? ['B', 'A'] : ['A', 'B']
  const result = score.result
  return (
    <div className={styles.result}>
      <p className={ui.label}>Result</p>
      <p className={ui.title} aria-live="polite">
        {result ? resultText(result, teamName) : 'The score wasn’t finished'}
      </p>
      <div className={styles.resultCols}>
        {order.map((team) => {
          const inn = score.innings.find((i) => i.batting_team === team)
          const stars = teamStars(score, team)
          return (
            <div key={team} className={styles.resultCol}>
              <p className={ui.scoreL}>{inn ? total(inn) : '–'}</p>
              <p className={ui.caption}>{teamName(team)}</p>
              <Star
                title="Top scorer"
                who={stars.bat && nameOf(stars.bat.player_id)}
                figure={stars.bat ? `${stars.bat.runs} off ${stars.bat.balls}` : 'No runs'}
              />
              <Star
                title="Top bowler"
                who={stars.bowl && nameOf(stars.bowl.player_id)}
                figure={
                  stars.bowl
                    ? `${stars.bowl.wickets} for ${stars.bowl.runs} · ${overLabel(stars.bowl.legal_balls)} ov`
                    : 'No balls'
                }
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Star({ title, who, figure }: { title: string; who: string | null; figure: string }) {
  return (
    <div className={styles.star}>
      <p className={styles.starTitle}>{title}</p>
      <p className={styles.starWho}>{who ? `${who} · ${figure}` : figure}</p>
    </div>
  )
}
