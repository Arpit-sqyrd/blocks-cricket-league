import { Link } from 'react-router'
import type { MatchScoreLine } from '../lib/api.ts'
import { formatDate } from '../lib/format.ts'
import ui from '../styles/ui.module.css'
import { Icon } from './Icon.tsx'
import styles from './MatchHistory.module.css'

// Match history is about the match: the result and the score, from this player's team's side
// (Jerry, 2026-11-12). Shared by Profile (ratings on) and Player stats (ratings off, Phase 6g).
// A match nobody scored has no result (Jerry, 2026-11-16): a dash, read as "Not scored"
// (Task 48 copy pass: the blank result marker already says it).
// ground-v3.html: one row per match, a W / L / T letter (never colour alone), the team and date,
// and the score in scoreboard numbers with a lowercase "v".

export type HistoryItem = {
  match_id: string
  played_at: string
  team: 'A' | 'B' | null
  captain: string | null
  score: MatchScoreLine | null
}

const RESULT = { won: 'Won', lost: 'Lost', tie: 'Tied' } as const
const LETTER = { won: 'W', lost: 'L', tie: 'T' } as const
const CLASS = { won: ui.resW, lost: ui.resL, tie: ui.resT } as const
const total = (runs: number | null, wickets: number | null) =>
  runs === null ? '–' : `${runs}/${wickets ?? 0}`

function HistoryRow({ match }: { match: HistoryItem }) {
  const team = match.captain ? `Team ${match.captain}` : match.team ? `Team ${match.team}` : 'Match'
  const s = match.score
  const scored = !!s && (s.runs !== null || s.opp_runs !== null)
  return (
    <li>
      <Link to={`/matches/${match.match_id}`} className={ui.row}>
        {s?.result ? (
          <span className={CLASS[s.result]}>
            <span aria-hidden="true">{LETTER[s.result]}</span>
            <span className={ui.srOnly}>{RESULT[s.result]}</span>
          </span>
        ) : (
          <span className={styles.noResult} aria-hidden="true" />
        )}
        <span className={ui.grow}>
          <span className={styles.team}>{team}</span>
          <span className={`${ui.caption} ${styles.block}`}>{formatDate(match.played_at)}</span>
        </span>
        {scored ? (
          <span className={ui.scoreM}>
            {/* Bebas has no lowercase, so the "v" is Inter; read aloud as one phrase. */}
            <span aria-hidden="true">
              {total(s.runs, s.wickets)} <span className={ui.vs}>v</span>{' '}
              {total(s.opp_runs, s.opp_wickets)}
            </span>
            <span className={ui.srOnly}>
              {`${total(s.runs, s.wickets)} v ${total(s.opp_runs, s.opp_wickets)}`}
            </span>
          </span>
        ) : (
          <span className={ui.caption}>
            <span aria-hidden="true">–</span>
            <span className={ui.srOnly}>Not scored</span>
          </span>
        )}
        <Icon name="chevron" size={16} className={ui.chev} />
      </Link>
    </li>
  )
}

export function MatchHistory({ items }: { items: HistoryItem[] }) {
  return (
    <section className={styles.history} aria-labelledby="history-title">
      <h2 id="history-title" className={ui.label}>
        Matches
      </h2>
      {items.length === 0 ? (
        <p className={ui.caption}>No matches yet.</p>
      ) : (
        <ul className={`${ui.card} ${styles.list}`}>
          {items.map((m) => (
            <HistoryRow key={m.match_id} match={m} />
          ))}
        </ul>
      )}
    </section>
  )
}
