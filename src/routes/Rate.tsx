import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { playersQuery } from '../auth/session.ts'
import { Avatar } from '../components/Avatar.tsx'
import { api, RpcError, type MatchScores, type QueuePlayer } from '../lib/api.ts'
import { errorMessage, isNetworkError } from '../lib/errors.ts'
import styles from './Rate.module.css'

// Rate a player (docs/PLAN.md → Screens, design-reference/Rate.dc.html). With no ?match the screen
// walks the caller's pending matches, oldest first ("Match 2 of 3"). ?join=<match> is the soft gate:
// "Join now, rate later" joins at once; finishing the queue joins and returns to the request.

type Skill = 'bat' | 'bowl' | 'field'
type Pick = number | 'skip' | undefined
const SKILLS: { key: Skill; label: string; skip?: string }[] = [
  { key: 'bat', label: 'Batting', skip: 'Didn’t bat' },
  { key: 'bowl', label: 'Bowling', skip: 'Didn’t bowl' },
  { key: 'field', label: 'Fielding' },
]
const LATE_AFTER_MS = 48 * 36e5

export default function Rate() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const joinId = params.get('join')
  const fixedMatch = params.get('match')
  const pending = useQuery({
    queryKey: ['pending', joinId],
    queryFn: () => api.getPendingRating(joinId ?? undefined),
    enabled: !fixedMatch,
  })
  const matchId = fixedMatch ?? pending.data?.match_id ?? null
  const queue = useQuery({
    queryKey: ['queue', matchId],
    queryFn: () => api.getRatingQueue(matchId!),
    enabled: !!matchId,
  })
  const completion = useQuery({
    queryKey: ['completion', matchId],
    queryFn: () => api.getRatingCompletion(matchId!),
    enabled: !!matchId,
  })
  const request = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => api.getMatch(matchId!),
    enabled: !!matchId,
  })
  const [picks, setPicks] = useState<Record<Skill, Pick>>({
    bat: undefined,
    bowl: undefined,
    field: undefined,
  })
  const [now] = useState(() => Date.now())

  const join = useMutation({
    mutationFn: () => api.joinMatch(joinId!),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['matches'] })
      navigate(`/matches/${joinId}`, { state: { joined: true } })
    },
  })
  const submit = useMutation({
    mutationFn: ({ player, scores }: { player: QueuePlayer; scores: MatchScores }) =>
      api.submitMatchRatings(matchId!, player.player_id, scores),
    onSuccess: async () => {
      submit.reset()
      setPicks({ bat: undefined, bowl: undefined, field: undefined })
      await queryClient.invalidateQueries({ queryKey: ['queue', matchId] })
      await queryClient.invalidateQueries({ queryKey: ['completion', matchId] })
    },
  })

  const rows = queue.data ?? []
  const current = rows.find((r) => !r.done)
  const position = current ? rows.indexOf(current) + 1 : rows.length
  const match = request.data?.match
  const players = useQuery(playersQuery)
  // "Team Aman": teams go by their captain's name.
  const teamName = (team: 'A' | 'B') => {
    const captain = team === 'A' ? match?.captain_a : match?.captain_b
    const name = captain && players.data?.find((p) => p.id === captain)?.display_name
    return name ? `Team ${name}` : `Team ${team}`
  }
  const closed = submit.error instanceof RpcError && submit.error.code === 'RATING_WINDOW_CLOSED'

  async function finishQueue() {
    // This game is done: refresh everything that depends on the pending rule.
    await Promise.all(
      [['pending'], ['leaderboard'], ['profile'], ['matches'], ['captains']].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    )
  }

  const top = (
    <div className={styles.top}>
      <Link to="/" className={styles.back}>
        ‹ Home
      </Link>
      {current && (
        <span className={styles.position}>
          {pending.data && pending.data.day_games > 1 && !fixedMatch
            ? `Match ${pending.data.game_number} of ${pending.data.day_games} · player ${position} of ${rows.length}`
            : `Player ${position} of ${rows.length}`}
        </span>
      )}
    </div>
  )

  if (!matchId) {
    const loading = pending.isPending && !fixedMatch
    return (
      <section className={styles.screen}>
        {top}
        <h1 className={styles.title}>Rate a player</h1>
        {loading ? (
          <p className={styles.muted} role="status">
            Loading…
          </p>
        ) : (
          <>
            <p className={styles.muted}>You’re all caught up. Nobody is waiting on your ratings.</p>
            {joinId ? (
              <button type="button" className={styles.next} onClick={() => join.mutate()}>
                Join the match ›
              </button>
            ) : (
              <Link to="/rankings" className={styles.next}>
                See the rankings ›
              </Link>
            )}
          </>
        )}
      </section>
    )
  }

  if (queue.isSuccess && !current) {
    // Another unfinished game that day comes next; otherwise rankings unlock (and the soft gate
    // joins the match it was opened from).
    const moreGames = !fixedMatch && (pending.data?.games ?? 0) > 1
    return (
      <section className={styles.screen}>
        {top}
        <p className={styles.pop} aria-hidden="true">
          All rated
        </p>
        <h1 className={styles.title}>{moreGames ? 'Match rated' : 'Latest rankings unlocked'}</h1>
        <p className={styles.muted}>Thanks, that’s everyone from this match.</p>
        {fixedMatch ? (
          <Link to="/rankings" className={styles.next}>
            See the rankings ›
          </Link>
        ) : (
          <button
            type="button"
            className={styles.next}
            disabled={join.isPending}
            onClick={async () => {
              await finishQueue()
              if (moreGames) return
              if (joinId) join.mutate()
              else navigate('/rankings')
            }}
          >
            {moreGames ? 'Next match ›' : joinId ? 'Join the match ›' : 'See the rankings ›'}
          </button>
        )}
      </section>
    )
  }

  const ready = SKILLS.every((s) => picks[s.key] !== undefined)
  const scores = (): MatchScores => ({
    bat: typeof picks.bat === 'number' ? picks.bat : null,
    bowl: typeof picks.bowl === 'number' ? picks.bowl : null,
    field: picks.field as number,
  })

  return (
    <section className={styles.screen}>
      {top}
      <div className={styles.progress} aria-hidden="true">
        <span style={{ width: `${rows.length ? ((position - 1) / rows.length) * 100 : 0}%` }} />
      </div>
      {completion.data && (
        <p className={styles.completion}>
          {completion.data.rated} of {completion.data.total} have rated
        </p>
      )}
      {match?.over_at && now - new Date(match.over_at).getTime() > LATE_AFTER_MS && (
        <p className={styles.banner}>Late ratings still count and unlock the latest rankings.</p>
      )}

      {closed ? (
        <p className={styles.banner}>Rating has closed for this match.</p>
      ) : (
        current && (
          <>
            <header className={styles.player}>
              <Avatar id={current.player_id} name={current.display_name} size={52} />
              <span className={styles.who}>
                <h1 className={styles.title}>{current.display_name}</h1>
                {current.team && (
                  <span className={styles.muted}>Played for {teamName(current.team)}</span>
                )}
              </span>
            </header>
            <ul className={styles.legend} aria-label="What the numbers mean">
              <li>1–3 off day</li>
              <li>4–6 solid</li>
              <li>7–8 strong</li>
              <li>9–10 match-winner</li>
            </ul>

            {SKILLS.map((s) => {
              const pick = picks[s.key]
              return (
                <div key={s.key} className={styles.skill}>
                  <div className={styles.skillHead}>
                    <span className={styles.skillLabel}>
                      {s.label}
                      <span className={styles.value}>{typeof pick === 'number' ? pick : ''}</span>
                    </span>
                    {s.skip && (
                      <button
                        type="button"
                        className={pick === 'skip' ? styles.skipOn : styles.skip}
                        aria-pressed={pick === 'skip'}
                        onClick={() =>
                          setPicks((p) => ({ ...p, [s.key]: pick === 'skip' ? undefined : 'skip' }))
                        }
                      >
                        {s.skip}
                      </button>
                    )}
                  </div>
                  {pick === 'skip' ? (
                    <p className={styles.skipped}>Skipped · won’t affect their rating</p>
                  ) : (
                    <div className={styles.grid}>
                      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={pick === n ? styles.numOn : styles.num}
                          aria-label={`${s.label} ${n}`}
                          aria-pressed={pick === n}
                          onClick={() => setPicks((p) => ({ ...p, [s.key]: n }))}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}

            <p className={styles.error} role="alert">
              {submit.error && !closed && !isNetworkError(submit.error)
                ? errorMessage(submit.error)
                : null}
            </p>
            {/* The network dropped: keep the answer on screen and offer the same save again. */}
            {submit.error && isNetworkError(submit.error) && submit.variables && (
              <button
                type="button"
                className={styles.retrySave}
                disabled={submit.isPending}
                onClick={() => submit.mutate(submit.variables!)}
              >
                Not saved · retry
              </button>
            )}
            <div className={styles.footer}>
              <button
                type="button"
                className={styles.next}
                disabled={!ready || submit.isPending}
                onClick={() => submit.mutate({ player: current, scores: scores() })}
              >
                {ready ? 'Next player ›' : 'Rate each skill to continue'}
              </button>
              <button
                type="button"
                className={styles.unseen}
                disabled={submit.isPending}
                onClick={() => submit.mutate({ player: current, scores: { unseen: true } })}
              >
                Didn’t see enough of this player
              </button>
              <p className={styles.small}>
                Ratings are anonymous. Only averages of 4 or more show.
              </p>
              {joinId && pending.data?.gate !== 'hard' && (
                <button type="button" className={styles.later} onClick={() => join.mutate()}>
                  Join now, rate later
                </button>
              )}
            </div>
          </>
        )
      )}
    </section>
  )
}
