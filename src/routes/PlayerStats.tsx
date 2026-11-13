import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { Avatar } from '../components/Avatar.tsx'
import { MatchHistory } from '../components/MatchHistory.tsx'
import { api, type PlayerStats as Stats } from '../lib/api.ts'
import styles from './PlayerStats.module.css'

// Player stats (docs/PLAN.md → Screens → Player stats; Phase 6g, ratings off): matches and
// results, then batting, bowling and fielding from live-scored matches, then match history.
// /players/:playerId for anyone, and Me for yourself. Public match facts only; no ratings.

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`
const dash = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : Number(value).toFixed(digits)

function Tiles({ items }: { items: [string, string][] }) {
  return (
    <dl className={styles.tiles}>
      {items.map(([label, value]) => (
        <div key={label} className={styles.tile}>
          <dt className={styles.tileLabel}>{label}</dt>
          <dd className={styles.tileValue}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Body({ stats }: { stats: Stats }) {
  const { batting: bat, bowling: bowl, fielding: field } = stats
  return (
    <>
      <p className={styles.record}>
        {stats.played} {stats.played === 1 ? 'match' : 'matches'} · {stats.won} won · {stats.lost}{' '}
        lost{stats.tied ? ` · ${stats.tied} tied` : ''}
      </p>

      <section className={styles.block} aria-labelledby="stats-batting">
        <h2 id="stats-batting" className={styles.h2}>
          Batting
        </h2>
        <Tiles
          items={[
            ['Innings', String(bat.innings)],
            ['Runs', String(bat.runs)],
            ['Highest', dash(bat.highest)],
            ['Average', dash(bat.average, 1)],
            ['Strike rate', dash(bat.strike_rate, 1)],
            ['4s / 6s', `${bat.fours} / ${bat.sixes}`],
          ]}
        />
      </section>

      <section className={styles.block} aria-labelledby="stats-bowling">
        <h2 id="stats-bowling" className={styles.h2}>
          Bowling
        </h2>
        <Tiles
          items={[
            ['Overs', overs(bowl.balls)],
            ['Wickets', String(bowl.wickets)],
            ['Runs', String(bowl.runs)],
            ['Economy', dash(bowl.economy, 1)],
            ['Best', bowl.best ? `${bowl.best.wickets}/${bowl.best.runs}` : '–'],
          ]}
        />
      </section>

      <section className={styles.block} aria-labelledby="stats-fielding">
        <h2 id="stats-fielding" className={styles.h2}>
          Fielding
        </h2>
        <Tiles
          items={[
            ['Catches', String(field.catches)],
            ['Run outs', String(field.run_outs)],
            ['Stumpings', String(field.stumpings)],
          ]}
        />
      </section>
      <p className={styles.note}>Batting, bowling and fielding count matches scored live.</p>

      <MatchHistory items={stats.history} />
    </>
  )
}

export default function PlayerStats({ playerId: forId }: { playerId?: string }) {
  const { data: me } = useMe()
  const { playerId } = useParams()
  const id = forId ?? playerId ?? me?.id
  const stats = useQuery({
    queryKey: ['stats', id],
    queryFn: () => api.getPlayerStats(id!),
    enabled: !!id,
  })
  const s = stats.data
  const name = s?.display_name ?? (id === me?.id ? (me?.name ?? '') : '')

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        {id && <Avatar id={id} name={name || '?'} size={52} />}
        <h1 className={styles.title}>{name || 'Player'}</h1>
      </header>
      {stats.isPending && id && (
        <p className={styles.note} role="status">
          Loading…
        </p>
      )}
      {stats.isError && (
        <div className={styles.status}>
          <p className={styles.note}>Couldn’t load these stats.</p>
          <button type="button" className={styles.retry} onClick={() => stats.refetch()}>
            Try again
          </button>
        </div>
      )}
      {stats.isSuccess && !s && <p className={styles.note}>Player not found.</p>}
      {s && <Body stats={s} />}
    </section>
  )
}
