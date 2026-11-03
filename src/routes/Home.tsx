import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { adminRequestsQuery, useMe } from '../auth/session.ts'
import { AccountSheet } from '../components/AccountSheet.tsx'
import { Skeleton } from '../components/Skeleton.tsx'
import { api, type Match, type Participant } from '../lib/api.ts'
import { formatDateTime, formatScore } from '../lib/format.ts'
import { playersIn, quorumText } from '../lib/match.ts'
import styles from './Home.module.css'

// Header from design-reference/Main.dc.html. Before the reveal, Season 0 is the primary action
// (docs/PLAN.md → First 5 seconds). A pending rating comes first once the day's games are done.
// Then your standing (with the stale banner while you're pending) and every upcoming match.

function MatchCard(props: {
  match: Match
  participants: Participant[]
  meId: string
  minPlayers: number
  next: boolean
}) {
  const { match, participants, meId, minPlayers, next } = props
  const inCount = playersIn(participants).length
  const mine = participants.find((p) => p.player_id === meId)
  const answer = !mine ? null : mine.left_at ? 'You can’t make it' : 'You’re in'
  return (
    <Link to={`/matches/${match.id}`} className={styles.match}>
      {next && <span className={styles.matchLabel}>Next match</span>}
      <span className={styles.matchWhen}>{formatDateTime(match.starts_at)}</span>
      <span className={styles.matchSub}>
        {match.venue} · {inCount} in{answer ? ` · ${answer}` : ''}
      </span>
      <span className={styles.matchStatus}>{quorumText(match.status, inCount, minPlayers)} ›</span>
    </Link>
  )
}

export default function Home() {
  const { data: me } = useMe()
  const [sheetOpen, setSheetOpen] = useState(false)
  const matches = useQuery({ queryKey: ['matches'], queryFn: api.listUpcomingMatches })
  const pending = useQuery({ queryKey: ['pending', null], queryFn: () => api.getPendingRating() })
  const revealAt = me?.config.season0_reveal_at ?? null
  const season0Open = revealAt !== null && new Date(revealAt) > new Date()
  const standing = useQuery({
    queryKey: ['profile', me?.id],
    queryFn: () => api.getProfile(me!.id),
    enabled: !!me && !season0Open,
  })
  const requests = useQuery({ ...adminRequestsQuery, enabled: !!me?.isAdmin })
  if (!me) return null
  const waiting = (requests.data?.joins.length ?? 0) + (requests.data?.resets.length ?? 0)
  // While you're still in a game that hasn't finished, rating can wait until after it.
  const playingNow = (matches.data ?? []).some(
    (m) =>
      (m.match.status === 'teams_set' || m.match.status === 'live') &&
      m.participants.some((p) => p.player_id === me.id && !p.left_at),
  )
  const r = standing.data?.ratings

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <div className={styles.greeting}>
          <span className={styles.eyebrow}>OFFICE CRICKET LEAGUE</span>
          <h1 className={styles.title}>Hi, {me.name}</h1>
        </div>
        <button
          type="button"
          className={styles.avatar}
          aria-label="Account"
          aria-haspopup="dialog"
          onClick={() => setSheetOpen(true)}
        >
          {me.name.charAt(0).toUpperCase()}
        </button>
      </header>
      {me.isAdmin && waiting > 0 && (
        <Link to="/admin" className={styles.stale}>
          {waiting} waiting for an admin ›
        </Link>
      )}
      {pending.data && !playingNow && (
        <Link to="/rate" className={styles.primary}>
          <span className={styles.primaryEyebrow}>RATE YOUR MATCH</span>
          <span className={styles.primaryTitle}>
            {pending.data.games > 1
              ? `Rate today’s ${pending.data.games} games ›`
              : 'Rate your teammates ›'}
          </span>
          <span className={styles.primarySub}>
            {pending.data.remaining} {pending.data.remaining === 1 ? 'player' : 'players'} left ·
            unlocks the latest rankings
          </span>
        </Link>
      )}
      {season0Open && (
        <Link to="/season0" className={styles.primary}>
          <span className={styles.primaryEyebrow}>SEASON 0</span>
          <span className={styles.primaryTitle}>Rate 3 skills ›</span>
          <span className={styles.primarySub}>Rankings reveal {formatDateTime(revealAt)}</span>
        </Link>
      )}
      {!season0Open && standing.data?.stale && (
        <Link to="/rate" className={styles.stale}>
          Rate your last match to see the latest rankings ›
        </Link>
      )}
      {!season0Open && standing.isPending && <Skeleton height={88} />}
      {!season0Open && r && (
        <Link to="/me" className={styles.standing}>
          <span className={styles.matchLabel}>Your standing</span>
          <span className={styles.standingRow}>
            <span className={styles.standingRank}>{r.rank != null ? `#${r.rank}` : '—'}</span>
            {r.movement ? (
              <span className={r.movement > 0 ? styles.up : styles.down}>
                {r.movement > 0 ? '▲' : '▼'}
                {Math.abs(r.movement)}
              </span>
            ) : null}
            <span className={styles.standingSkills}>
              Bat {formatScore(r.bat)} · Bowl {formatScore(r.bowl)} · Field {formatScore(r.field)}
            </span>
          </span>
        </Link>
      )}
      <section className={styles.matches} aria-label="Upcoming matches">
        {matches.isPending && (
          <>
            <span className={styles.srOnly} role="status">
              Loading matches…
            </span>
            <Skeleton height={112} />
            <Skeleton height={112} />
          </>
        )}
        {matches.isError && (
          <div className={styles.retryCard}>
            <p className={styles.note}>Couldn't load the matches.</p>
            <button type="button" className={styles.retry} onClick={() => matches.refetch()}>
              Try again
            </button>
          </div>
        )}
        {matches.isSuccess && matches.data.length === 0 && (
          <Link to="/matches/new" className={styles.empty}>
            No match planned. Propose one ›
          </Link>
        )}
        {matches.data?.map(({ match, participants }, i) => (
          <MatchCard
            key={match.id}
            match={match}
            participants={participants}
            meId={me.id}
            minPlayers={me.config.min_players}
            next={i === 0}
          />
        ))}
        {matches.isSuccess && matches.data.length > 0 && (
          <Link to="/matches/new" className={styles.propose}>
            Propose another match ›
          </Link>
        )}
      </section>
      <AccountSheet me={me} open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </section>
  )
}
