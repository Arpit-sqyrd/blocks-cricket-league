import { describe, expect, it, vi } from 'vitest'
import {
  deliver,
  messageFor,
  type Subscription,
} from '../../supabase/functions/send-push/messages.ts'
import { keyBytes } from '../../src/lib/push.ts'

const sub = (id: string): Subscription => ({
  id,
  endpoint: `https://push.example/${id}`,
  p256dh: 'k',
  auth: 'a',
})

describe('send-push messages', () => {
  it('PWA-04 TEAM-10 the teams-out push opens the Match screen', () => {
    const m = messageFor('teams_made', { match_id: 'm1', starts_at: '2026-11-14T01:30:00Z' })
    expect(m).toEqual({
      title: 'Teams are out',
      body: 'Sat, 14 Nov · 7:00 AM. See your team.',
      url: '/matches/m1',
    })
  })

  it('PWA-07 rating pushes deep-link to the Rate screen', () => {
    expect(messageFor('rate_now', { games: 3 }).url).toBe('/rate')
    expect(messageFor('rate_now', { games: 3 }).body).toContain('3 matches')
    expect(messageFor('rating_closing', {}).url).toBe('/rate')
  })

  it('AUTH-11 admins hear about join and PIN reset requests, deep-linked to Admin', () => {
    expect(messageFor('join_request', { display_name: 'Rahul' })).toMatchObject({
      title: 'Rahul wants to join',
      url: '/admin',
    })
    expect(messageFor('pin_reset_request', { display_name: 'Sachin' })).toMatchObject({
      title: 'Sachin asked for a PIN reset',
      url: '/admin',
    })
  })

  it('every kind the database sends has its own wording', () => {
    for (const kind of [
      'match_proposed',
      'teams_made',
      'rate_now',
      'rating_closing',
      'season0_reveal',
      'join_request',
      'pin_reset_request',
    ]) {
      expect(messageFor(kind, { match_id: 'm1' }).title).not.toBe('Office Cricket League')
    }
  })
})

describe('deliver', () => {
  it('PWA-06 a subscription the push service reports gone (410) is returned for deletion', async () => {
    const send = vi.fn(async (s: Subscription) => {
      if (s.id === 'dead') throw Object.assign(new Error('gone'), { statusCode: 410 })
      if (s.id === 'flaky') throw Object.assign(new Error('busy'), { statusCode: 503 })
    })
    const result = await deliver([sub('ok'), sub('dead'), sub('flaky')], send)
    expect(result).toEqual({ sent: 1, failed: 1, gone: ['dead'] })
  })
})

describe('keyBytes', () => {
  it('turns the base64url VAPID key into bytes', () => {
    expect([...keyBytes('BAEC')]).toEqual([4, 1, 2])
  })
})
