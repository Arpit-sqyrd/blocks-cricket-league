import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { Counter, Court } from '../components/Ground.tsx'
import { MatchHistory } from '../components/MatchHistory.tsx'
import { TitleBar } from '../components/TitleBar.tsx'
import { api, type PlayerStats as Stats } from '../lib/api.ts'
import ui from '../styles/ui.module.css'
import styles from './PlayerStats.module.css'

// Player stats (docs/PLAN.md → Screens → Player stats; Phase 6g, ratings off): matches and
// results, then batting, bowling and fielding from live-scored matches, then match history.
// /players/:playerId for anyone, and Me for yourself. Public match facts only; no ratings.
// ground-v3.html fixes 31-32: a title bar with back and the player's name, form explained ("last
// 6, newest first") with letters, not just colour, and one scoreboard.

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`
const dash = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : Number(value).toFixed(digits)

type Tab = 'Batting' | 'Bowling' | 'Fielding'
const TABS: Tab[] = ['Batting', 'Bowling', 'Fielding']
const FORM = { won: 'W', lost: 'L', tie: 'T' } as const
const FORM_CLASS = { won: ui.resW, lost: ui.resL, tie: ui.resT } as const
const FORM_WORDS = { won: 'won', lost: 'lost', tie: 'tied' } as const

/** The scoreboard: one grid of numbers, the label under each (label first in the markup). */
function Board({ items }: { items: [string, string][] }) {
  return (
    <dl className={styles.board}>
      {items.map(([label, value]) => (
        <div key={label} className={styles.cell}>
          <dt className={ui.label}>{label}</dt>
          <dd className={`${ui.scoreL} ${styles.value}`}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Section({ tab, shown, children }: { tab: Tab; shown: Tab; children: React.ReactNode }) {
  const id = `stats-${tab.toLowerCase()}`
  return (
    <section aria-labelledby={id} hidden={tab !== shown}>
      <h2 id={id} className={ui.srOnly}>
        {tab}
      </h2>
      {children}
    </section>
  )
}

/** The last six scored results, newest first, as W / L / T letters. */
function Form({ stats }: { stats: Stats }) {
  const results = stats.history
    .map((h) => h.score?.result ?? null)
    .filter((r): r is 'won' | 'lost' | 'tie' => !!r)
    .slice(0, 6)
  if (results.length === 0) return null
  return (
    <div className={styles.formWrap}>
      <ol
        className={styles.form}
        aria-label={`Last ${results.length} scored results, newest first: ${results.map((r) => FORM_WORDS[r]).join(', ')}`}
      >
        {results.map((r, i) => (
          <li key={i} className={FORM_CLASS[r]} aria-hidden="true">
            {FORM[r]}
          </li>
        ))}
      </ol>
      <span className={styles.formNote} aria-hidden="true">
        Last {results.length} · newest first
      </span>
    </div>
  )
}

function Body({ stats }: { stats: Stats }) {
  const { batting: bat, bowling: bowl, fielding: field } = stats
  const [shown, setShown] = useState<Tab>('Batting')
  return (
    <>
      <div className={`${ui.utabs} ${styles.tabs}`} role="group" aria-label="Stats">
        {TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={shown === tab}
            className={ui.utab}
            onClick={() => setShown(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
      <div className={styles.pad}>
        <Section tab="Batting" shown={shown}>
          <Board
            items={[
              ['Runs', String(bat.runs)],
              ['Highest', dash(bat.highest)],
              ['Average', dash(bat.average, 1)],
              ['Strike rate', dash(bat.strike_rate, 1)],
              ['4s / 6s', `${bat.fours} / ${bat.sixes}`],
              ['Innings', String(bat.innings)],
            ]}
          />
        </Section>
        <Section tab="Bowling" shown={shown}>
          <Board
            items={[
              ['Wickets', String(bowl.wickets)],
              ['Overs', overs(bowl.balls)],
              ['Runs', String(bowl.runs)],
              ['Economy', dash(bowl.economy, 1)],
              ['Best', bowl.best ? `${bowl.best.wickets}/${bowl.best.runs}` : '–'],
            ]}
          />
        </Section>
        <Section tab="Fielding" shown={shown}>
          <Board
            items={[
              ['Catches', String(field.catches)],
              ['Run outs', String(field.run_outs)],
              ['Stumpings', String(field.stumpings)],
            ]}
          />
        </Section>
        <p className={`${ui.caption} ${styles.note}`}>
          Batting, bowling and fielding count matches scored live.
        </p>
      </div>
      <MatchHistory items={stats.history} />
    </>
  )
}

export default function PlayerStats({ playerId: forId }: { playerId?: string }) {
  const { data: me } = useMe()
  const { playerId } = useParams()
  const id = forId ?? playerId ?? me?.id
  const mine = id === me?.id
  const stats = useQuery({
    queryKey: ['stats', id],
    queryFn: () => api.getPlayerStats(id!),
    enabled: !!id,
  })
  const s = stats.data
  const name = s?.display_name ?? (mine ? (me?.name ?? '') : '')

  return (
    <section className={styles.screen}>
      {/* Someone else's page has a title bar with back; your own (Me) is a tab, so it has none. */}
      {forId ? (
        <h1 className={`${ui.title} ${styles.meTitle}`}>{name || 'Player'}</h1>
      ) : (
        <TitleBar
          back="/"
          backLabel="Back to Home"
          title={<h1 className={styles.barTitle}>{name || 'Player'}</h1>}
        />
      )}
      <div className={styles.pad}>
        <Court className={styles.court}>
          {id && <Counter name={name || '?'} size="m" side="A" showName={false} me={mine} />}
        </Court>
        <div className={styles.record}>
          {s ? (
            <div>
              <p className={styles.played}>
                {s.played} {s.played === 1 ? 'match' : 'matches'}
              </p>
              <p className={ui.caption}>
                {s.won} won · {s.lost} lost
                {s.tied ? ` · ${s.tied} tied` : ''}
              </p>
            </div>
          ) : (
            // Holds the record's space while loading (no layout shift).
            <div aria-hidden="true">
              <div className={ui.skel} style={{ height: 20, width: 96 }} />
              <div className={ui.skel} style={{ height: 14, width: 120, marginTop: 6 }} />
            </div>
          )}
          {s && <Form stats={s} />}
        </div>
      </div>
      {stats.isPending && id && (
        // The same shape as the stats (tabs, board, note), so nothing jumps when it loads.
        <div className={styles.pad} role="status">
          <span className={ui.srOnly}>Loading…</span>
          <div className={ui.skel} style={{ height: 44, marginTop: 14 }} aria-hidden="true" />
          <div className={ui.skel} style={{ height: 150, marginTop: 14 }} aria-hidden="true" />
          <div className={ui.skel} style={{ height: 300, marginTop: 24 }} aria-hidden="true" />
        </div>
      )}
      {stats.isError && (
        <div className={styles.pad}>
          <div className={ui.errorCard}>
            <div className={ui.grow}>
              <p className={styles.errorTitle}>Couldn’t load these stats</p>
              <p className={ui.caption}>Check your signal, then try again.</p>
            </div>
            <button
              type="button"
              className={`${ui.btn} ${ui.sm} ${ui.secondary} ${ui.auto}`}
              onClick={() => stats.refetch()}
            >
              Try again
            </button>
          </div>
        </div>
      )}
      {stats.isSuccess && !s && <p className={`${ui.caption} ${styles.pad}`}>Player not found.</p>}
      {s && <Body stats={s} />}
    </section>
  )
}
