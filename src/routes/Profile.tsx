import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { HowRatingsWork } from '../components/HowRatingsWork.tsx'
import { PlayerCard } from '../components/PlayerCard.tsx'
import { TrendChart } from '../components/TrendChart.tsx'
import { api, type ProfileMatch, type Skill } from '../lib/api.ts'
import { formatDate, formatDateTime } from '../lib/format.ts'
import styles from './Profile.module.css'

// Profile (docs/PLAN.md → Screens → Profile): the player card, form and match history. /me for yourself,
// /players/:playerId for anyone else. Per-match scores with fewer than 4 raters come back as
// null from get_profile and show as "—".

const SKILLS: { skill: Skill; label: string; short: string }[] = [
  { skill: 'bat', label: 'Batting', short: 'Bat' },
  { skill: 'bowl', label: 'Bowling', short: 'Bowl' },
  { skill: 'field', label: 'Fielding', short: 'Field' },
]

// Match history is about the match: the result and the score, from this player's team's side
// (Jerry, 2026-11-12). Per-match ratings live only in the Form chart.
const RESULT = { won: 'Won', lost: 'Lost', tie: 'Tied' } as const
const total = (runs: number | null, wickets: number | null) =>
  runs === null ? '–' : `${runs}/${wickets ?? 0}`

function HistoryRow({ match }: { match: ProfileMatch }) {
  const team = match.captain ? `Team ${match.captain}` : match.team ? `Team ${match.team}` : null
  const s = match.score
  return (
    <li className={styles.match}>
      <span className={styles.matchWhen}>
        <span className={styles.matchDate}>{formatDate(match.played_at)}</span>
        {team && <span className={styles.muted}>{team}</span>}
      </span>
      {s ? (
        <span className={styles.matchResult}>
          {s.result && <span className={styles[s.result]}>{RESULT[s.result]}</span>}
          <span className={styles.matchScores}>
            {total(s.runs, s.wickets)} v {total(s.opp_runs, s.opp_wickets)}
          </span>
        </span>
      ) : (
        <span className={styles.muted}>No score kept</span>
      )}
    </li>
  )
}

export default function Profile() {
  const { data: me } = useMe()
  const { playerId } = useParams()
  const id = playerId ?? me?.id
  const [skill, setSkill] = useState<Skill>('bat')
  const profile = useQuery({
    queryKey: ['profile', id],
    queryFn: () => api.getProfile(id!),
    enabled: !!id,
  })

  const p = profile.data
  const r = p?.ratings ?? null
  const name = p?.display_name ?? (playerId ? '' : (me?.name ?? ''))
  const revealAt = me?.config.season0_reveal_at ?? null

  return (
    <section className={styles.screen}>
      {(r || (p && !p.revealed)) && id && (
        <PlayerCard
          id={id}
          name={name}
          heading
          ratings={r}
          delta={r?.delta}
          caption={
            r ? `${r.rated_matches} ${r.rated_matches === 1 ? 'match' : 'matches'}` : undefined
          }
        />
      )}
      {!((r || (p && !p.revealed)) && id) && <h1 className={styles.title}>{name || 'Profile'}</h1>}

      {p?.stale && (
        <Link to="/rate" className={styles.stale}>
          Rate your last match to see the latest rankings ›
        </Link>
      )}
      {profile.isPending && id && (
        <p className={styles.muted} role="status">
          Loading…
        </p>
      )}
      {profile.isError && (
        <div className={styles.status}>
          <p className={styles.muted}>Couldn’t load this profile.</p>
          <button type="button" className={styles.retry} onClick={() => profile.refetch()}>
            Try again
          </button>
        </div>
      )}
      {profile.isSuccess && !p && <p className={styles.muted}>Player not found.</p>}

      {p && !p.revealed && (
        <p className={styles.note}>
          Ratings show once the rankings come out
          {revealAt ? ` on ${formatDateTime(revealAt)}` : ''}.
        </p>
      )}

      {p?.revealed && (
        <>
          <div className={styles.trend}>
            <div className={styles.trendHead}>
              <span className={styles.muted}>
                Form, last {p.trend.length} {p.trend.length === 1 ? 'match' : 'matches'}
              </span>
              <div className={styles.toggle} role="group" aria-label="Skill">
                {SKILLS.map((s) => (
                  <button
                    key={s.skill}
                    type="button"
                    aria-pressed={skill === s.skill}
                    className={skill === s.skill ? styles.toggleOn : styles.toggleBtn}
                    onClick={() => setSkill(s.skill)}
                  >
                    {s.short}
                  </button>
                ))}
              </div>
            </div>
            <TrendChart
              values={p.trend.map((m) => m[skill])}
              label={SKILLS.find((s) => s.skill === skill)!.label}
            />
          </div>
        </>
      )}

      {p?.revealed && <HowRatingsWork />}

      {p && (
        <div className={styles.history}>
          <h2 className={styles.h2}>Match history</h2>
          {p.history.length === 0 ? (
            <p className={styles.muted}>No matches yet.</p>
          ) : (
            <ul className={styles.matches}>
              {p.history.map((m) => (
                <HistoryRow key={m.match_id} match={m} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
