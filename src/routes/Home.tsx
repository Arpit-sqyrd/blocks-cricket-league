import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { adminRequestsQuery, playersQuery, ratingsOn, useMe } from '../auth/session.ts'
import { Icon } from '../components/Icon.tsx'
import { Intro } from '../components/Intro.tsx'
import { PlayerCard } from '../components/PlayerCard.tsx'
import { api, type Participant } from '../lib/api.ts'
import { formatDateTime } from '../lib/format.ts'
import { whatsNext, type UpcomingMatch } from '../lib/home.ts'
import { introSeen } from '../lib/intro.ts'
import { playersIn } from '../lib/match.ts'
import ui from '../styles/ui.module.css'
import styles from './Home.module.css'

// Home (docs/PLAN.md → Screens → Home; design-reference/ground-v3.html → Home): the greeting, the
// admins' waiting card, one "What's next" card, then what's coming up. Home is only about what's
// next; match history lives on each player's page (Jerry, 2026-11-17).

type Answer = 'in' | 'out' | null

function answerOf(participants: Participant[], meId: string): Answer {
  const mine = participants.find((p) => p.player_id === meId)
  if (!mine) return null
  return mine.left_at ? 'out' : 'in'
}

/**
 * An over's worth of balls (Task 47, design-reference/match-day.html): one lights up for each
 * player who's in, so a full over means there are enough to make teams.
 */
export function Balls({ count, of }: { count: number; of: number }) {
  return (
    <span className={styles.balls} role="img" aria-label={`${Math.min(count, of)} of ${of} needed`}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className={i < count ? styles.ballOn : styles.ball} />
      ))}
    </span>
  )
}

/** A match coming up, as one row: when, where, how many, and your answer. */
function ComingUpRow({ item, meId }: { item: UpcomingMatch; meId: string }) {
  const { match, participants } = item
  const inCount = playersIn(participants).length
  const answer = answerOf(participants, meId)
  return (
    <Link to={`/matches/${match.id}`} className={ui.row}>
      <span className={ui.grow}>
        <span className={styles.rowTitle}>{formatDateTime(match.starts_at)}</span>
        <span className={`${ui.caption} ${styles.block}`}>
          {match.venue} · {inCount} in
        </span>
      </span>
      {answer === 'in' ? (
        <span className={ui.tagYou}>You’re in</span>
      ) : answer === 'out' ? (
        <span className={ui.tagMuted}>Can’t make it</span>
      ) : (
        <span className={ui.caption}>Answer</span>
      )}
      <Icon name="chevron" size={16} className={ui.chev} />
    </Link>
  )
}

/** A one-line card that leads somewhere (rate, Season 0). */
function LinkCard({ to, title, sub }: { to: string; title: string; sub: string }) {
  return (
    <Link to={to} className={`${ui.card} ${ui.row} ${styles.linkCard}`}>
      <span className={ui.grow}>
        <span className={styles.cardTitle}>{title}</span>
        <span className={`${ui.caption} ${styles.block}`}>{sub}</span>
      </span>
      <Icon name="chevron" size={16} className={ui.chev} />
    </Link>
  )
}

export default function Home() {
  const { data: me } = useMe()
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
  // "How it works", once per device after a first sign-in (Task 40).
  const [showIntro, setShowIntro] = useState(() => !introSeen())
  if (!me) return null

  const waiting = (requests.data?.joins.length ?? 0) + (requests.data?.resets.length ?? 0)
  const r = standing.data?.ratings
  const ready = matches.isSuccess && (!on || !pending.isPending)
  // A query that is fetching for the first time; a switched-off one doesn't count.
  const loading = (q: { isPending: boolean; fetchStatus: string }) =>
    q.isPending && q.fetchStatus !== 'idle'
  const bodyReady = ![matches, pending, standing, requests, players].some(loading)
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
      <LinkCard
        to="/rate"
        title={
          next.pending.games > 1
            ? `Rate today’s ${next.pending.games} matches`
            : 'Rate your teammates'
        }
        sub={`${next.pending.remaining} ${next.pending.remaining === 1 ? 'player' : 'players'} left · unlocks the latest rankings`}
      />
    )
  } else if (next?.kind === 'mine' || next?.kind === 'next') {
    const { match, participants } = next.item
    const inCount = playersIn(participants).length
    const min = me.config.min_players
    const answer = answerOf(participants, me.id)
    const live = match.status === 'live'
    const state = live
      ? 'Match on'
      : match.status === 'teams_set'
        ? 'Teams are set'
        : inCount >= min
          ? 'Enough to play'
          : `${min - inCount} more to play`
    // One card that opens the match; your answer is a word on it, not two buttons (Task 47).
    hero = (
      <Link to={`/matches/${match.id}`} className={`${ui.card} ${styles.matchCard}`}>
        <span className={ui.row}>
          <span className={ui.grow}>
            <span className={styles.cardTitle}>{formatDateTime(match.starts_at)}</span>
            <span className={`${ui.caption} ${styles.block}`}>
              {match.venue} · {inCount} in
            </span>
          </span>
          {live ? (
            <span className={ui.tagLive}>Live</span>
          ) : answer === 'in' ? (
            <span className={ui.tagYou}>You’re in</span>
          ) : answer === 'out' ? (
            <span className={ui.caption}>Can’t make it</span>
          ) : (
            <span className={ui.caption}>Answer</span>
          )}
          <Icon name="chevron" size={16} className={ui.chev} />
        </span>
        <span className={ui.row}>
          <Balls count={inCount} of={min} />
          <span className={`${ui.caption} ${styles.state}`}>{state}</span>
        </span>
      </Link>
    )
  } else if (next?.kind === 'season0') {
    hero = (
      <LinkCard
        to="/season0"
        title="Rate your teammates"
        sub={`Rankings come out ${formatDateTime(revealAt!)}`}
      />
    )
  } else if (next?.kind === 'propose') {
    // The empty state: a friendly line and one action.
    hero = (
      <div className={`${ui.card} ${styles.empty}`}>
        <h2 className={styles.cardTitle}>No matches yet</h2>
        <p className={`${ui.caption} ${styles.emptyText}`}>
          Propose one and your teammates get a notification.
        </p>
        <Link to="/matches/new" className={`${ui.btn} ${ui.sm} ${ui.primary}`}>
          Propose a match
        </Link>
      </div>
    )
  }

  const others = (matches.data ?? []).filter((m) => m.match.id !== heroId)

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <span className={styles.eyebrow}>Office Cricket League</span>
        <h1 className={ui.display}>Hi, {me.name}</h1>
      </header>
      {/* Everything below the greeting waits for its data and then draws once, in place, with a
          placeholder in the card's own shape (UX-14). */}
      {!bodyReady ? (
        <div className={styles.loading} role="status">
          <span className={ui.srOnly}>Loading…</span>
          <div className={ui.card} aria-hidden="true">
            <div className={styles.skelRow}>
              <div className={ui.skel} style={{ height: 16, width: '60%' }} />
              <div className={ui.skel} style={{ height: 12, width: '80%', marginTop: 8 }} />
            </div>
            <div className={styles.skelRow}>
              <div className={ui.skel} style={{ height: 20, width: '50%' }} />
            </div>
          </div>
        </div>
      ) : (
        <>
          {me.isAdmin && waiting > 0 && (
            <Link to="/admin" className={`${ui.card} ${ui.row} ${styles.admin}`}>
              <span className={ui.grow}>
                {waiting} {waiting === 1 ? 'request' : 'requests'} to approve
              </span>
              <Icon name="chevron" size={16} className={ui.chev} />
            </Link>
          )}

          {hero}
          {matches.isError && (
            <div className={ui.errorCard}>
              <div className={ui.grow}>
                <p className={styles.errorTitle}>Couldn’t load the matches</p>
                <p className={ui.caption}>Check your signal, then try again.</p>
              </div>
              <button
                type="button"
                className={`${ui.btn} ${ui.sm} ${ui.secondary} ${ui.auto}`}
                onClick={() => matches.refetch()}
              >
                Try again
              </button>
            </div>
          )}

          {!on ? null : season0Open ? (
            <div className={`${ui.card} ${styles.reveal}`}>
              <span className={styles.cardTitle}>Your player card</span>
              <span className={ui.caption}>Rankings come out {formatDateTime(revealAt!)}</span>
            </div>
          ) : (
            <>
              {standing.data?.stale && (
                <LinkCard
                  to="/rate"
                  title="Rate your last match"
                  sub="to see the latest rankings"
                />
              )}
              {standing.isPending && <div className={ui.skel} style={{ height: 180 }} />}
              {standing.data && (
                // The link's name must contain the card's visible text (axe label-content-name-mismatch),
                // so the "Your player card" prefix is visually hidden text rather than an aria-label.
                <Link to="/me" className={styles.cardLink}>
                  <span className={ui.srOnly}>Your player card: </span>
                  <PlayerCard id={me.id} name={me.name} ratings={r ?? null} />
                </Link>
              )}
            </>
          )}

          {others.length > 0 && (
            <section className={styles.section} aria-labelledby="coming-up">
              <h2 id="coming-up" className={ui.label}>
                Coming up
              </h2>
              <div className={ui.card}>
                {others.map((item) => (
                  <ComingUpRow key={item.match.id} item={item} meId={me.id} />
                ))}
              </div>
            </section>
          )}
          {next && next.kind !== 'propose' && (
            <Link to="/matches/new" className={`${ui.btn} ${ui.sm} ${ui.secondary}`}>
              <Icon name="plus" size={18} />
              Propose a match
            </Link>
          )}
        </>
      )}
      {showIntro && (
        <Intro season0RevealAt={revealAt} ratingsOn={on} onDone={() => setShowIntro(false)} />
      )}
    </section>
  )
}
