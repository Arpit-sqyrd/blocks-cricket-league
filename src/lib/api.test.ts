import { beforeEach, describe, expect, it, vi } from 'vitest'

// A fake Supabase client: no stored session until signInAnonymously resolves.
const auth = vi.hoisted(() => ({
  session: null as object | null,
  signUps: 0,
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: auth.session } }),
      signInAnonymously: async () => {
        auth.signUps++
        await new Promise((r) => setTimeout(r, 10))
        auth.session = { user: { id: 'anon' } }
        return { error: null }
      },
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}))

const { api } = await import('./api.ts')

beforeEach(() => {
  auth.session = null
  auth.signUps = 0
})

describe('session start', () => {
  it('STRESS-12 screens asking at once share one anonymous sign-up', async () => {
    await Promise.all([api.ensureSession(), api.ensureSession(), api.ensureSession()])
    expect(auth.signUps).toBe(1)
    await api.ensureSession()
    expect(auth.signUps).toBe(1)
  })

  it('STRESS-12 opening the app makes no sign-up; signing in makes one', async () => {
    expect(await api.hasSession()).toBe(false)
    expect(auth.signUps).toBe(0)
    await api.signIn('Aman', '0000')
    expect(auth.signUps).toBe(1)
    expect(await api.hasSession()).toBe(true)
  })
})
