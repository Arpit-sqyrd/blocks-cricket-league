import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../auth/session.ts'
import { AccountSheet } from '../components/AccountSheet.tsx'
import { api, type Match, type Participant } from '../lib/api.ts'
import { formatDateTime } from '../lib/format.ts'
import { playersIn, quorumText } from '../lib/match.ts'
import styles from './Home.module.css'

// Header from design-reference/Main.dc.html. Before the reveal, Season 0 is the primary action
// (docs/PLAN.md → First 5 seconds). Below it, every upcoming match, soonest first. The standing
// card arrives with the stale-rankings rule in Task 18.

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
  if (!me) return null
  const revealAt = me.config.season0_reveal_at
  const season0Open = revealAt !== null && new Date(revealAt) > new Date()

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
      {season0Open && (
        <Link to="/season0" className={styles.primary}>
          <span className={styles.primaryEyebrow}>SEASON 0</span>
          <span className={styles.primaryTitle}>Rate 3 skills ›</span>
          <span className={styles.primarySub}>Rankings reveal {formatDateTime(revealAt)}</span>
        </Link>
      )}
      <section className={styles.matches} aria-label="Upcoming matches">
        {matches.isPending && (
          <p className={styles.note} role="status">
            Loading matches…
          </p>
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
