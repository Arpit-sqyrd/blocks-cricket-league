// What each outbox event says, and delivery with dead-subscription cleanup. Plain TypeScript
// with no Deno APIs, so Vitest can test it (tests/unit/send-push.test.ts).

export type Payload = Record<string, unknown>
export type Message = { title: string; body: string; url: string }
export type Subscription = { id: string; endpoint: string; p256dh: string; auth: string }

/** "Sat, 7 Nov · 7:00 AM" in the league's time zone. */
export function when(iso: unknown): string {
  if (typeof iso !== 'string') return 'The match'
  const d = new Date(iso)
  const part = (o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', ...o }).format(d)
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
  return `${part({ weekday: 'short' })}, ${part({ day: 'numeric' })} ${part({ month: 'short' })} · ${time}`
}

export function messageFor(kind: string, p: Payload): Message {
  const match = typeof p.match_id === 'string' ? p.match_id : ''
  switch (kind) {
    case 'match_proposed':
      return {
        title: 'New match proposed',
        body: `${when(p.starts_at)} · ${String(p.venue ?? '')}. Tap I’m in to join.`,
        url: `/matches/${match}`,
      }
    case 'more_needed': {
      const n = Number(p.needed ?? 1)
      return {
        title: `${n} more needed`,
        body: `${when(p.starts_at)}. Can you make it?`,
        url: `/matches/${match}`,
      }
    }
    case 'vote_open':
      return {
        title: 'Captain vote is open',
        body: `${when(p.starts_at)} is on. Pick the captains.`,
        url: `/matches/${match}/captains`,
      }
    case 'captain':
      return {
        title: 'You’re a captain',
        body: `${when(p.starts_at)}. See your team and trade if you like.`,
        url: `/teams?match=${match}`,
      }
    case 'trade_proposed':
      return {
        title: 'Trade offer',
        body: 'The other captain has offered a trade. Tap to review it.',
        url: `/teams?match=${match}`,
      }
    case 'rate_now': {
      const games = Number(p.games ?? 1)
      return {
        title: 'Rate today’s games while you’re together',
        body:
          games > 1
            ? `${games} games to rate. It takes a minute each.`
            : 'Rate your teammates. It takes a minute.',
        url: '/rate',
      }
    }
    case 'rating_closing':
      return {
        title: 'Rating closes in 6 hours',
        body: 'Rate now to unlock the latest rankings.',
        url: '/rate',
      }
    case 'season0_reveal':
      return {
        title: 'Rankings are out',
        body: 'Season 0 is done. See where you stand.',
        url: '/rankings',
      }
    case 'join_request':
      return {
        title: `${String(p.display_name ?? 'Someone')} wants to join`,
        body: 'Approve or reject them in Admin.',
        url: '/admin',
      }
    case 'pin_reset_request':
      return {
        title: `${String(p.display_name ?? 'A player')} asked for a PIN reset`,
        body: 'Check with them that it’s really them, then approve it in Admin.',
        url: '/admin',
      }
    default:
      return { title: 'Office Cricket League', body: 'Something changed. Tap to see.', url: '/' }
  }
}

/**
 * Sends one message to every subscription. Endpoints the push service reports as gone
 * (404 or 410) are returned so the caller can delete them; other failures are only counted.
 */
export async function deliver(
  subs: Subscription[],
  send: (sub: Subscription) => Promise<unknown>,
): Promise<{ sent: number; failed: number; gone: string[] }> {
  let sent = 0
  let failed = 0
  const gone: string[] = []
  for (const sub of subs) {
    try {
      await send(sub)
      sent++
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) gone.push(sub.id)
      else failed++
    }
  }
  return { sent, failed, gone }
}
