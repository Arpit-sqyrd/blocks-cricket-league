import { useQuery } from '@tanstack/react-query'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { useMe } from '../auth/session.ts'
import { api } from '../lib/api.ts'
import { playersIn } from '../lib/match.ts'

// The Captains and Teams screens are gone (Phase 6b); old links and pushes land on the Match
// screen instead.

/** /matches/:id/captains and /matches/:id/teams */
export function ToMatch() {
  const { matchId } = useParams()
  return <Navigate to={`/matches/${matchId}`} replace />
}

/** /teams and /teams?match=<id>: that match, else your match being organised or played. */
export function TeamsLink() {
  const { data: me } = useMe()
  const [params] = useSearchParams()
  const given = params.get('match')
  const upcoming = useQuery({
    queryKey: ['matches'],
    queryFn: api.listUpcomingMatches,
    enabled: !given,
  })
  if (given) return <Navigate to={`/matches/${given}`} replace />
  if (upcoming.isPending) {
    return (
      <p role="status" style={{ padding: 20 }}>
        Loading…
      </p>
    )
  }
  const mine = (upcoming.data ?? []).find(
    (m) =>
      (m.match.status === 'teams_set' || m.match.status === 'live') &&
      playersIn(m.participants).some((p) => p.player_id === me?.id),
  )
  return <Navigate to={mine ? `/matches/${mine.match.id}` : '/'} replace />
}
