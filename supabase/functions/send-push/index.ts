// send-push (Task 20): called by the notification_outbox trigger through pg_net with the shared
// x-push-secret. Sends one outbox row to every saved subscription of its player, deletes the
// subscriptions the push service says are gone, and marks the row sent.
//
// Secrets (Jerry, Supabase → Edge Functions → Secrets): VAPID_PRIVATE_KEY, VAPID_SUBJECT,
// PUSH_HOOK_SECRET. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase.
import { Buffer } from 'node:buffer'
import { createECDH } from 'node:crypto'
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
import { deliver, messageFor, type Subscription } from './messages.ts'

const privateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
// The public key is derived from the private one, so there is no second key to keep in sync.
const ecdh = createECDH('prime256v1')
ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'))
const publicKey = ecdh.getPublicKey().toString('base64url')
webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? '', publicKey, privateKey)

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false } },
)

Deno.serve(async (req) => {
  const secret = Deno.env.get('PUSH_HOOK_SECRET')
  if (!secret || req.headers.get('x-push-secret') !== secret) {
    return new Response('unauthorized', { status: 401 })
  }
  const { id } = await req.json().catch(() => ({ id: null }))
  if (typeof id !== 'string') return new Response('bad request', { status: 400 })

  const { data: row } = await db
    .from('notification_outbox')
    .select('id, player_id, kind, payload, sent_at')
    .eq('id', id)
    .maybeSingle()
  if (!row || row.sent_at) return Response.json({ skipped: true })

  const { data: subs } = await db
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('player_id', row.player_id)
  const message = JSON.stringify(messageFor(row.kind, row.payload ?? {}))
  const result = await deliver((subs ?? []) as Subscription[], (s) =>
    webpush.sendNotification(
      { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
      message,
      { TTL: 6 * 3600 },
    ),
  )
  if (result.gone.length) await db.from('push_subscriptions').delete().in('id', result.gone)
  await db.from('notification_outbox').update({ sent_at: new Date().toISOString() }).eq('id', id)
  return Response.json(result)
})
