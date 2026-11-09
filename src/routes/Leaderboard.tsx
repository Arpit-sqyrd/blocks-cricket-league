import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { Avatar } from '../components/Avatar.tsx'
import { HowRatingsWork } from '../components/HowRatingsWork.tsx'
import { api, type LeaderboardRow, type LeaderboardTab } from '../lib/api.ts'
import { formatDateTime, formatScore, untilText } from '../lib/format.ts'
import { tierOf } from '../lib/tier.ts'
import styles from './Leaderboard.module.css'

// Rankings (docs/PLAN.md → Screens → Rankings): rows as mini player cards. Movement shows on the
// Overall tab only. Before the Season 0 reveal the list is empty and a countdown shows instead.

const TABS: { tab: LeaderboardTab; label: string }[] = [
  { tab: 'overall', label: 'Overall' },
  { tab: 'bat', label: 'Bat' },
  { tab: 'bowl', label: 'Bowl' },
  { tab: 'field', label: 'Field' },
]

/** "up 2 places", "down 1 place": read aloud, a bare "up 2" is unclear. */
const places = (value: number) =>
  `${value > 0 ? 'up' : 'down'} ${Math.abs(value)} ${Math.abs(value) === 1 ? 'place' : 'places'}`

function Movement({ value }: { value: number | null }) {
  if (!value) return <span className={styles.move} />
  const up = value > 0
  return (
    <span className={`${styles.move} ${up ? styles.up : styles.down}`} aria-label={places(value)}>
      {up ? '▲' : '▼'}
      {Math.abs(value)}
    </span>
  )
}

function Row({ row, you }: { row: LeaderboardRow; you: boolean }) {
  const matches = `${row.rated_matches} ${row.rated_matches === 1 ? 'match' : 'matches'}`
  // One sentence for screen readers instead of the row's separate fragments.
  const label = [
    `${row.rank}. ${row.display_name}${you ? ' (you)' : ''}`,
    formatScore(row.score),
    matches,
    row.movement ? places(row.movement) : null,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <li>
      <Link
        to={you ? '/me' : `/players/${row.player_id}`}
        className={`${styles.row} ${you ? styles.you : ''}`}
        aria-label={label}
      >
        <span className={`${styles.rank} ${row.rank <= 3 ? styles.top : ''}`}>{row.rank}</span>
        <Avatar id={row.player_id} name={row.display_name} size={36} />
        <span className={styles.who}>
          <span className={styles.nameLine}>
            <span className={styles.name}>{row.display_name}</span>
            {you && <span className={styles.youTag}>You</span>}
          </span>
          <span className={styles.matches}>{matches}</span>
        </span>
        <Movement value={row.movement} />
        <span className={`${styles.score} ${styles[tierOf(row.score) ?? 'silver']}`}>
          {formatScore(row.score)}
        </span>
      </Link>
    </li>
  )
}

export default function Leaderboard() {
  const { data: me } = useMe()
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t.tab === params.get('tab'))?.tab ?? 'overall'
  const board = useQuery({
    queryKey: ['leaderboard', tab],
    queryFn: () => api.getLeaderboard(tab),
    // Switching tabs keeps the last list on screen (faded) until the new one arrives, instead of
    // collapsing to a loading line and back.
    placeholderData: keepPreviousData,
  })

  const revealAt = me?.config.season0_reveal_at ?? null
  const beforeReveal = revealAt !== null && new Date(revealAt) > new Date()
  const rows = board.data?.rows ?? []

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        <h1 className={styles.title}>Rankings</h1>
        <HowRatingsWork />
      </header>
      {board.data?.stale && (
        <Link to="/rate" className={styles.stale}>
          Rate your last match to see the latest rankings ›
        </Link>
      )}

      {beforeReveal ? (
        <div className={styles.countdown}>
          <span className={styles.countdownLead}>
            Rankings come out {untilText(new Date(revealAt))}
          </span>
          <span className={styles.sub}>{formatDateTime(revealAt)}</span>
        </div>
      ) : (
        <>
          <div className={styles.tabs} role="group" aria-label="Skill">
            {TABS.map((t) => (
              <button
                key={t.tab}
                type="button"
                aria-pressed={t.tab === tab}
                className={t.tab === tab ? styles.tabOn : styles.tab}
                onClick={() =>
                  setParams(t.tab === 'overall' ? {} : { tab: t.tab }, { replace: true })
                }
              >
                {t.label}
              </button>
            ))}
          </div>

          {board.isPending && (
            <p className={styles.sub} role="status">
              Loading rankings…
            </p>
          )}
          {board.isError && (
            <div className={styles.status}>
              <p className={styles.sub}>Couldn’t load the rankings.</p>
              <button type="button" className={styles.retry} onClick={() => board.refetch()}>
                Try again
              </button>
            </div>
          )}
          {board.isSuccess && rows.length === 0 && (
            <p className={styles.sub}>No one is ranked yet. Play and rate a match to start.</p>
          )}
          <ol
            className={board.isPlaceholderData ? `${styles.list} ${styles.switching}` : styles.list}
            aria-busy={board.isPlaceholderData}
            aria-label={`${TABS.find((t) => t.tab === tab)!.label} rankings`}
          >
            {rows.map((row) => (
              <Row key={row.player_id} row={row} you={row.player_id === me?.id} />
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
