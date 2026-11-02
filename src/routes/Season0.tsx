import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { api, RpcError, type Season0Row, type Skill, type Tier } from '../lib/api.ts'
import { formatDateTime } from '../lib/format.ts'
import styles from './Season0.module.css'

// Season 0 (docs/PLAN.md → Screens, design-reference/Season0.dc.html): three steps, batting →
// bowling → fielding. Every tap saves on its own and shows at once (optimistic); a failed save
// marks the row "Not saved · retry" and holds the Next button until it goes through.

const STEPS: { skill: Skill; title: string; noun: string; verb: string }[] = [
  { skill: 'bat', title: 'Batting', noun: 'batting', verb: 'bat' },
  { skill: 'bowl', title: 'Bowling', noun: 'bowling', verb: 'bowl' },
  { skill: 'field', title: 'Fielding', noun: 'fielding', verb: 'field' },
]

const OPTIONS: { tier: Tier; label: string; word: string }[] = [
  { tier: 1, label: '1–3', word: 'Learning' },
  { tier: 2, label: '4–6', word: 'Solid' },
  { tier: 3, label: '7–8', word: 'Strong' },
  { tier: 4, label: '9–10', word: 'Star' },
  { tier: null, label: 'Not sure', word: 'Not sure' },
]
const wordFor = (tier: Tier) => OPTIONS.find((o) => o.tier === tier)!.word

const season0QueueKey = (skill: Skill) => ['season0', skill] as const

type SaveState = 'saving' | 'failed'

export default function Season0() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const index = Math.max(
    0,
    STEPS.findIndex((s) => s.skill === params.get('step')),
  )
  const step = STEPS[index]
  const queue = useQuery({
    queryKey: season0QueueKey(step.skill),
    queryFn: () => api.getSeason0Queue(step.skill),
  })
  const [saves, setSaves] = useState<Record<string, SaveState>>({})
  const attempts = useRef<Record<string, number>>({})
  const [closedByServer, setClosedByServer] = useState(false)

  const revealAt = me?.config.season0_reveal_at ?? null
  const closed = closedByServer || (revealAt !== null && new Date(revealAt) <= new Date())

  const saveKey = (playerId: string) => `${step.skill}:${playerId}`

  async function choose(row: Season0Row, tier: Tier) {
    const key = saveKey(row.player_id)
    queryClient.setQueryData<Season0Row[]>(season0QueueKey(step.skill), (rows) =>
      rows?.map((r) => (r.player_id === row.player_id ? { ...r, tier, answered: true } : r)),
    )
    // Only the latest tap on a row settles its state; an older save finishing late is ignored.
    const attempt = (attempts.current[key] ?? 0) + 1
    attempts.current[key] = attempt
    const settle = (state: SaveState | null) => {
      if (attempts.current[key] !== attempt) return
      setSaves((s) => {
        const rest = { ...s }
        if (state) rest[key] = state
        else delete rest[key]
        return rest
      })
    }
    settle('saving')
    try {
      await api.submitSeason0(row.player_id, step.skill, tier)
      settle(null)
    } catch (error) {
      if (error instanceof RpcError && error.code === 'RATING_WINDOW_CLOSED')
        setClosedByServer(true)
      settle('failed')
    }
  }

  function next() {
    if (index === STEPS.length - 1) {
      navigate('/')
      return
    }
    setParams({ step: STEPS[index + 1].skill })
    window.scrollTo(0, 0)
  }

  const rows = queue.data ?? []
  const answered = rows.filter((r) => r.answered).length
  const blocked = rows.some((r) => saves[saveKey(r.player_id)])
  const ready = queue.isSuccess && rows.length > 0 && answered === rows.length && !blocked
  const last = index === STEPS.length - 1

  return (
    <section className={styles.screen}>
      <div className={styles.top}>
        <Link to="/" className={styles.back}>
          ‹ Season 0
        </Link>
        <span className={styles.stepLabel}>
          Step {index + 1} of {STEPS.length} · {step.title}
        </span>
      </div>
      <div className={styles.bars} aria-hidden="true">
        {STEPS.map((s, i) => (
          <span key={s.skill} className={i <= index ? styles.barOn : styles.bar} />
        ))}
      </div>

      <header className={styles.header}>
        <h1 className={styles.title}>Rate everyone’s {step.noun}</h1>
        <p className={styles.sub}>
          How they {step.verb} now, based on the last two years.
          {revealAt && !closed && ` Rankings reveal ${formatDateTime(revealAt)}.`}
        </p>
      </header>

      {closed ? (
        <div className={styles.status}>
          <p className={styles.sub}>Season 0 is closed and the rankings are out.</p>
          <Link to="/rankings" className={styles.retry}>
            See the rankings
          </Link>
        </div>
      ) : (
        <>
          <ul className={styles.legend} aria-label="What the tiers mean">
            <li>1–3 learning</li>
            <li>4–6 solid</li>
            <li>7–8 strong</li>
            <li>9–10 star</li>
          </ul>

          {queue.isPending && (
            <p className={styles.sub} role="status">
              Loading players…
            </p>
          )}
          {queue.isError && (
            <div className={styles.status}>
              <p className={styles.sub}>Couldn't load the players.</p>
              <button type="button" className={styles.retry} onClick={() => queue.refetch()}>
                Try again
              </button>
            </div>
          )}
          {queue.isSuccess && rows.length === 0 && (
            <p className={styles.sub}>Waiting for teammates to join.</p>
          )}

          <ul className={styles.rows}>
            {rows.map((row) => {
              const state = saves[saveKey(row.player_id)]
              return (
                <li key={row.player_id} className={styles.row}>
                  <div className={styles.rowHead}>
                    <span className={styles.name}>{row.display_name}</span>
                    {state === 'failed' ? (
                      <button
                        type="button"
                        className={styles.failed}
                        onClick={() => void choose(row, row.tier)}
                      >
                        Not saved · retry
                      </button>
                    ) : (
                      <span className={styles.picked}>{row.answered ? wordFor(row.tier) : ''}</span>
                    )}
                  </div>
                  <div className={styles.options}>
                    {OPTIONS.map((o) => {
                      const on = row.answered && row.tier === o.tier
                      return (
                        <button
                          key={o.label}
                          type="button"
                          aria-label={`${row.display_name} ${step.noun} ${o.tier === null ? o.label : `${o.label} ${o.word}`}`}
                          aria-pressed={on}
                          className={[
                            styles.option,
                            o.tier === null ? styles.skip : '',
                            on ? (o.tier === null ? styles.skipOn : styles.on) : '',
                          ].join(' ')}
                          onClick={() => void choose(row, o.tier)}
                        >
                          {o.label}
                        </button>
                      )
                    })}
                  </div>
                </li>
              )
            })}
          </ul>

          <div className={styles.footer}>
            <span className={styles.progress} aria-live="polite">
              {answered} of {rows.length} rated
            </span>
            <button type="button" className={styles.next} disabled={!ready} onClick={next}>
              {last ? 'Done' : `Next: ${STEPS[index + 1].noun} ›`}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
