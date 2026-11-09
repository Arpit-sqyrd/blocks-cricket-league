import { useEffect, useRef, useState } from 'react'
import styles from './Sheet.module.css'
import { closeOnBackdrop } from './sheet.ts'

// One plain explanation instead of rating jargon on every screen (docs/PLAN.md → "How ratings
// work"). A link-styled button that opens a bottom sheet.

export function HowRatingsWork() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <>
      <button type="button" className={styles.link} onClick={() => setOpen(true)}>
        How ratings work
      </button>
      <dialog
        ref={ref}
        className={styles.sheet}
        aria-labelledby="how-title"
        onClose={() => setOpen(false)}
        onClick={closeOnBackdrop}
      >
        <h2 id="how-title" className={styles.title}>
          How ratings work
        </h2>
        <ul className={styles.points}>
          <li>After each match, teammates rate each other’s batting, bowling and fielding.</li>
          <li>Ratings are anonymous. Nobody ever sees who rated whom.</li>
          <li>Very generous or very harsh raters are evened out, so nobody can tilt a rating.</li>
          <li>Recent matches count more, so a rating follows how you play now.</li>
          <li>New players settle after a few matches.</li>
          <li>Overall is the average of your 3 skills.</li>
          <li>A match’s ratings show only once 4 or more teammates rate you.</li>
        </ul>
        <button type="button" className={styles.close} onClick={() => setOpen(false)}>
          Got it
        </button>
      </dialog>
    </>
  )
}
