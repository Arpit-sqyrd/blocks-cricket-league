import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { adminRequestsQuery, playersQuery, ratingsOn, useMe } from '../auth/session.ts'
import { Avatar } from '../components/Avatar.tsx'
import { Counter, Counters, Court, Tag } from '../components/Ground.tsx'
import { Intro } from '../components/Intro.tsx'
import { PlayerCard } from '../components/PlayerCard.tsx'
import { Skeleton } from '../components/Skeleton.tsx'
import { api, type Participant, type RecentResult } from '../lib/api.ts'
import { errorMessage } from '../lib/errors.ts'
import { formatDate, formatDateTime } from '../lib/format.ts'
import { whatsNext, type UpcomingMatch } from '../lib/home.ts'
import { introSeen } from '../lib/intro.ts'
import { playersIn, statusLine } from '../lib/match.ts'
import styles from './Home.module.css'

// Home (docs/PLAN.md → Screens → Home): greeting, the admins' waiting card, one "What's next"
// card, your player card, then upcoming matches as compact cards.

function Faces({
  participants,
  names,
}: {
  participants: Participant[]
  names: Map<string, string>
}) {
  const inList = playersIn(participants)
  const shown = inList.slice(0, 5)
  return (
    <span className={styles.faces} aria-hidden="true">
      {shown.map((p) => (
        <Avatar key={p.player_id} id={p.player_id} name={names.get(p.player_id) ?? '?'} size={26} />
      ))}
      {inList.length > shown.length && (
        <span className={styles.more}>+{inList.length - shown.length}</span>
      )}
    </span>
  )
}

// The next match as a small ground with everyone who's in standing on it (The Ground, screen 2).
function WhoGround({
  participants,
  names,
  meId,
  tag,
}: {
  participants: Participant[]
  names: Map<string, string>
  meId: string
  tag: string
}) {
  const inList = playersIn(participants)
  return (
    <Court pitch compact className={styles.heroCourt}>
      <Counters label="Who’s in">
        {inList.map((p) => (
          <li key={p.player_id}>
            <Counter
              name={names.get(p.player_id) ?? 'Someone'}
              side={p.team}
              me={p.player_id === meId}
              size="s"
            />
          </li>
        ))}
      </Counters>
      <Tag className={styles.heroTag}>{tag}</Tag>
    </Court>
  )
}

function MatchCard(props: {
  item: UpcomingMatch
  meId: string
  minPlayers: number
  names: Map<string, string>
}) {
  const { item, meId, minPlayers, names } = props
  const { match, participants } = item
  const inCount = playersIn(participants).length
  const mine = participants.find((p) => p.player_id === meId)
  const answer = !mine ? null : mine.left_at ? 'You can’t make it' : 'You’re in'
  return (
    <Link to={`/matches/${match.id}`} className={styles.match}>
      <span className={styles.matchWhen}>{formatDateTime(match.starts_at)}</span>
      <span className={styles.matchSub}>
        {match.venue} · {inCount} in{answer ? ` · ${answer}` : ''}
      </span>
      <span className={styles.matchFoot}>
        <Faces participants={participants} names={names} />
        <span className={styles.matchStatus}>
          {statusLine(match.status, inCount, minPlayers)} ›
        </span>
      </span>
    </Link>
  )
}

// Phase 6g: a finished match, from Team A's side: the result, and the score when kept.
function ResultCard({ item }: { item: RecentResult }) {
  const a = item.captain_a ? `Team ${item.captain_a}` : 'Team A'
  const b = item.captain_b ? `Team ${item.captain_b}` : 'Team B'
  const s = item.score
  const result =
    s?.result === 'won'
      ? `${a} won`
      : s?.result === 'lost'
        ? `${b} won`
        : s?.result === 'tie'
          ? 'Tied'
          : 'No result'
  const scored = !!s && (s.runs !== null || s.opp_runs !== null)
  return (
    <Link to={`/matches/${item.match_id}`} className={styles.result}>
      <span className={styles.resultWhen}>
        {formatDate(item.starts_at)} · {a} v {b}
      </span>
      <span className={styles.resultLine}>
        <span className={styles.resultWinner}>{result}</span>
        {scored && (
          <span className={styles.resultScore}>
            {s.runs ?? '–'}/{s.wickets ?? 0} v {s.opp_runs ?? '–'}/{s.opp_wickets ?? 0}
          </span>
        )}
      </span>
    </Link>
  )
}

export default function Home() {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const players = useQuery(playersQuery)
  const matches = useQuery({ queryKey: ['matches'], queryFn: api.listUpcomingMatches })
  // Phase 6g: with ratings off there is nothing to rate, no Season 0 and no player card.
  const on = ratingsOn(me)
  const pending = useQuery({
    queryKey: ['pending', null],
    queryFn: () => api.getPendingRating(),
    enabled: on,
  })
  const revealAt = me?.config.season0_reveal_at ?? null
  const season0Open = on && revealAt !== null && new Date(revealAt) > new Date()
  const standing = useQuery({
    queryKey: ['profile', me?.id],
    queryFn: () => api.getProfile(me!.id),
    enabled: !!me && on && !season0Open,
  })
  const requests = useQuery({ ...adminRequestsQuery, enabled: !!me?.isAdmin })
  const recent = useQuery({
    queryKey: ['recent'],
    queryFn: () => api.getRecentResults(5),
    enabled: !!me && !on,
  })
  // "How it works", once per device after a first sign-in (Task 40).
  const [showIntro, setShowIntro] = useState(() => !introSeen())
  // I'm in from the hero card, with the same soft rating gate as the Match screen.
  const join = useMutation({
    mutationFn: async (matchId: string) => {
      if (await api.getPendingRating(matchId)) {
        navigate(`/rate?join=${matchId}`)
        return
      }
      await api.joinMatch(matchId)
      navigate(`/matches/${matchId}`, { state: { joined: true } })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['matches'] }),
  })
  if (!me) return null

  const names = new Map((players.data ?? []).map((p) => [p.id, p.display_name]))
  const waiting = (requests.data?.joins.length ?? 0) + (requests.data?.resets.length ?? 0)
  const r = standing.data?.ratings
  const ready = matches.isSuccess && (!on || !pending.isPending)
  // A query that is fetching for the first time; a switched-off one doesn't count.
  const loading = (q: { isPending: boolean; fetchStatus: string }) =>
    q.isPending && q.fetchStatus !== 'idle'
  const bodyReady = ![matches, pending, standing, requests, recent, players].some(loading)
  const next = ready
    ? whatsNext({
        meId: me.id,
        pending: on ? pending.data : null,
        matches: matches.data,
        season0Open,
      })
    : null
  const heroId = next?.kind === 'mine' || next?.kind === 'next' ? next.item.match.id : null

  let hero = null
  if (next?.kind === 'rate') {
    hero = (
      <Link to="/rate" className={styles.hero}>
        <span className={styles.heroEyebrow}>What’s next · Rate your match</span>
        <span className={styles.heroTitle}>
          {next.pending.games > 1
            ? `Rate today’s ${next.pending.games} matches ›`
            : 'Rate your teammates ›'}
        </span>
        <span className={styles.heroSub}>
          {next.pending.remaining} {next.pending.remaining === 1 ? 'player' : 'players'} left ·
          unlocks the latest rankings
        </span>
      </Link>
    )
  } else if (next?.kind === 'mine') {
    const { match, participants } = next.item
    hero = (
      <div className={styles.hero}>
        <Link to={`/matches/${match.id}`} className={styles.heroHead}>
          <span className={styles.heroEyebrow}>
            What’s next · {formatDateTime(match.starts_at)}
          </span>
          <span className={styles.heroTitle}>
            {match.status === 'live' ? 'Match on ›' : 'Teams are out ›'}
          </span>
          <span className={styles.heroSub}>{match.venue}</span>
        </Link>
        <WhoGround
          participants={participants}
          names={names}
          meId={me.id}
          tag={`${playersIn(participants).length} in`}
        />
      </div>
    )
  } else if (next?.kind === 'next') {
    const { match, participants } = next.item
    const inCount = playersIn(participants).length
    const amIn = participants.some((p) => p.player_id === me.id && !p.left_at)
    hero = (
      <div className={styles.hero}>
        <span className={styles.heroEyebrow}>What’s next · Next match</span>
        <Link to={`/matches/${match.id}`} className={styles.heroTitleLink}>
          {formatDateTime(match.starts_at)} ›
        </Link>
        <span className={styles.heroSub}>
          {match.venue} · {inCount} in
        </span>
        <WhoGround
          participants={participants}
          names={names}
          meId={me.id}
          tag={`${inCount} in · ${statusLine(match.status, inCount, me.config.min_players)}`}
        />
        <span className={styles.heroFoot}>
          {amIn ? (
            <span className={styles.inTag}>You’re in</span>
          ) : (
            <button
              type="button"
              className={styles.imIn}
              disabled={join.isPending}
              onClick={() => join.mutate(match.id)}
            >
              I’m in
            </button>
          )}
        </span>
        {join.error && (
          <p className={styles.error} role="alert">
            {errorMessage(join.error)}
          </p>
        )}
      </div>
    )
  } else if (next?.kind === 'season0') {
    hero = (
      <Link to="/season0" className={styles.hero}>
        <span className={styles.heroEyebrow}>What’s next · Season 0</span>
        <span className={styles.heroTitle}>Rate your teammates ›</span>
        <span className={styles.heroSub}>Rankings come out {formatDateTime(revealAt!)}</span>
      </Link>
    )
  } else if (next?.kind === 'propose') {
    hero = (
      <Link to="/matches/new" className={styles.hero}>
        <span className={styles.heroEyebrow}>What’s next</span>
        <span className={styles.heroTitle}>Propose a match ›</span>
        <span className={styles.heroSub}>No match planned yet. Pick a time and venue.</span>
      </Link>
    )
  }

  const others = (matches.data ?? []).filter((m) => m.match.id !== heroId)

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <div className={styles.greeting}>
          <span className={styles.eyebrow}>Office Cricket League</span>
          <h1 className={styles.title}>Hi, {me.name}</h1>
        </div>
        <Link to="/me" className={styles.avatarLink} aria-label="Me">
          <Avatar id={me.id} name={me.name} size={44} />
        </Link>
      </header>
      {/* Everything below the greeting waits for its data and then draws once, in place: a
          placeholder of the wrong height made the screen jump when it loaded (Jerry, 2026-11-17). */}
      {!bodyReady ? (
        <p className={styles.note} role="status">
          Loading…
        </p>
      ) : (
        <>
          {me.isAdmin && waiting > 0 && (
            <Link to="/admin" className={styles.stale}>
              {waiting} {waiting === 1 ? 'request' : 'requests'} to approve ›
            </Link>
          )}

          {hero}
          {matches.isError && (
            <div className={styles.retryCard}>
              <p className={styles.note}>Couldn’t load the matches.</p>
              <button type="button" className={styles.retry} onClick={() => matches.refetch()}>
                Try again
              </button>
            </div>
          )}

          {!on ? null : season0Open ? (
            <div className={styles.reveal}>
              <span className={styles.matchLabel}>Your player card</span>
              <span className={styles.heroSub}>Rankings come out {formatDateTime(revealAt!)}</span>
            </div>
          ) : (
            <>
              {standing.data?.stale && (
                <Link to="/rate" className={styles.stale}>
                  Rate your last match to see the latest rankings ›
                </Link>
              )}
              {standing.isPending && <Skeleton height={180} />}
              {standing.data && (
                // The link's name must contain the card's visible text (axe label-content-name-mismatch),
                // so the "Your player card" prefix is visually hidden text rather than an aria-label.
                <Link to="/me" className={styles.cardLink}>
                  <span className={styles.srOnly}>Your player card: </span>
                  <PlayerCard id={me.id} name={me.name} ratings={r ?? null} />
                </Link>
              )}
            </>
          )}

          <section className={styles.matches} aria-label="Upcoming matches">
            {matches.isPending && (
              <span className={styles.srOnly} role="status">
                Loading matches…
              </span>
            )}
            {others.length > 0 && <h2 className={styles.h2}>Upcoming</h2>}
            {others.map((item) => (
              <MatchCard
                key={item.match.id}
                item={item}
                meId={me.id}
                minPlayers={me.config.min_players}
                names={names}
              />
            ))}
            {!on && (recent.data?.length ?? 0) > 0 && (
              <>
                <h2 className={styles.h2}>Recent results</h2>
                {recent.data!.map((item) => (
                  <ResultCard key={item.match_id} item={item} />
                ))}
              </>
            )}
            {next && next.kind !== 'propose' && (
              <Link to="/matches/new" className={styles.propose}>
                Propose a match ›
              </Link>
            )}
          </section>
        </>
      )}
      {showIntro && (
        <Intro season0RevealAt={revealAt} ratingsOn={on} onDone={() => setShowIntro(false)} />
      )}
    </section>
  )
}
