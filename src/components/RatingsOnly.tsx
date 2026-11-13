import type { ComponentType } from 'react'
import { Navigate } from 'react-router'
import { useRatingsOn } from '../auth/session.ts'

// Phase 6g: Season 0, Rate and Rankings exist only while ratings are switched on. With ratings
// off an old link or bookmark lands on Home instead of a screen nobody can use.
export function ratingsOnly(Screen: ComponentType) {
  return function RatingsOnlyScreen() {
    const on = useRatingsOn()
    return on ? <Screen /> : <Navigate to="/" replace />
  }
}
