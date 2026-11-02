import styles from './TrendChart.module.css'

// Inline SVG polyline of up to 8 match scores (docs/PLAN.md → Profile). Hidden scores (fewer than
// 4 raters) are gaps the line skips over. The y axis runs from 4 (or lower, if a score is lower)
// to 10, as in design-reference/Profile.dc.html.

const W = 318
const H = 120
const PAD = 10

export function TrendChart({ values, label }: { values: (number | null)[]; label: string }) {
  const shown = values.filter((v): v is number => v !== null)
  if (shown.length < 2) {
    return <p className={styles.empty}>Not enough rated matches to draw a trend yet.</p>
  }
  const lo = Math.min(4, Math.floor(Math.min(...shown)))
  const step = values.length > 1 ? (W - 2 * PAD) / (values.length - 1) : 0
  const points = values
    .map((v, i) =>
      v === null ? null : [PAD + i * step, H - PAD - ((v - lo) / (10 - lo)) * (H - 2 * PAD)],
    )
    .filter((p): p is number[] => p !== null)
  const last = points[points.length - 1]
  const description = `${label} over the last ${values.length} matches, from ${shown[0].toFixed(1)} to ${shown[shown.length - 1].toFixed(1)}`

  return (
    <svg
      className={styles.chart}
      role="img"
      aria-label={description}
      viewBox={`0 0 ${W} ${H}`}
      data-points={points.length}
    >
      {[PAD, H / 2, H - PAD].map((y) => (
        <line key={y} x1={PAD} y1={y} x2={W - PAD} y2={y} className={styles.grid} />
      ))}
      <polyline
        points={points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}
        className={styles.line}
      />
      <circle cx={last[0]} cy={last[1]} r={5} className={styles.dot} />
    </svg>
  )
}
