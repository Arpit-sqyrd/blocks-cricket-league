import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

// Values, not words: the docs legitimately mention "service_role" and "password".
function findSecrets(text: string): string[] {
  const hits: string[] = []

  // Any JWT whose payload says role = service_role.
  for (const [jwt] of text.matchAll(/eyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g)) {
    const payload = Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')
    if (/"role"\s*:\s*"service_role"/.test(payload)) hits.push('service_role JWT')
  }
  if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(text)) hits.push('Supabase secret key')
  if (/sbp_[a-f0-9]{30,}/.test(text)) hits.push('Supabase access token')
  if (/VAPID_PRIVATE_KEY\s*[=:]\s*["']?[A-Za-z0-9_-]{20,}/.test(text))
    hits.push('VAPID private key')
  // password=value / password: value, ignoring GitHub `${{ secrets.X }}` references.
  for (const [, value] of text.matchAll(/password["']?\s*[=:]\s*["']?([^\s"'`,)]+)/gi)) {
    if (!value.startsWith('${{') && value.length >= 8)
      hits.push(`password value "${value.slice(0, 3)}…"`)
  }
  return hits
}

describe('SET-04 no secrets leaked', () => {
  it('SET-04 tracked files contain no secret values', () => {
    const files = git('ls-files', '-z').split('\0').filter(Boolean)
    const hits = files.flatMap((file) => {
      if (file === 'pnpm-lock.yaml') return []
      return findSecrets(readFileSync(file, 'utf8')).map((hit) => `${file}: ${hit}`)
    })
    expect(hits).toEqual([])
  })

  it('SET-04 git history contains no secret values', () => {
    expect(
      findSecrets(git('log', '-p', '--all', '--no-color', '--', '.', ':!pnpm-lock.yaml')),
    ).toEqual([])
  })

  it('SET-04 .env.local and players.prod.sql are git-ignored', () => {
    for (const path of ['.env.local', 'supabase/players.prod.sql', '.secrets/vapid-private.txt']) {
      expect(git('check-ignore', path).trim(), path).toBe(path)
    }
  })

  it('SET-04 the scanner itself catches a planted secret', () => {
    const fakePayload = Buffer.from('{"role":"service_role"}').toString('base64url')
    // Built at runtime so this file never contains a literal the scan would flag.
    const key = 'pass' + 'word'
    const planted = `KEY=eyJhbGciOiJIUzI1NiJ9.${fakePayload}.abcdefghijklmnop\n${key}=hunter2hunter2`
    expect(findSecrets(planted)).toEqual(['service_role JWT', 'password value "hun…"'])
  })
})
