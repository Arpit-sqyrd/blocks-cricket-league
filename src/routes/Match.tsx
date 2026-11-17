import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { playersQuery, ratingsOn, useMe } from '../auth/session.ts'
import { AlertsPrompt } from '../components/AlertsPrompt.tsx'
import { Counter, Counters, Court, Half, Tag } from '../components/Ground.tsx'
import { BalanceMeter } from '../components/BalanceMeter.tsx'
import { api, type CaptainPair, type Match, type Participant, type Score } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDateTime, formatScore } from '../lib/format.ts'
import { overLabel, resultText, topPerformers, total } from '../lib/score.ts'
import { shouldOfferAlerts } from '../lib/push.ts'
import {
  clock,
  isOpen,
  pickTurn,
  playersIn,
  playersOut,
  statusLine,
  undoLeft,
} from '../lib/match.ts'
import styles from './Match.module.css'
import { MatchScoreCard } from './Score.tsx'

// The Match screen (docs/PLAN.md → Screens → Match): one screen whose body follows the status.
// Who's in → Teams (captains, tap to move, balance, Start with a confirm) → Live (End match,
// Undo start for 5 minutes) → Over (rate, Play again). Everything here is done by anyone in the
// match; the database enforces it. I'm in sends a player with a pending rating to Rate first.

const NEW_FOR_MS = 10 * 60 * 1000
const PLAY_AGAIN_MS = 2 * 36e5
const STAGE: Record<Match['status'], string> = {
  proposed: 'Who’s in',
  matchup_vote: 'Who’s in',
  teams_set: 'Teams are out',
  live: 'Match on',
  over: 'Match over',
  closed: 'Match over',
  cancelled: 'Cancelled',
}

export default function MatchScreen() {
  const { matchId } = useParams()
  // A new key per match, so Play again lands on a fresh screen.
  return <MatchView key={matchId} matchId={matchId!} />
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

const samePair = (p: CaptainPair, a: string | null, b: string | null) =>
  (p.captain_a === a && p.captain_b === b) || (p.captain_a === b && p.captain_b === a)

function MatchView({ matchId }: { matchId: string }) {
  const { data: me } = useMe()
  // Phase 6g: with ratings off there's no balance meter, no overalls and nothing to rate.
  const on = ratingsOn(me)
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const request = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => api.getMatch(matchId),
    // Everyone at the ground sees the same sides while the group adjusts them.
    refetchInterval: (q) => {
      const status = q.state.data?.match.status
      return status === 'teams_set' || status === 'live' ? 10_000 : false
    },
  })
  const status = request.data?.match.status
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
  const suggestions = useQuery({
    queryKey: ['captains', matchId],
    queryFn: () => api.suggestCaptains(matchId),
    enabled: status === 'teams_set' && amIn,
  })

  // The clock, for "New" tags, the undo countdown and Play again. Ticks only while live.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (status !== 'live') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [status])

  const [confirm, setConfirm] = useState<'start' | 'over' | 'cancel' | null>(null)
  const [picking, setPicking] = useState<string[] | null>(null)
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
    onSuccess: () => setPicking(null),
    onSettled: refresh,
  })
  const move = useMutation({
    mutationFn: (playerId: string) => api.movePlayer(matchId, playerId),
    onSettled: refresh,
  })
  // Ratings off (Phase 6g): captains pick in turns; anyone in the match taps the picks.
  const pick = useMutation({
    mutationFn: (playerId: string) => api.pickPlayer(matchId, playerId),
    onSettled: refresh,
  })
  const undoPick = useMutation({ mutationFn: () => api.undoPick(matchId), onSettled: refresh })
  const start = useMutation({
    mutationFn: () => api.startMatch(matchId),
    onSuccess: () => setNow(Date.now()),
    onSettled: () => {
      setConfirm(null)
      return refresh()
    },
  })
  const undo = useMutation({ mutationFn: () => api.undoStart(matchId), onSettled: refresh })
  // The result comes only from the live score (Jerry, 2026-11-16): End match is just a confirm.
  const over = useMutation({
    mutationFn: () => api.markOver(matchId),
    onSettled: () => {
      setConfirm(null)
      return refresh()
    },
  })
  const cancel = useMutation({
    mutationFn: () => api.cancelMatch(matchId),
    onSettled: () => {
      setConfirm(null)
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
  const teamName = (team: 'A' | 'B') => {
    const captain = request.data?.match[team === 'A' ? 'captain_a' : 'captain_b']
    return captain ? `Team ${nameOf(captain)}` : `Team ${team}`
  }

  if (request.isPending || !request.data) {
    return (
      <section className={styles.screen}>
        <BackHome />
        {/* Same shape as the loaded header (eyebrow, title, venue line), so it doesn't grow. */}
        <header className={styles.header}>
          <span className={styles.eyebrow} aria-hidden="true">
            &nbsp;
          </span>
          <h1 className={styles.title}>Match</h1>
          <p className={styles.muted} aria-hidden="true">
            &nbsp;
          </p>
        </header>
        {request.isPending ? (
          <p className={styles.muted} role="status">
            Loading…
          </p>
        ) : request.isError ? (
          <div className={styles.status}>
            <p className={styles.muted}>Couldn’t load this match.</p>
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
  const minPlayers = me?.config.min_players ?? 6
  const inList = playersIn(participants)
  const outList = playersOut(participants)
  const mine = participants.find((p) => p.player_id === me?.id)
  const amOut = !!mine?.left_at
  const open = isOpen(match.status)
  const need = Math.max(0, minPlayers - inList.length)
  const isCaptain = (id: string) => id === match.captain_a || id === match.captain_b
  const overall = new Map((balance.data?.players ?? []).map((p) => [p.player_id, p.overall]))
  const game = balance.data?.game_of_day ?? 1
  const left = match.status === 'live' ? undoLeft(match.started_at, now) : 0
  const canPlayAgain =
    match.status === 'over' &&
    !!match.over_at &&
    now - new Date(match.over_at).getTime() < PLAY_AGAIN_MS
  const busy =
    answer.isPending ||
    make.isPending ||
    move.isPending ||
    pick.isPending ||
    undoPick.isPending ||
    start.isPending ||
    undo.isPending ||
    over.isPending ||
    cancel.isPending ||
    again.isPending
  const failure =
    answer.error ??
    make.error ??
    move.error ??
    pick.error ??
    undoPick.error ??
    start.error ??
    undo.error ??
    over.error ??
    cancel.error ??
    again.error
  const side = (team: 'A' | 'B') => inList.filter((p) => p.team === team)
  // Picking: ratings off, teams out, and players still without a side.
  const pool = inList.filter((p) => !p.team)
  const isPicking = !on && match.status === 'teams_set' && pool.length > 0
  const turn = pickTurn(participants, match.first_pick)
  const anyPicked = inList.some((p) => p.team && p.picked_at)
  const canMove = match.status === 'teams_set' && amIn && !isPicking

  const answers = open && (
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
  )

  // A player is a counter on their team's half (The Ground): C for the captain, a ring for you,
  // and a small note for You, New, or the overall when ratings are on.
  const playerRow = (p: Participant, team: 'A' | 'B') => {
    const captain = isCaptain(p.player_id)
    const isNew =
      match.status === 'teams_set' && !captain && now - new Date(p.joined_at).getTime() < NEW_FOR_MS
    const notes = [
      captain ? 'Captain' : null,
      p.player_id === me?.id ? 'You' : null,
      isNew ? 'New' : null,
      on ? formatScore(overall.get(p.player_id)) : null,
    ].filter(Boolean)
    const body = (
      <Counter
        name={nameOf(p.player_id)}
        side={team}
        captain={captain}
        me={p.player_id === me?.id}
        note={
          notes.length > 0
            ? notes.map((n, i) => (
                <span key={i}>
                  {i > 0 && ' · '}
                  <span>{n}</span>
                </span>
              ))
            : undefined
        }
      />
    )
    return (
      <li key={p.player_id}>
        {canMove && !captain ? (
          <button
            type="button"
            className={styles.player}
            disabled={busy}
            onClick={() => move.mutate(p.player_id)}
          >
            {body}
            <span className={styles.srOnly}> move to {teamName(team === 'A' ? 'B' : 'A')}</span>
          </button>
        ) : (
          <Link to={`/players/${p.player_id}`} className={styles.playerStatic}>
            {body}
          </Link>
        )}
      </li>
    )
  }

  // The two teams on the court. While captains pick, the half whose turn it is glows.
  const board = (
    <Court halves pitch className={styles.boardCourt}>
      {(['A', 'B'] as const).map((team) => (
        <Half
          key={team}
          side={team}
          lit={isPicking && turn === team}
          label={
            <Tag as="h2" className={styles.sideTitle}>
              {teamName(team)}
            </Tag>
          }
        >
          <Counters>{side(team).map((p) => playerRow(p, team))}</Counters>
        </Half>
      ))}
      {isPicking && !anyPicked && match.first_pick && (
        <span className={styles.coin} aria-hidden="true">
          Toss
        </span>
      )}
    </Court>
  )

  const captainsPanel = amIn && (
    <div className={styles.captains}>
      <p className={styles.label}>
        Captains · {nameOf(match.captain_a)} v {nameOf(match.captain_b)}
      </p>
      {picking === null ? (
        // One sideways-scrolling row: its height doesn't change when the suggestions arrive.
        <div className={styles.chipRow}>
          {(suggestions.data ?? []).map((pair) => {
            const current = samePair(pair, match.captain_a, match.captain_b)
            return (
              <button
                key={pair.captain_a + pair.captain_b}
                type="button"
                className={current ? styles.chipOn : styles.chip}
                aria-pressed={current}
                disabled={busy || current}
                onClick={() => make.mutate(pair)}
              >
                {nameOf(pair.captain_a)} v {nameOf(pair.captain_b)}
              </button>
            )
          })}
          <button
            type="button"
            className={styles.chip}
            disabled={busy}
            onClick={() => setPicking([])}
          >
            Pick any 2
          </button>
        </div>
      ) : (
        <div className={styles.picker}>
          <p className={styles.muted}>Pick 2 captains ({picking.length} of 2)</p>
          <div className={styles.chips}>
            {inList.map((p) => {
              const on = picking.includes(p.player_id)
              return (
                <button
                  key={p.player_id}
                  type="button"
                  className={on ? styles.chipOn : styles.chip}
                  aria-pressed={on}
                  disabled={!on && picking.length >= 2}
                  onClick={() =>
                    setPicking(
                      on ? picking.filter((x) => x !== p.player_id) : [...picking, p.player_id],
                    )
                  }
                >
                  {nameOf(p.player_id)}
                </button>
              )
            })}
          </div>
          <div className={styles.pair}>
            <button
              type="button"
              className={styles.primarySmall}
              disabled={picking.length !== 2 || busy}
              onClick={() => make.mutate({ captain_a: picking[0], captain_b: picking[1] })}
            >
              Make them captains
            </button>
            <button type="button" className={styles.ghost} onClick={() => setPicking(null)}>
              Never mind
            </button>
          </div>
        </div>
      )}
    </div>
  )

  const captainOf = (team: 'A' | 'B') => nameOf(team === 'A' ? match.captain_a : match.captain_b)
  const tossLine = match.first_pick && (
    <p className={styles.toss}>Toss: {captainOf(match.first_pick)} picks first</p>
  )
  const pickPanel = isPicking && (
    <div className={styles.pickPanel} role="group" aria-label="Pick teams">
      <p className={styles.pickTurn} aria-live="polite">
        {captainOf(turn)}’s pick
      </p>
      {amIn ? (
        <ul className={styles.pool}>
          {pool.map((p) => (
            <li key={p.player_id}>
              <button
                type="button"
                className={styles.poolPlayer}
                disabled={busy}
                onClick={() => pick.mutate(p.player_id)}
              >
                <Counter name={nameOf(p.player_id)} />
                <span className={styles.srOnly}> to {teamName(turn)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>{pool.length} left to pick. Anyone who’s in can pick.</p>
      )}
      {amIn && anyPicked && (
        <button
          type="button"
          className={styles.ghost}
          disabled={busy}
          onClick={() => undoPick.mutate()}
        >
          Undo pick
        </button>
      )}
    </div>
  )

  let stage
  if (match.status === 'proposed' || match.status === 'matchup_vote') {
    stage = (
      <>
        <div className={styles.card}>
          <p className={styles.count}>
            {inList.length}
            <span className={styles.countOf}> in</span>
          </p>
          <p className={styles.line} aria-live="polite">
            {statusLine(match.status, inList.length, minPlayers)}
          </p>
          {answers}
          {amIn ? (
            <button
              type="button"
              className={styles.primary}
              disabled={need > 0 || busy}
              onClick={() => make.mutate(undefined)}
            >
              Make teams
            </button>
          ) : (
            <p className={`${styles.muted} ${styles.makeHint}`}>
              Anyone who’s in can make teams once {minPlayers} are in.
            </p>
          )}
        </div>
        <div className={styles.who}>
          <h2 className={styles.h2}>Who’s in</h2>
          {inList.length === 0 ? (
            <p className={styles.muted}>Nobody yet. Be the first.</p>
          ) : (
            <Court pitch className={styles.whoCourt}>
              <Counters>
                {inList.map((p) => (
                  <li key={p.player_id}>
                    <Link to={`/players/${p.player_id}`} className={styles.face}>
                      <Counter
                        name={nameOf(p.player_id)}
                        label={`${nameOf(p.player_id)}${p.player_id === me?.id ? ' (you)' : ''}`}
                        me={p.player_id === me?.id}
                      />
                    </Link>
                  </li>
                ))}
              </Counters>
            </Court>
          )}
          <p className={styles.muted}>{outList.length} can’t make it</p>
        </div>
      </>
    )
  } else if (match.status === 'teams_set') {
    stage = (
      <>
        {captainsPanel}
        {tossLine}
        {pickPanel}
        {board}
        {on && (
          <BalanceMeter balance={balance.data} sizeA={side('A').length} sizeB={side('B').length} />
        )}
        {amIn &&
          !isPicking &&
          (confirm === 'start' ? (
            <div className={styles.confirm} role="group" aria-label="Start the match">
              <p className={styles.confirmText}>
                Start with {inList.length} players? Teams can’t change after this.
              </p>
              <div className={styles.pair}>
                <button
                  type="button"
                  className={styles.primarySmall}
                  disabled={busy}
                  onClick={() => start.mutate()}
                >
                  Start
                </button>
                <button type="button" className={styles.ghost} onClick={() => setConfirm(null)}>
                  Not yet
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={styles.primary}
                disabled={need > 0 || busy}
                onClick={() => setConfirm('start')}
              >
                Start match
              </button>
              {need > 0 && (
                <p className={styles.line}>{statusLine(match.status, inList.length, minPlayers)}</p>
              )}
            </>
          ))}
        {answers}
      </>
    )
  } else if (match.status === 'live') {
    stage = (
      <>
        <p className={styles.pop}>Match on</p>
        <MatchScoreCard
          score={score.data}
          match={match}
          nameOf={nameOf}
          meId={me?.id}
          amIn={amIn}
        />
        {board}
        {amIn &&
          (confirm === 'over' ? (
            <div className={styles.confirm} role="group" aria-label="End the match">
              <p className={styles.confirmText}>
                {on
                  ? 'Is the match over? Rating opens for everyone who played.'
                  : score.data
                    ? 'Is the match over? The live score decides the result.'
                    : 'Is the match over? Nobody kept score, so there’s no result.'}
              </p>
              <div className={styles.pair}>
                <button
                  type="button"
                  className={styles.primarySmall}
                  disabled={busy}
                  onClick={() => over.mutate()}
                >
                  End match
                </button>
                <button type="button" className={styles.ghost} onClick={() => setConfirm(null)}>
                  Keep playing
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={styles.primary}
              disabled={busy}
              onClick={() => setConfirm('over')}
            >
              End match
            </button>
          ))}
        {amIn && left > 0 && (
          <button
            type="button"
            className={styles.ghost}
            disabled={busy}
            onClick={() => undo.mutate()}
          >
            Undo start · {clock(left)}
          </button>
        )}
        {amIn && left > 0 && !!score.data && (
          <p className={styles.muted}>Undoing also clears the score.</p>
        )}
      </>
    )
  } else {
    stage = (
      <>
        {hasTeams && (
          <ResultGround
            score={score.data ?? null}
            teamName={teamName}
            players={(team) =>
              side(team).map((p) => (
                <li key={p.player_id}>
                  <Link to={`/players/${p.player_id}`} className={styles.face}>
                    <Counter
                      name={nameOf(p.player_id)}
                      side={team}
                      size="s"
                      captain={isCaptain(p.player_id)}
                    />
                  </Link>
                </li>
              ))
            }
          />
        )}
        {score.data ? (
          <TopPerformers score={score.data} nameOf={nameOf} matchId={match.id} />
        ) : (
          !hasTeams && <p className={styles.muted}>No score kept</p>
        )}
        {on && match.status === 'over' && amIn && (
          <Link to="/rate" className={styles.rateCard}>
            <span className={styles.rateTitle}>Rate your teammates ›</span>
            <span className={styles.muted}>
              Best done after your last match today. Unlocks the latest rankings.
            </span>
          </Link>
        )}
        {canPlayAgain && amIn && (
          <div className={styles.again}>
            <h2 className={styles.h2}>Play again</h2>
            <div className={styles.pair}>
              <button
                type="button"
                className={styles.primarySmall}
                disabled={busy}
                onClick={() => again.mutate(false)}
              >
                Same teams
              </button>
              <button
                type="button"
                className={styles.ghost}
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
  }

  const canCancel =
    match.proposed_by === me?.id && (match.status === 'proposed' || match.status === 'teams_set')

  return (
    <section className={styles.screen}>
      <BackHome />
      <header className={styles.header}>
        <span className={styles.eyebrow}>
          {game > 1 ? `Match ${game} today` : `Proposed by ${nameOf(match.proposed_by)}`}
        </span>
        <h1 className={styles.title}>{formatDateTime(match.starts_at)}</h1>
        <p className={styles.muted}>
          {match.venue} · <span className={styles.stageChip}>{STAGE[match.status]}</span>
        </p>
      </header>

      <div key={match.status} className={styles.stage}>
        {/* Live and over stages show the score above the teams: wait for it, so the teams don't
            appear and then get pushed down when the score arrives (layout shift). */}
        {score.isPending && score.fetchStatus !== 'idle' ? (
          <p className={styles.muted} role="status">
            Loading…
          </p>
        ) : (
          stage
        )}
      </div>

      <p className={styles.error} role="alert">
        {failure ? errorMessage(failure) : null}
      </p>

      {canCancel &&
        (confirm === 'cancel' ? (
          <div className={styles.cancelConfirm} role="group" aria-label="Cancel the match">
            <p className={styles.confirmText}>Cancel this match for everyone?</p>
            <div className={styles.pair}>
              <button
                type="button"
                className={styles.danger}
                disabled={busy}
                onClick={() => cancel.mutate()}
              >
                Yes, cancel it
              </button>
              <button type="button" className={styles.ghost} onClick={() => setConfirm(null)}>
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={`${styles.ghost} ${styles.cancel}`}
            onClick={() => setConfirm('cancel')}
          >
            Cancel match
          </button>
        ))}
      <AlertsPrompt open={offerAlerts} onClose={() => setOfferAlerts(false)} />
    </section>
  )
}

// ---------------------------------------------------------------- the result (The Ground, screen 7)

// Each team's total painted on its own half; the winning half glows gold, the other dims. The
// result comes only from the live score, so a match nobody scored shows both halves plain.
function ResultGround({
  score,
  teamName,
  players,
}: {
  score: Score | null
  teamName: (team: 'A' | 'B') => string
  players: (team: 'A' | 'B') => ReactNode
}) {
  const result = score?.result ?? null
  const winner = result && !result.tie ? result.winner : null
  return (
    <>
      <Court halves className={styles.resultCourt}>
        {(['A', 'B'] as const).map((team) => {
          const inn = score?.innings.find((i) => i.batting_team === team)
          return (
            <Half
              key={team}
              side={team}
              lit={winner === team}
              dim={!!winner && winner !== team}
              label={
                <Tag as="h2" className={styles.sideTitle}>
                  {teamName(team)}
                </Tag>
              }
            >
              {inn && (
                <p className={styles.painted}>
                  {total(inn)}
                  <span className={styles.paintedOvers}> ({overLabel(inn.legal_balls)} ov)</span>
                </p>
              )}
              <Counters>{players(team)}</Counters>
            </Half>
          )
        })}
      </Court>
      <p className={styles.resultLine} aria-live="polite">
        {!score
          ? 'No score kept'
          : result
            ? resultText(result, teamName)
            : 'The score wasn’t finished'}
      </p>
    </>
  )
}

function TopPerformers({
  score,
  nameOf,
  matchId,
}: {
  score: Score
  nameOf: (id: string) => string
  matchId: string
}) {
  const top = topPerformers(score)
  return (
    <div className={styles.performers}>
      {(top.bat || top.bowl) && <h2 className={styles.h2}>Top performers</h2>}
      {top.bat && (
        <p className={styles.perfLine}>
          <span>Bat · {nameOf(top.bat.player_id)}</span>
          <span className={styles.perfNum}>
            {top.bat.runs} ({top.bat.balls})
          </span>
        </p>
      )}
      {top.bowl && (
        <p className={styles.perfLine}>
          <span>Bowl · {nameOf(top.bowl.player_id)}</span>
          <span className={styles.perfNum}>
            {top.bowl.wickets}–{top.bowl.runs}
          </span>
        </p>
      )}
      <Link to={`/matches/${matchId}/score`} className={styles.ghostLink}>
        Scorecard ›
      </Link>
    </div>
  )
}
