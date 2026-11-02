import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { playersQuery, useMe } from '../auth/session.ts'
import { api, type MatchupOption } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDate, formatDateTime, formatScore } from '../lib/format.ts'
import { playersIn } from '../lib/match.ts'
import styles from './Captains.module.css'

// Captain matchup vote (docs/PLAN.md → Screens, design-reference/Captains.dc.html). Counts show
// only after you vote. You can't vote for a pair you're in, and a pending rating blocks voting.

function tagFor(o: MatchupOption) {
  if (o.last_faced_at) return `Rematch of ${formatDate(o.last_faced_at)}`
  if (o.recent_captaincies === 0) return 'Neither has captained recently'
  return 'First time facing off'
}

export default function Captains() {
  const { matchId = '' } = useParams()
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const queryClient = useQueryClient()
  const state = useQuery({
    queryKey: ['matchup', matchId],
    queryFn: () => api.getMatchupState(matchId),
  })
  const request = useQuery({ queryKey: ['match', matchId], queryFn: () => api.getMatch(matchId) })
  const [pick, setPick] = useState<string | null>(null)
  const [nominating, setNominating] = useState(false)
  const [nominee1, setNominee1] = useState('')
  const [nominee2, setNominee2] = useState('')

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['matchup', matchId] }),
      queryClient.invalidateQueries({ queryKey: ['match', matchId] }),
      queryClient.invalidateQueries({ queryKey: ['matches'] }),
    ])
  const vote = useMutation({
    mutationFn: (optionId: string) => api.voteMatchup(matchId, optionId),
    onSettled: refresh,
  })
  const nominate = useMutation({
    mutationFn: () => api.nominateMatchup(matchId, nominee1, nominee2),
    onSuccess: () => {
      setNominating(false)
      setNominee1('')
      setNominee2('')
    },
    onSettled: refresh,
  })

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? 'Someone') : '')
  const match = request.data?.match
  const back = (
    <div className={styles.top}>
      <Link to={`/matches/${matchId}`} className={styles.back}>
        ‹ {match ? `${formatDate(match.starts_at)} match` : 'Match'}
      </Link>
    </div>
  )

  if (state.isPending) {
    return (
      <section className={styles.screen}>
        {back}
        <h1 className={styles.title}>Captain matchup vote</h1>
        <p className={styles.muted} role="status">
          Loading…
        </p>
      </section>
    )
  }
  if (state.isError || !state.data) {
    return (
      <section className={styles.screen}>
        {back}
        <h1 className={styles.title}>Captain matchup vote</h1>
        {state.isError ? (
          <button type="button" className={styles.ghost} onClick={() => state.refetch()}>
            Couldn't load the vote. Try again
          </button>
        ) : (
          <p className={styles.muted}>Match not found.</p>
        )}
      </section>
    )
  }

  const s = state.data
  if (s.status !== 'matchup_vote' && s.captain_a) {
    return (
      <section className={styles.screen}>
        {back}
        <header className={styles.header}>
          <span className={styles.eyebrow}>CAPTAINS PICKED</span>
          <h1 className={styles.title}>
            {nameOf(s.captain_a)} vs {nameOf(s.captain_b)}
          </h1>
          <p className={styles.muted}>Voting is over and the teams are split.</p>
        </header>
        <Link to="/teams" className={styles.cast}>
          See the teams ›
        </Link>
      </section>
    )
  }

  const totalVotes = s.options.reduce((t, o) => t + (o.votes ?? 0), 0)
  const chosen = pick ?? s.my_vote
  const canVote = s.status === 'matchup_vote' && !s.pending
  const inMatch = playersIn(request.data?.participants ?? [])
  const failure = vote.error ?? nominate.error

  return (
    <section className={styles.screen}>
      {back}
      <header className={styles.header}>
        <span className={styles.eyebrow}>MATCH SCHEDULED · {s.participants} PLAYERS IN</span>
        <h1 className={styles.title}>Pick the captains</h1>
        <p className={styles.muted}>
          {s.voted} of {s.participants} voted · closes at 60%
          {s.vote_closes_at ? ` or ${formatDateTime(s.vote_closes_at)}` : ''}
        </p>
      </header>

      {s.pending && (
        <Link to="/rate" className={styles.banner}>
          Rate your last match to vote ›
        </Link>
      )}

      <ul className={styles.options}>
        {s.options.map((o) => {
          const mine = me?.id === o.player_1 || me?.id === o.player_2
          const on = chosen === o.id
          return (
            <li key={o.id}>
              <button
                type="button"
                className={on ? styles.optionOn : styles.option}
                aria-pressed={on}
                disabled={!canVote || mine}
                onClick={() => setPick(o.id)}
              >
                <span className={styles.optionHead}>
                  <span className={styles.pair}>
                    {nameOf(o.player_1)} vs {nameOf(o.player_2)}
                  </span>
                  <span className={styles.ratings}>
                    {formatScore(o.overall_1)} · {formatScore(o.overall_2)}
                  </span>
                </span>
                <span className={styles.tag}>
                  {mine ? 'You’re in this pair' : tagFor(o)}
                  {o.source === 'nominated' ? ' · nominated' : ''}
                </span>
                {o.votes !== null && (
                  <span className={styles.countRow}>
                    <span className={styles.bar}>
                      <span
                        className={styles.barFill}
                        style={{
                          width: `${totalVotes ? Math.round((o.votes / totalVotes) * 100) : 0}%`,
                        }}
                      />
                    </span>
                    <span className={styles.count}>
                      {o.votes} {o.votes === 1 ? 'vote' : 'votes'}
                    </span>
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>

      {canVote && s.options.length < 6 && !nominating && (
        <button type="button" className={styles.nominate} onClick={() => setNominating(true)}>
          + Nominate a different matchup
        </button>
      )}
      {nominating && (
        <div className={styles.nominateForm}>
          <label className={styles.field}>
            <span>Captain 1</span>
            <select value={nominee1} onChange={(e) => setNominee1(e.target.value)}>
              <option value="">Pick a player</option>
              {inMatch.map((p) => (
                <option key={p.player_id} value={p.player_id}>
                  {nameOf(p.player_id)}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Captain 2</span>
            <select value={nominee2} onChange={(e) => setNominee2(e.target.value)}>
              <option value="">Pick a player</option>
              {inMatch
                .filter((p) => p.player_id !== nominee1)
                .map((p) => (
                  <option key={p.player_id} value={p.player_id}>
                    {nameOf(p.player_id)}
                  </option>
                ))}
            </select>
          </label>
          <div className={styles.nominateButtons}>
            <button type="button" className={styles.ghost} onClick={() => setNominating(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={styles.add}
              disabled={!nominee1 || !nominee2 || nominate.isPending}
              onClick={() => nominate.mutate()}
            >
              Add matchup
            </button>
          </div>
        </div>
      )}

      <p className={styles.error} role="alert">
        {failure ? errorMessage(failure) : null}
      </p>

      <div className={styles.footer}>
        {canVote && (!s.my_vote || (pick && pick !== s.my_vote)) ? (
          <button
            type="button"
            className={styles.cast}
            disabled={!chosen || vote.isPending}
            onClick={() => chosen && vote.mutate(chosen)}
          >
            {s.my_vote ? 'Change vote' : 'Cast vote'}
          </button>
        ) : s.my_vote ? (
          <p className={styles.cast_done}>Vote cast · teams split when voting closes</p>
        ) : null}
        <p className={styles.small}>
          Suggested from players with close ratings who haven’t captained recently. Vote counts show
          after you vote.
        </p>
      </div>
    </section>
  )
}
