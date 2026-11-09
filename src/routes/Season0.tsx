import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { Avatar } from '../components/Avatar.tsx'
import { api, RpcError, type Season0Row, type Skill, type Tier } from '../lib/api.ts'
import { formatDateTime } from '../lib/format.ts'
import styles from './Season0.module.css'

// Season 0 (docs/PLAN.md → Screens → Season 0): one teammate per card with all three skills on
// it, a progress bar, Next. Every tap saves on its own and shows at once (optimistic); a failed
// save marks that skill "Not saved · retry" and holds Next until it goes through. The order is
// the batting queue's (deterministic-random per rater); ?n= is the card, so reload stays put.

const SKILLS: { skill: Skill; title: string; noun: string }[] = [
  { skill: 'bat', title: 'Batting', noun: 'batting' },
  { skill: 'bowl', title: 'Bowling', noun: 'bowling' },
  { skill: 'field', title: 'Fielding', noun: 'fielding' },
]

const OPTIONS: { tier: Tier; label: string; word: string }[] = [
  { tier: 1, label: '1–3', word: 'Learning' },
  { tier: 2, label: '4–6', word: 'Solid' },
  { tier: 3, label: '7–8', word: 'Strong' },
  { tier: 4, label: '9–10', word: 'Star' },
  { tier: null, label: 'Not sure', word: 'Not sure' },
]

const season0QueueKey = (skill: Skill) => ['season0', skill] as const

type SaveState = 'saving' | 'failed'

export default function Season0() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const queues = useQueries({
    queries: SKILLS.map((s) => ({
      queryKey: season0QueueKey(s.skill),
      queryFn: () => api.getSeason0Queue(s.skill),
    })),
  })
  const [saves, setSaves] = useState<Record<string, SaveState>>({})
  const attempts = useRef<Record<string, number>>({})
  const [closedByServer, setClosedByServer] = useState(false)

  const revealAt = me?.config.season0_reveal_at ?? null
  const closed = closedByServer || (revealAt !== null && new Date(revealAt) <= new Date())

  const loaded = queues.every((q) => q.isSuccess)
  const failedToLoad = queues.some((q) => q.isError)
  const bySkill = Object.fromEntries(
    SKILLS.map((s, i) => [s.skill, new Map((queues[i].data ?? []).map((r) => [r.player_id, r]))]),
  ) as Record<Skill, Map<string, Season0Row>>
  const order = queues[0].data ?? []
  const complete = (playerId: string) =>
    SKILLS.every((s) => bySkill[s.skill].get(playerId)?.answered)
  const done = order.filter((r) => complete(r.player_id)).length

  // The card: ?n= (1-based), else the first teammate not fully answered.
  const firstOpen = order.findIndex((r) => !complete(r.player_id))
  const asked = Number(params.get('n'))
  const index =
    asked >= 1 && asked <= order.length ? asked - 1 : firstOpen === -1 ? order.length : firstOpen
  const current = order[index]

  const saveKey = (skill: Skill, playerId: string) => `${skill}:${playerId}`

  async function choose(skill: Skill, playerId: string, tier: Tier) {
    const key = saveKey(skill, playerId)
    // Pin the card, or finishing it would move "the first unfinished teammate" under your thumb.
    if (!params.get('n')) setParams({ n: String(index + 1) }, { replace: true })
    queryClient.setQueryData<Season0Row[]>(season0QueueKey(skill), (rows) =>
      rows?.map((r) => (r.player_id === playerId ? { ...r, tier, answered: true } : r)),
    )
    // Only the latest tap on a skill settles its state; an older save finishing late is ignored.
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
      await api.submitSeason0(playerId, skill, tier)
      settle(null)
    } catch (error) {
      if (error instanceof RpcError && error.code === 'RATING_WINDOW_CLOSED')
        setClosedByServer(true)
      settle('failed')
    }
  }

  const go = (i: number) => {
    setParams({ n: String(i + 1) })
    window.scrollTo(0, 0)
  }

  const ready =
    !!current &&
    complete(current.player_id) &&
    SKILLS.every((s) => !saves[saveKey(s.skill, current.player_id)])
  const percent = order.length ? Math.round((done / order.length) * 100) : 0

  let body
  if (closed) {
    body = (
      <div className={styles.status}>
        <p className={styles.sub}>Season 0 is closed and the rankings are out.</p>
        <Link to="/rankings" className={styles.retry}>
          See the rankings ›
        </Link>
      </div>
    )
  } else if (failedToLoad) {
    body = (
      <div className={styles.status}>
        <p className={styles.sub}>Couldn’t load the players.</p>
        <button
          type="button"
          className={styles.retry}
          onClick={() => queues.forEach((q) => q.refetch())}
        >
          Try again
        </button>
      </div>
    )
  } else if (!loaded) {
    body = (
      <p className={styles.sub} role="status">
        Loading players…
      </p>
    )
  } else if (order.length === 0) {
    body = <p className={styles.sub}>Waiting for teammates to join.</p>
  } else if (!current) {
    body = (
      <div className={styles.allDone}>
        <p className={styles.pop} aria-hidden="true">
          All rated
        </p>
        <p className={styles.sub}>
          Thanks. You can change any answer until the rankings come out
          {revealAt ? ` on ${formatDateTime(revealAt)}` : ''}.
        </p>
        <button type="button" className={styles.next} onClick={() => navigate('/')}>
          Back to Home
        </button>
        <button type="button" className={styles.back} onClick={() => go(order.length - 1)}>
          ‹ Review the last teammate
        </button>
      </div>
    )
  } else {
    body = (
      <>
        <div key={current.player_id} className={styles.card}>
          <div className={styles.cardHead}>
            <Avatar id={current.player_id} name={current.display_name} size={52} />
            <h2 className={styles.name}>{current.display_name}</h2>
          </div>
          {SKILLS.map((s) => {
            const row = bySkill[s.skill].get(current.player_id)
            const state = saves[saveKey(s.skill, current.player_id)]
            return (
              <div key={s.skill} className={styles.skill}>
                <div className={styles.skillHead}>
                  <span className={styles.skillTitle}>{s.title}</span>
                  {state === 'failed' && (
                    <button
                      type="button"
                      className={styles.failed}
                      onClick={() => void choose(s.skill, current.player_id, row?.tier ?? null)}
                    >
                      Not saved · retry
                    </button>
                  )}
                </div>
                <div className={styles.options}>
                  {OPTIONS.map((o) => {
                    const on = !!row?.answered && row.tier === o.tier
                    return (
                      <button
                        key={o.label}
                        type="button"
                        aria-label={`${current.display_name} ${s.noun} ${o.tier === null ? o.label : `${o.label} ${o.word}`}`}
                        aria-pressed={on}
                        className={[
                          styles.option,
                          o.tier === null ? styles.skip : '',
                          on ? (o.tier === null ? styles.skipOn : styles.on) : '',
                        ].join(' ')}
                        onClick={() => void choose(s.skill, current.player_id, o.tier)}
                      >
                        {o.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.back}
            disabled={index === 0}
            onClick={() => go(index - 1)}
          >
            ‹ Back
          </button>
          <button
            type="button"
            className={styles.next}
            disabled={!ready}
            onClick={() => go(index + 1)}
          >
            {index === order.length - 1 ? 'Finish' : 'Next ›'}
          </button>
        </div>
      </>
    )
  }

  return (
    <section className={styles.screen}>
      <div className={styles.top}>
        <Link to="/" className={styles.home}>
          ‹ Home
        </Link>
        <span className={styles.stepLabel} aria-live="polite">
          {done} of {order.length} rated
        </span>
      </div>
      <div
        className={styles.bar}
        role="progressbar"
        aria-label="Teammates rated"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>

      <header className={styles.header}>
        <h1 className={styles.title}>Season 0</h1>
        <p className={styles.sub}>
          Rate how each teammate plays now, based on the last 2 years.
          {revealAt && !closed && ` Rankings come out ${formatDateTime(revealAt)}.`}
        </p>
      </header>
      {!closed && (
        <ul className={styles.legend} aria-label="What the numbers mean">
          <li>1–3 learning</li>
          <li>4–6 solid</li>
          <li>7–8 strong</li>
          <li>9–10 star</li>
        </ul>
      )}
      {body}
    </section>
  )
}
