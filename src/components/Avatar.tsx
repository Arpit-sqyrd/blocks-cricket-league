import styles from './Avatar.module.css'

// Initials on a tint chosen from the player's id, so a player looks the same on every screen
// (docs/PLAN.md → "Visual system").

const TINTS = [
  '#1a3a78',
  '#3a2a6e',
  '#14506a',
  '#5a2e4a',
  '#2c4f2c',
  '#5a4320',
  '#24426e',
  '#4a2f2f',
]

function tintFor(id: string) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0
  return TINTS[Math.abs(h) % TINTS.length]
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 1)
  return letters.toUpperCase()
}

export function Avatar({ id, name, size = 32 }: { id: string; name: string; size?: number }) {
  return (
    <span
      className={styles.avatar}
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.4, background: tintFor(id) }}
    >
      {initials(name)}
    </span>
  )
}
