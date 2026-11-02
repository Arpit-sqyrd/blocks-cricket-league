import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { playersQuery, useMe } from '../auth/session.ts'
import { api, type Participant, type SkillTriple } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDate, formatScore } from '../lib/format.ts'
import { playersIn } from '../lib/match.ts'
import styles from './Teams.module.css'

// Teams (docs/PLAN.md → Screens, design-reference/Teams.dc.html): balance, the two sides and, for
// captains, trades. /teams shows your current match (or ?match=<id>). Press start arrives in
// Task 17, the Over state and Play again with it.

const SKILLS: { key: keyof SkillTriple; label: string }[] = [
  { key: 'bat', label: 'Batting' },
  { key: 'bowl', label: 'Bowling' },
  { key: 'field', label: 'Fielding' },
]
const NEW_FOR_MS = 10 * 60 * 1000

export default function Teams() {
  const { data: me } = useMe()
  const [params] = useSearchParams()
  const upcoming = useQuery({ queryKey: ['matches'], queryFn: api.listUpcomingMatches })
  const all = upcoming.data ?? []
  const mine = (m: (typeof all)[number]) =>
    playersIn(m.participants).some((p) => p.player_id === me?.id)
  const active = (m: (typeof all)[number]) =>
    m.match.status === 'teams_set' || m.match.status === 'live'
  // Your match being organised or played, else your game that just ended, else any with teams.
  const matchId =
    params.get('match') ??
    (
      all.find((m) => active(m) && mine(m)) ??
      all.find((m) => m.match.status === 'over' && mine(m)) ??
      all.find(active)
    )?.match.id

  if (!matchId) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Teams</h1>
        <p className={styles.muted} role={upcoming.isPending ? 'status' : undefined}>
          {upcoming.isPending
            ? 'Loading…'
            : upcoming.isError
              ? 'Couldn’t load the matches.'
              : 'No teams yet. They’re split when a captain vote closes.'}
        </p>
      </section>
    )
  }
  return <TeamsView matchId={matchId} />
}

function TeamsView({ matchId }: { matchId: string }) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const request = useQuery({ queryKey: ['match', matchId], queryFn: () => api.getMatch(matchId) })
  const balance = useQuery({
    queryKey: ['balance', matchId],
    queryFn: () => api.getTeamBalance(matchId),
  })
  const trade = useQuery({ queryKey: ['trade', matchId], queryFn: () => api.pendingTrade(matchId) })
  // Read the clock once per mount (render must stay pure) for the "New" tag and Play again.
  const [now] = useState(() => Date.now())
  const [give, setGive] = useState<string | null>(null)
  const [get, setGet] = useState<string | null>(null)
  const preview = useQuery({
    queryKey: ['preview', matchId, give, get],
    queryFn: () => api.previewTrade(matchId, give!, get!),
    enabled: !!give && !!get,
  })

  const refresh = () =>
    Promise.all(
      [['match', matchId], ['balance', matchId], ['trade', matchId], ['matches']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    )
  const send = useMutation({
    mutationFn: () => api.proposeTrade(matchId, give!, get!),
    onSuccess: () => {
      setGive(null)
      setGet(null)
    },
    onSettled: refresh,
  })
  const respond = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api.respondTrade(id, accept),
    onSettled: refresh,
  })
  const withdraw = useMutation({
    mutationFn: (id: string) => api.withdrawTrade(id),
    onSettled: refresh,
  })
  const start = useMutation({ mutationFn: () => api.pressStart(matchId), onSettled: refresh })
  const over = useMutation({ mutationFn: () => api.markOver(matchId), onSettled: refresh })
  const navigate = useNavigate()
  const again = useMutation({
    mutationFn: (newSides: boolean) => api.playAgain(matchId, newSides),
    onSuccess: async (id, newSides) => {
      await queryClient.invalidateQueries({ queryKey: ['matches'] })
      navigate(newSides ? `/matches/${id}/captains` : `/teams?match=${id}`)
    },
  })

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? 'Someone') : '')
  const overall = new Map((balance.data?.players ?? []).map((p) => [p.player_id, p.overall]))

  if (request.isPending) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Teams</h1>
        <p className={styles.muted} role="status">
          Loading…
        </p>
      </section>
    )
  }
  if (!request.data) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Teams</h1>
        <p className={styles.muted}>
          {request.isError ? 'Couldn’t load the teams.' : 'Match not found.'}
        </p>
      </section>
    )
  }

  const { match, participants } = request.data
  const myCaptainSide = me?.id === match.captain_a ? 'A' : me?.id === match.captain_b ? 'B' : null
  const otherCaptain = myCaptainSide === 'A' ? match.captain_b : match.captain_a
  const trading = match.status === 'teams_set'
  const pending = trade.data ?? null
  const mineOut = pending && pending.proposed_by === me?.id
  const incoming = pending && myCaptainSide && pending.proposed_by !== me?.id
  const side = (team: 'A' | 'B') => playersIn(participants).filter((p) => p.team === team)
  const isCaptain = (id: string) => id === match.captain_a || id === match.captain_b
  const failure =
    send.error ??
    respond.error ??
    withdraw.error ??
    preview.error ??
    start.error ??
    over.error ??
    again.error
  const iPressed =
    myCaptainSide === 'A' ? !!match.a_start_at : myCaptainSide === 'B' ? !!match.b_start_at : false
  const canPlayAgain =
    match.status === 'over' && !!match.over_at && now - new Date(match.over_at).getTime() < 2 * 36e5
  const game = balance.data?.game_of_day ?? 1

  function pickFor(p: Participant) {
    if (!myCaptainSide || !trading || pending || isCaptain(p.player_id)) return undefined
    return () => {
      if (p.team === myCaptainSide) setGive(give === p.player_id ? null : p.player_id)
      else setGet(get === p.player_id ? null : p.player_id)
    }
  }

  const column = (team: 'A' | 'B') => (
    <div className={styles.column}>
      <h2 className={team === 'A' ? styles.teamA : styles.teamB}>TEAM {team}</h2>
      <ul className={styles.players}>
        {side(team).map((p) => {
          const onPick = pickFor(p)
          const picked = p.player_id === give || p.player_id === get
          const isNew =
            !isCaptain(p.player_id) && now - new Date(p.joined_at).getTime() < NEW_FOR_MS && trading
          const body = (
            <>
              <span className={styles.playerName}>
                {nameOf(p.player_id)}
                {isCaptain(p.player_id) ? ' (C)' : ''}
                {isNew ? <span className={styles.new}> New</span> : null}
              </span>
              <span className={styles.ovr}>{formatScore(overall.get(p.player_id))}</span>
            </>
          )
          return (
            <li key={p.player_id}>
              {myCaptainSide && trading ? (
                <button
                  type="button"
                  className={picked ? styles.playerOn : styles.player}
                  aria-pressed={picked}
                  disabled={!onPick}
                  onClick={onPick}
                >
                  {body}
                </button>
              ) : (
                <div className={styles.player}>{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )

  const before = preview.data?.before
  const after = preview.data?.after

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <h1 className={styles.title}>
          Teams
          {trading
            ? ' · trading open'
            : match.status === 'live'
              ? ' · match live'
              : match.status === 'over'
                ? ' · game over'
                : ''}
        </h1>
        <p className={styles.muted}>
          {game > 1 ? `Game ${game} today` : formatDate(match.starts_at)}
          {myCaptainSide ? ` · you captain Team ${myCaptainSide}` : ''}
          {trading ? ' · late joiners are auto-placed' : ''}
        </p>
      </header>

      <div className={styles.balance}>
        <div className={styles.balanceHead}>
          <span className={styles.muted}>Match balance</span>
          <span className={styles.evenness}>
            {balance.data?.evenness != null ? `${balance.data.evenness}% even` : '—'}
          </span>
        </div>
        {SKILLS.map(({ key, label }) => {
          const a = balance.data?.a[key] ?? null
          const b = balance.data?.b[key] ?? null
          const share = a !== null && b !== null && a + b > 0 ? (a / (a + b)) * 100 : 50
          return (
            <div key={key} className={styles.skillRow}>
              <span className={styles.aValue}>{formatScore(a)}</span>
              <span className={styles.skillMid}>
                <span className={styles.skillLabel}>{label}</span>
                <span className={styles.split} aria-hidden="true">
                  <span className={styles.splitA} style={{ width: `${share}%` }} />
                  <span className={styles.splitB} />
                </span>
              </span>
              <span className={styles.bValue}>{formatScore(b)}</span>
            </div>
          )
        })}
      </div>

      <div className={styles.columns}>
        {column('A')}
        {column('B')}
      </div>

      {myCaptainSide && trading && (
        <div className={styles.tradeArea}>
          {incoming && pending && (
            <div className={styles.tradeCard}>
              <span className={styles.tradeText}>
                {nameOf(otherCaptain)} offers {nameOf(pending.give_player)} for{' '}
                {nameOf(pending.get_player)}
              </span>
              <div className={styles.tradeButtons}>
                <button
                  type="button"
                  className={styles.ghost}
                  disabled={respond.isPending}
                  onClick={() => respond.mutate({ id: pending.id, accept: false })}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={respond.isPending}
                  onClick={() => respond.mutate({ id: pending.id, accept: true })}
                >
                  Accept
                </button>
              </div>
            </div>
          )}
          {mineOut && pending && (
            <div className={styles.tradeCard}>
              <span className={styles.tradeText}>
                Waiting for {nameOf(otherCaptain)} to accept {nameOf(pending.give_player)} ↔{' '}
                {nameOf(pending.get_player)}
              </span>
              <button
                type="button"
                className={styles.ghost}
                disabled={withdraw.isPending}
                onClick={() => withdraw.mutate(pending.id)}
              >
                Withdraw
              </button>
            </div>
          )}
          {!pending && give && get && (
            <div className={styles.tradeCardGold}>
              <span className={styles.tradeText}>
                Trade {nameOf(give)} for {nameOf(get)}
                {before !== undefined && after !== undefined && (
                  <span className={after < before ? styles.worse : styles.better}>
                    Balance {before}% → {after}%
                  </span>
                )}
              </span>
              <button
                type="button"
                className={styles.primary}
                disabled={send.isPending}
                onClick={() => send.mutate()}
              >
                Send to {nameOf(otherCaptain)}
              </button>
            </div>
          )}
          {!pending && !(give && get) && (
            <p className={styles.hint}>
              Pick one of your players and one of {nameOf(otherCaptain)}’s to propose a trade.
              Captains (C) stay put.
            </p>
          )}
        </div>
      )}

      {trading &&
        (myCaptainSide ? (
          <button
            type="button"
            className={iPressed ? styles.startDone : styles.start}
            aria-pressed={iPressed}
            disabled={iPressed || start.isPending}
            onClick={() => start.mutate()}
          >
            {iPressed ? `Waiting for ${nameOf(otherCaptain)}` : 'Press start'}
          </button>
        ) : (
          <p className={styles.hint}>
            Waiting for {nameOf(match.captain_a)} and {nameOf(match.captain_b)} to press start.
          </p>
        ))}
      {match.status === 'live' &&
        (myCaptainSide ? (
          <button
            type="button"
            className={styles.start}
            disabled={over.isPending}
            onClick={() => over.mutate()}
          >
            Match over
          </button>
        ) : (
          <p className={styles.hint}>Match in progress.</p>
        ))}
      {match.status === 'over' &&
        (myCaptainSide && canPlayAgain ? (
          <div className={styles.again}>
            <h2 className={styles.againTitle}>Play again</h2>
            <div className={styles.tradeButtons}>
              <button
                type="button"
                className={styles.primary}
                disabled={again.isPending}
                onClick={() => again.mutate(false)}
              >
                Same sides
              </button>
              <button
                type="button"
                className={styles.ghost}
                disabled={again.isPending}
                onClick={() => again.mutate(true)}
              >
                New sides
              </button>
            </div>
          </div>
        ) : (
          <p className={styles.hint}>Game over · rate after your last game today</p>
        ))}

      <p className={styles.error} role="alert">
        {failure ? errorMessage(failure) : null}
      </p>

      {!myCaptainSide && (
        <Link to={`/matches/${match.id}`} className={styles.ghostLink}>
          Match details ›
        </Link>
      )}
    </section>
  )
}
