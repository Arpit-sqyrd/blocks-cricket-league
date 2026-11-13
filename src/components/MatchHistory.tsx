import { Link } from 'react-router'
import type { MatchScoreLine } from '../lib/api.ts'
import { formatDate } from '../lib/format.ts'
import styles from './MatchHistory.module.css'

// Match history is about the match: the result and the score, from this player's team's side
// (Jerry, 2026-11-12). Shared by Profile (ratings on) and Player stats (ratings off, Phase 6g).
// An unscored match with an answer to "Who won?" shows the result and "No score kept".

export type HistoryItem = {
  match_id: string
  played_at: string
  team: 'A' | 'B' | null
  captain: string | null
  score: MatchScoreLine | null
}

const RESULT = { won: 'Won', lost: 'Lost', tie: 'Tied' } as const
const total = (runs: number | null, wickets: number | null) =>
  runs === null ? '–' : `${runs}/${wickets ?? 0}`

function HistoryRow({ match }: { match: HistoryItem }) {
  const team = match.captain ? `Team ${match.captain}` : match.team ? `Team ${match.team}` : null
  const s = match.score
  const scored = !!s && (s.runs !== null || s.opp_runs !== null)
  return (
    <li>
      <Link to={`/matches/${match.match_id}`} className={styles.match}>
        <span className={styles.matchWhen}>
          <span className={styles.matchDate}>{formatDate(match.played_at)}</span>
          {team && <span className={styles.muted}>{team}</span>}
        </span>
        <span className={styles.matchResult}>
          {s?.result && <span className={styles[s.result]}>{RESULT[s.result]}</span>}
          {scored ? (
            <span className={styles.matchScores}>
              {total(s.runs, s.wickets)} v {total(s.opp_runs, s.opp_wickets)}
            </span>
          ) : (
            <span className={styles.muted}>No score kept</span>
          )}
        </span>
      </Link>
    </li>
  )
}

export function MatchHistory({ items }: { items: HistoryItem[] }) {
  return (
    <div className={styles.history}>
      <h2 className={styles.h2}>Match history</h2>
      {items.length === 0 ? (
        <p className={styles.muted}>No matches yet.</p>
      ) : (
        <ul className={styles.matches}>
          {items.map((m) => (
            <HistoryRow key={m.match_id} match={m} />
          ))}
        </ul>
      )}
    </div>
  )
}
