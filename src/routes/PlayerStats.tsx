import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { Counter, Court } from '../components/Ground.tsx'
import { Skeleton } from '../components/Skeleton.tsx'
import { MatchHistory } from '../components/MatchHistory.tsx'
import { api, type PlayerStats as Stats } from '../lib/api.ts'
import styles from './PlayerStats.module.css'

// Player stats (docs/PLAN.md → Screens → Player stats; Phase 6g, ratings off): matches and
// results, then batting, bowling and fielding from live-scored matches, then match history.
// /players/:playerId for anyone, and Me for yourself. Public match facts only; no ratings.
// The Ground (screen 8): the player's counter stands on the court with their last scored results
// along the boundary; their numbers sit on the bench in Bat / Bowl / Field tabs.

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`
const dash = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : Number(value).toFixed(digits)

type Tab = 'Batting' | 'Bowling' | 'Fielding'
const TABS: { tab: Tab; label: string }[] = [
  { tab: 'Batting', label: 'Bat' },
  { tab: 'Bowling', label: 'Bowl' },
  { tab: 'Fielding', label: 'Field' },
]
const FORM = { won: 'W', lost: 'L', tie: 'T' } as const
const FORM_WORDS = { won: 'won', lost: 'lost', tie: 'tied' } as const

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

function Section({ tab, shown, children }: { tab: Tab; shown: Tab; children: React.ReactNode }) {
  const id = `stats-${tab.toLowerCase()}`
  return (
    <section className={styles.block} aria-labelledby={id} hidden={tab !== shown}>
      <h2 id={id} className={styles.srOnly}>
        {tab}
      </h2>
      {children}
    </section>
  )
}

/** The last six scored results, oldest first, as W / L / T counters along the boundary. */
function Form({ stats }: { stats: Stats }) {
  const results = stats.history
    .map((h) => h.score?.result ?? null)
    .filter((r): r is 'won' | 'lost' | 'tie' => !!r)
    .slice(0, 6)
    .reverse()
  // An empty row keeps its height, so the name doesn't jump when the stats arrive.
  if (results.length === 0) return <div className={styles.form} aria-hidden="true" />
  return (
    <ol
      className={styles.form}
      aria-label={`Last ${results.length} scored results: ${results.map((r) => FORM_WORDS[r]).join(', ')}`}
    >
      {results.map((r, i) => (
        <li key={i} className={styles[r]} aria-hidden="true">
          {FORM[r]}
        </li>
      ))}
    </ol>
  )
}

function Body({ stats }: { stats: Stats }) {
  const { batting: bat, bowling: bowl, fielding: field } = stats
  const [shown, setShown] = useState<Tab>('Batting')
  return (
    <div className={styles.bench}>
      <div className={styles.tabs} role="group" aria-label="Stats">
        {TABS.map(({ tab, label }) => (
          <button
            key={tab}
            type="button"
            aria-pressed={shown === tab}
            className={shown === tab ? styles.tabOn : styles.tab}
            onClick={() => setShown(tab)}
          >
            {label}
          </button>
        ))}
      </div>
      <Section tab="Batting" shown={shown}>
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
      </Section>
      <Section tab="Bowling" shown={shown}>
        <Tiles
          items={[
            ['Overs', overs(bowl.balls)],
            ['Wickets', String(bowl.wickets)],
            ['Runs', String(bowl.runs)],
            ['Economy', dash(bowl.economy, 1)],
            ['Best', bowl.best ? `${bowl.best.wickets}/${bowl.best.runs}` : '–'],
          ]}
        />
      </Section>
      <Section tab="Fielding" shown={shown}>
        <Tiles
          items={[
            ['Catches', String(field.catches)],
            ['Run outs', String(field.run_outs)],
            ['Stumpings', String(field.stumpings)],
          ]}
        />
      </Section>
      <p className={styles.note}>Batting, bowling and fielding count matches scored live.</p>

      <MatchHistory items={stats.history} />
    </div>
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
      <Court pitch className={styles.court}>
        {s ? <Form stats={s} /> : <div className={styles.form} aria-hidden="true" />}
        <div className={styles.who}>
          {id && (
            <Counter name={name || '?'} size="l" side="A" showName={false} me={id === me?.id} />
          )}
          <h1 className={styles.title}>{name || 'Player'}</h1>
          {s ? (
            <p className={styles.record}>
              {s.played} {s.played === 1 ? 'match' : 'matches'} · {s.won} won · {s.lost} lost
              {s.tied ? ` · ${s.tied} tied` : ''}
            </p>
          ) : (
            // Holds the record line's space while loading (no layout shift).
            <p className={styles.record} aria-hidden="true" style={{ visibility: 'hidden' }}>
              0 matches · 0 won · 0 lost
            </p>
          )}
        </div>
      </Court>
      {stats.isPending && id && (
        // The same shape as the stats panel (tabs, tiles, note), so nothing jumps when it loads.
        <div className={styles.bench}>
          <Skeleton height={52} />
          <Skeleton height={139} />
          <p className={styles.note} role="status">
            Loading…
          </p>
          {/* Match history: tall enough that what follows stays below the screen until it loads. */}
          <Skeleton height={300} />
        </div>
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
