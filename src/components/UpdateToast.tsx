import { useRegisterSW } from 'virtual:pwa-register/react'
import styles from './UpdateToast.module.css'

// A new version has been deployed and is waiting: offer a reload rather than swapping code under
// a running screen (registerType: 'prompt', docs/PLAN.md → Gotchas: stale service worker).
export function UpdateToast() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()
  if (!needRefresh) return null
  return (
    <div className={styles.toast} role="status">
      <span>Update available</span>
      <button
        type="button"
        className={styles.reload}
        onClick={() => void updateServiceWorker(true)}
      >
        Reload
      </button>
    </div>
  )
}
