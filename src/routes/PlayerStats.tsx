import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { playersQuery, useMe } from '../auth/session.ts'
import { Counter } from '../components/Ground.tsx'
import { Icon } from '../components/Icon.tsx'
import { MatchHistory } from '../components/MatchHistory.tsx'
import { TitleBar } from '../components/TitleBar.tsx'
import { api, type Kind, type PlayerStats as Stats } from '../lib/api.ts'
import { photoOf } from '../lib/players.ts'
import ui from '../styles/ui.module.css'
import styles from './PlayerStats.module.css'

// Player stats (docs/PLAN.md → Screens → Player stats; Phase 6g, ratings off), Task 48 layout
// (design-reference/task-48/you-flow.html → profileBody): a player card on the grass (photo or
// initial, the name on a dark board, Player or Spectator and how often they've captained), one row
// of key numbers, Form as letters, Batting / Bowling / Fielding tabs that lead with the main number
// and the best, then Matches. /players/:playerId for anyone, and Me for yourself, where the card
// opens Your profile. Public match facts only; no ratings.

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`
const dash = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined ? '–' : Number(value).toFixed(digits)

type Tab = 'Batting' | 'Bowling' | 'Fielding'
const TABS: Tab[] = ['Batting', 'Bowling', 'Fielding']
const FORM = { won: 'W', lost: 'L', tie: 'T' } as const
const FORM_CLASS = { won: ui.resW, lost: ui.resL, tie: ui.resT } as const
const FORM_WORDS = { won: 'won', lost: 'lost', tie: 'tied' } as const

/** How many matches have no result because nobody scored them. */
const unscored = (s: Stats) => Math.max(0, s.played - s.won - s.lost - s.tied)

/**
 * The record in words when "played" and "won" alone don't add up (a tie, or a match nobody
 * scored): "6 played · 3 won · 2 lost · 1 not scored" (smoke test 2026-11-20).
 */
function recordLine(s: Stats): string | null {
  const open = unscored(s)
  if (!open && !s.tied) return null
  return [
    `${s.played} played`,
    `${s.won} won`,
    `${s.lost} lost`,
    s.tied ? `${s.tied} tied` : '',
    open ? `${open} not scored` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Win rate over the matches with a result; "–" before the first one. */
function winRate(s: Stats) {
  const decided = s.won + s.lost + s.tied
  return decided ? `${Math.round((s.won / decided) * 100)}%` : '–'
}

/** The card on the grass: the player's circle, the name on a board, their tags. */
function PlayerCard({
  name,
  photo,
  kind,
  captained,
  onEdit,
}: {
  name: string
  photo: string | null
  kind: Kind
  captained: number
  onEdit?: () => void
}) {
  return (
    <div className={styles.card}>
      <Counter name={name || '?'} size="l" side="A" showName={false} photo={photo} me={!!onEdit} />
      <div className={styles.plate}>
        <h1 className={styles.name}>{name || 'Player'}</h1>
        <span className={styles.tags}>
          <span className={styles.tag}>{kind === 'spectator' ? 'Spectator' : 'Player'}</span>
          {captained > 0 && <span className={styles.tag}>Captain ×{captained}</span>}
        </span>
      </div>
      {/* Your own card opens Your profile; the button covers the card, the pencil marks it. */}
      {onEdit && (
        <button
          type="button"
          className={styles.edit}
          aria-label="Edit your profile"
          onClick={onEdit}
        >
          <span className={styles.pencil}>
            <Icon name="pencil" size={16} />
          </span>
        </button>
      )}
    </div>
  )
}

function Keys({ stats: s }: { stats: Stats }) {
  const items: [string, string][] = [
    ['Played', String(s.played)],
    ['Won', String(s.won)],
    ['Win rate', winRate(s)],
    ['Runs', String(s.batting.runs)],
  ]
  return (
    <dl className={styles.keys}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The last five results with a score, as W / L / T letters (screen readers hear the order). */
function Form({ stats }: { stats: Stats }) {
  const results = stats.history
    .map((h) => h.score?.result ?? null)
    .filter((r): r is 'won' | 'lost' | 'tie' => !!r)
    .slice(0, 5)
  if (results.length === 0) return null
  return (
    <div className={styles.formRow}>
      <p className={ui.label}>Form</p>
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
    </div>
  )
}

/** One tab: the main number and the best on top, the rest in one row. */
function StatCard({
  lead,
  best,
  cells,
}: {
  lead: [string, string]
  best?: string | null
  cells: [string, string][]
}) {
  return (
    <div className={styles.stat}>
      <dl className={styles.lead}>
        <div className={styles.main}>
          <dt>{lead[0]}</dt>
          <dd>{lead[1]}</dd>
        </div>
        {best && (
          <div className={styles.best}>
            <dt>Best</dt>
            <dd>{best}</dd>
          </div>
        )}
      </dl>
      <dl className={styles.cells} style={{ gridTemplateColumns: `repeat(${cells.length}, 1fr)` }}>
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Section({ tab, shown, children }: { tab: Tab; shown: Tab; children: ReactNode }) {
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

function Body({ stats }: { stats: Stats }) {
  const { batting: bat, bowling: bowl, fielding: field } = stats
  const [shown, setShown] = useState<Tab>('Batting')
  const record = recordLine(stats)
  return (
    <>
      <div className={styles.pad}>
        <Keys stats={stats} />
        {record && <p className={`${ui.caption} ${styles.record}`}>{record}</p>}
        <Form stats={stats} />
      </div>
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
          <StatCard
            lead={['Runs', String(bat.runs)]}
            best={bat.highest === null ? null : String(bat.highest)}
            cells={[
              ['Inns', String(bat.innings)],
              ['Avg', dash(bat.average, 1)],
              ['SR', dash(bat.strike_rate, 1)],
              ['4s / 6s', `${bat.fours} / ${bat.sixes}`],
            ]}
          />
        </Section>
        <Section tab="Bowling" shown={shown}>
          <StatCard
            lead={['Wickets', String(bowl.wickets)]}
            best={bowl.best ? `${bowl.best.wickets}/${bowl.best.runs}` : null}
            cells={[
              ['Overs', overs(bowl.balls)],
              ['Runs', String(bowl.runs)],
              ['Econ', dash(bowl.economy, 1)],
            ]}
          />
        </Section>
        <Section tab="Fielding" shown={shown}>
          <StatCard
            lead={['Catches', String(field.catches)]}
            cells={[
              ['Run outs', String(field.run_outs)],
              ['Stumped', String(field.stumpings)],
            ]}
          />
        </Section>
      </div>
      <MatchHistory items={stats.history} />
    </>
  )
}

export default function PlayerStats({
  playerId: forId,
  onEdit,
}: {
  playerId?: string
  /** Me: the card opens Your profile. */
  onEdit?: () => void
}) {
  const { data: me } = useMe()
  const players = useQuery(playersQuery)
  const { playerId } = useParams()
  const id = forId ?? playerId ?? me?.id
  const mine = id === me?.id
  const stats = useQuery({
    queryKey: ['stats', id],
    queryFn: () => api.getPlayerStats(id!),
    enabled: !!id,
  })
  const s = stats.data
  const listed = players.data?.find((p) => p.id === id)
  const name = mine ? (me?.name ?? '') : (s?.display_name ?? listed?.display_name ?? '')
  const kind: Kind = (mine ? me?.kind : listed?.kind) ?? 'player'
  // History names the captain of the player's team in each match: theirs when it's their name.
  const captained = s ? s.history.filter((h) => h.captain === s.display_name).length : 0

  return (
    <section className={styles.screen}>
      {/* Someone else's page has a back bar; your own (Me) is a tab, so it has none. */}
      {!forId && <TitleBar back="/" backLabel="Back to Home" />}
      <div className={`${styles.pad} ${forId ? styles.top : ''}`}>
        <PlayerCard
          name={name}
          photo={photoOf(players.data, id)}
          kind={kind}
          captained={captained}
          onEdit={mine ? onEdit : undefined}
        />
      </div>
      {stats.isPending && id && (
        // The same shape as the stats (keys, tabs, card, matches), so nothing jumps when it loads.
        <div className={styles.pad} role="status">
          <span className={ui.srOnly}>Loading…</span>
          <div className={ui.skel} style={{ height: 66, marginTop: 14 }} aria-hidden="true" />
          <div className={ui.skel} style={{ height: 44, marginTop: 14 }} aria-hidden="true" />
          <div className={ui.skel} style={{ height: 150, marginTop: 14 }} aria-hidden="true" />
          <div className={ui.skel} style={{ height: 300, marginTop: 24 }} aria-hidden="true" />
        </div>
      )}
      {stats.isError && (
        <div className={`${styles.pad} ${styles.gap}`}>
          <div className={ui.errorCard}>
            <p className={`${ui.grow} ${styles.errorTitle}`}>Couldn’t load stats</p>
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
      {stats.isSuccess && !s && (
        <p className={`${ui.caption} ${styles.pad} ${styles.gap}`}>Player not found.</p>
      )}
      {s && s.played === 0 && (
        <div className={`${styles.pad} ${styles.gap}`}>
          <div className={ui.card}>
            <div className={ui.row}>
              <span className={ui.grow}>
                <span className={styles.emptyTitle}>No matches yet</span>
                {mine && <span className={ui.caption}>Stats start when you play.</span>}
              </span>
            </div>
          </div>
        </div>
      )}
      {s && s.played > 0 && <Body stats={s} />}
    </section>
  )
}
