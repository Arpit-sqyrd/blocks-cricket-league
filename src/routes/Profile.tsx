import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { TrendChart } from '../components/TrendChart.tsx'
import { api, type ProfileMatch, type Skill } from '../lib/api.ts'
import { formatDate, formatDateTime, formatScore } from '../lib/format.ts'
import styles from './Profile.module.css'

// Profile (docs/PLAN.md → Screens, design-reference/Profile.dc.html): /me for yourself,
// /players/:playerId for anyone else. Per-match scores with fewer than 4 raters come back as
// null from get_profile and show as "—".

const SKILLS: { skill: Skill; label: string; short: string }[] = [
  { skill: 'bat', label: 'Batting', short: 'Bat' },
  { skill: 'bowl', label: 'Bowling', short: 'Bowl' },
  { skill: 'field', label: 'Fielding', short: 'Field' },
]

function Delta({ value }: { value: number | null }) {
  if (value === null) return null
  if (Math.abs(value) < 0.05) return <span className={styles.steady}>steady</span>
  const up = value > 0
  return (
    <span className={up ? styles.up : styles.down}>
      {up ? '▲' : '▼'} {Math.abs(value).toFixed(1)}
    </span>
  )
}

function HistoryRow({ match }: { match: ProfileMatch }) {
  const detail = [
    match.raters !== null ? `Rated by ${match.raters}` : 'Not rated',
    match.team ? `Team ${match.team}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className={styles.match}>
      <span className={styles.matchWhen}>
        <span className={styles.matchDate}>{formatDate(match.played_at)}</span>
        <span className={styles.muted}>{detail}</span>
      </span>
      <span
        className={styles.matchScores}
        aria-label={`Batting ${formatScore(match.bat)}, bowling ${formatScore(match.bowl)}, fielding ${formatScore(match.field)}`}
      >
        {formatScore(match.bat)} · {formatScore(match.bowl)} · {formatScore(match.field)}
      </span>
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
      <header className={styles.header}>
        <span className={styles.avatar} aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <span className={styles.who}>
          <h1 className={styles.title}>{name || 'Profile'}</h1>
          {r && (
            <span className={r.provisional ? styles.provisional : styles.muted}>
              {r.provisional ? 'Provisional · ' : ''}
              {r.rated_matches} {r.rated_matches === 1 ? 'match' : 'matches'}
            </span>
          )}
        </span>
        {r?.rank != null && (
          <span className={styles.rankBox}>
            <span className={styles.rank}>#{r.rank}</span>
            <span className={styles.muted}>overall {formatScore(r.overall)}</span>
          </span>
        )}
      </header>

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
          <p className={styles.muted}>Couldn't load this profile.</p>
          <button type="button" className={styles.retry} onClick={() => profile.refetch()}>
            Try again
          </button>
        </div>
      )}
      {profile.isSuccess && !p && <p className={styles.muted}>Player not found.</p>}

      {p && !p.revealed && (
        <p className={styles.note}>
          Ratings appear when the rankings reveal
          {revealAt ? ` on ${formatDateTime(revealAt)}` : ''}.
        </p>
      )}

      {p?.revealed && (
        <>
          <div className={styles.cards}>
            {SKILLS.map((s) => (
              <div key={s.skill} className={styles.card}>
                <span className={styles.muted}>{s.label}</span>
                <span className={styles.cardValue}>{formatScore(r?.[s.skill])}</span>
                <Delta value={r?.delta[s.skill] ?? null} />
              </div>
            ))}
          </div>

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
            <span className={styles.small}>Recent matches count more toward the rating.</span>
          </div>
        </>
      )}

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
