import { useRatingsOn } from '../auth/session.ts'
import PlayerStats from './PlayerStats.tsx'
import Profile from './Profile.tsx'

// /players/:playerId: the rating Profile while ratings are on; Player stats while they're off
// (Phase 6g, play first).
export default function Player() {
  return useRatingsOn() ? <Profile /> : <PlayerStats />
}
