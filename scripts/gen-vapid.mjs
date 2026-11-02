// Generates the VAPID key pair for web push (docs/PLAN.md → Task 20).
//
//   node scripts/gen-vapid.mjs
//
// The public key goes into .env.local as VITE_VAPID_PUBLIC_KEY (the browser needs it to
// subscribe). The private key goes into the git-ignored .secrets/vapid-private.txt for Jerry to
// copy into Supabase → Edge Functions → Secrets as VAPID_PRIVATE_KEY, after which he deletes the
// file. Neither key is printed. It refuses to replace an existing private key: rotating keys
// silently would break every saved subscription.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..')
const secretFile = path.join(root, '.secrets', 'vapid-private.txt')
const envFile = path.join(root, '.env.local')

if (fs.existsSync(secretFile)) {
  console.error(
    '.secrets/vapid-private.txt already exists; not replacing it. Delete it first to rotate keys.',
  )
  process.exit(1)
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = publicKey.export({ format: 'jwk' })
const priv = privateKey.export({ format: 'jwk' })
const b64 = (s) => Buffer.from(s, 'base64url')
// Web push wants the uncompressed P-256 point (0x04 || x || y) and the raw private scalar d.
const publicRaw = Buffer.concat([Buffer.from([4]), b64(pub.x), b64(pub.y)]).toString('base64url')

fs.mkdirSync(path.dirname(secretFile), { recursive: true })
fs.writeFileSync(secretFile, priv.d + '\n', { mode: 0o600 })

const line = `VITE_VAPID_PUBLIC_KEY=${publicRaw}`
let env = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : ''
env = /^VITE_VAPID_PUBLIC_KEY=.*$/m.test(env)
  ? env.replace(/^VITE_VAPID_PUBLIC_KEY=.*$/m, line)
  : `${env.replace(/\n?$/, '\n')}${line}\n`
fs.writeFileSync(envFile, env)

console.log(
  'Wrote VITE_VAPID_PUBLIC_KEY to .env.local and the private key to .secrets/vapid-private.txt.',
)
