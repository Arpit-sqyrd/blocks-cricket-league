import { useEffect } from 'react'
import styles from './PinPad.module.css'

export const PIN_LENGTH = 4

type Props = {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const

// Four dots and a phone-style keypad. Typing digits on a keyboard works too.
export function PinPad({ value, onChange, disabled = false }: Props) {
  useEffect(() => {
    if (disabled) return
    function onKey(e: KeyboardEvent) {
      if (/^[0-9]$/.test(e.key) && value.length < PIN_LENGTH) onChange(value + e.key)
      else if (e.key === 'Backspace' && value.length > 0) onChange(value.slice(0, -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [value, onChange, disabled])

  return (
    <div className={styles.pad}>
      <div
        className={styles.dots}
        role="img"
        aria-label={`${value.length} of ${PIN_LENGTH} digits entered`}
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={i < value.length ? styles.dotFilled : styles.dot} />
        ))}
      </div>
      <div className={styles.keys}>
        {KEYS.map((key, i) => {
          if (key === '') return <span key={i} />
          if (key === 'del')
            return (
              <button
                key={i}
                type="button"
                className={styles.key}
                aria-label="Delete digit"
                disabled={disabled || value.length === 0}
                onClick={() => onChange(value.slice(0, -1))}
              >
                <svg
                  aria-hidden="true"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                >
                  <path d="M9 5h11v14H9l-6-7z" />
                  <path d="M12 9l6 6M18 9l-6 6" />
                </svg>
              </button>
            )
          return (
            <button
              key={i}
              type="button"
              className={styles.key}
              disabled={disabled || value.length >= PIN_LENGTH}
              onClick={() => onChange(value + key)}
            >
              {key}
            </button>
          )
        })}
      </div>
    </div>
  )
}
