import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../lib/api.ts'
import { formatDateTime } from '../lib/format.ts'
import { introSteps, markIntroSeen, PLAY_FIRST_STEPS } from '../lib/intro.ts'
import styles from './Intro.module.css'

// "How it works" (Task 40, UX-11/12): a full-screen, one-time walk through the app after a
// player's first sign-in on this device. Skip, Escape or the last button mark it seen. The last
// button sends someone with teammates still to rate in Season 0 straight there.

export function Intro({
  season0RevealAt,
  ratingsOn = true,
  onDone,
}: {
  season0RevealAt: string | null
  /** Phase 6g: with ratings off the steps are play first (join, pick teams, score). */
  ratingsOn?: boolean
  onDone: () => void
}) {
  const navigate = useNavigate()
  const season0Open =
    ratingsOn && season0RevealAt !== null && new Date(season0RevealAt) > new Date()
  const steps = ratingsOn
    ? introSteps(season0Open ? formatDateTime(season0RevealAt!) : null)
    : PLAY_FIRST_STEPS
  const [index, setIndex] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  // Teammates still to rate (the Season 0 cards are one per teammate, bat answered first).
  const queue = useQuery({
    queryKey: ['season0', 'bat'],
    queryFn: () => api.getSeason0Queue('bat'),
    enabled: season0Open,
  })
  const toRate = (queue.data ?? []).filter((row) => !row.answered).length

  function finish(to?: string) {
    markIntroSeen()
    onDone()
    if (to) navigate(to)
  }

  // Each step's title takes focus, so a screen reader hears it and the keyboard starts there.
  useEffect(() => heading.current?.focus(), [index])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const step = steps[index]
  const last = index === steps.length - 1
  const rateNow = season0Open && toRate > 0

  return (
    <div className={styles.backdrop}>
      <div className={styles.intro} role="dialog" aria-modal="true" aria-labelledby="intro-title">
        <div className={styles.top}>
          <span className={styles.eyebrow}>How it works</span>
          <button type="button" className={styles.skip} onClick={() => finish()}>
            Skip
          </button>
        </div>

        <div key={index} className={styles.step}>
          <span className={styles.number} aria-hidden="true">
            {index + 1}
          </span>
          <h2 id="intro-title" ref={heading} tabIndex={-1} className={styles.title}>
            {step.title}
          </h2>
          <p className={styles.body}>{step.body}</p>
          {step.note && <p className={styles.note}>{step.note}</p>}
        </div>

        <div className={styles.bottom}>
          <ol className={styles.dots} aria-label={`Step ${index + 1} of ${steps.length}`}>
            {steps.map((s, i) => (
              <li key={s.title} className={i === index ? styles.dotOn : styles.dot} />
            ))}
          </ol>
          <div className={styles.buttons}>
            <button
              type="button"
              className={styles.back}
              onClick={() => setIndex(index - 1)}
              disabled={index === 0}
            >
              Back
            </button>
            {last ? (
              <button
                type="button"
                className={styles.next}
                onClick={() => finish(rateNow ? '/season0' : undefined)}
              >
                {rateNow ? 'Rate your teammates' : 'Let’s go'}
              </button>
            ) : (
              <button type="button" className={styles.next} onClick={() => setIndex(index + 1)}>
                Next
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
