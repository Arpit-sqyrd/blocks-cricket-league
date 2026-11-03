import { api } from './api.ts'

// Web push on this device (docs/PLAN.md → Task 20). The subscription is saved for the signed-in
// player; signing out forgets it, so a shared phone never gets someone else's alerts.

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    !!VAPID_PUBLIC_KEY
  )
}

/** base64url → bytes, for applicationServerKey. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration() {
  return navigator.serviceWorker.ready
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  return (await registration()).pushManager.getSubscription()
}

/** Asks permission, subscribes this device and saves it. Returns false if permission is refused. */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported()) return false
  if ((await Notification.requestPermission()) !== 'granted') return false
  const reg = await registration()
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(VAPID_PUBLIC_KEY),
    }))
  const json = sub.toJSON()
  await api.savePushSubscription(sub.endpoint, json.keys?.p256dh ?? '', json.keys?.auth ?? '')
  return true
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription()
  if (!sub) return
  try {
    await api.deletePushSubscription(sub.endpoint)
  } finally {
    await sub.unsubscribe()
  }
}

const OFFERED_KEY = 'ocl.alerts-offered'

/** UX-06: alerts are offered once per device, right after a player's first join. */
export function shouldOfferAlerts(): boolean {
  try {
    return (
      pushSupported() &&
      Notification.permission === 'default' &&
      localStorage.getItem(OFFERED_KEY) === null
    )
  } catch {
    return false
  }
}

export function markAlertsOffered() {
  try {
    localStorage.setItem(OFFERED_KEY, '1')
  } catch {
    // Private mode: the worst case is being asked again.
  }
}
