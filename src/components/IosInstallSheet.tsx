import { useEffect, useRef, useState } from 'react'
import { IOS_SHEET_SEEN_KEY, shouldShowIosInstallSheet } from '../lib/install.ts'
import styles from './Sheet.module.css'
import { closeOnBackdrop } from './sheet.ts'
import own from './IosInstallSheet.module.css'

function seenBefore() {
  try {
    return localStorage.getItem(IOS_SHEET_SEEN_KEY) === '1'
  } catch {
    return false // private mode: the sheet may come back next time, which is harmless
  }
}

function initiallyOpen() {
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  return shouldShowIosInstallSheet(navigator.userAgent, standalone, seenBefore())
}

// One-time sheet on iPhone Safari: push alerts only reach an app added to the Home Screen.
// Mounted once in main.tsx (browser only), so reading window state on first render is safe.
export function IosInstallSheet() {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(initiallyOpen)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && open && !dialog.open) dialog.showModal()
  }, [open])

  function close() {
    try {
      localStorage.setItem(IOS_SHEET_SEEN_KEY, '1')
    } catch {
      // As above.
    }
    ref.current?.close()
    setOpen(false)
  }

  if (!open) return null
  return (
    <dialog
      ref={ref}
      className={styles.sheet}
      aria-labelledby="ios-install-title"
      onClose={close}
      onClick={closeOnBackdrop}
    >
      <h2 id="ios-install-title" className={styles.title}>
        Add to Home Screen to get match alerts
      </h2>
      <ol className={own.steps}>
        <li>Tap the Share button at the bottom of Safari.</li>
        <li>Choose Add to Home Screen, then Add.</li>
        <li>Open OCL from your Home Screen.</li>
      </ol>
      <button type="button" className={styles.close} onClick={close}>
        Got it
      </button>
    </dialog>
  )
}
