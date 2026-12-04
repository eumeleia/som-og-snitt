import { describe, it, expect, vi } from 'vitest'
import { decideSignedIn, hasStoredSession, sessionStorageKey } from './offline-auth'

const URL_ = 'https://abcdefghij.supabase.co'
const storage = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null })

describe('sessionStorageKey', () => {
  it('is supabase-js\' default key from the project ref', () => {
    expect(sessionStorageKey(URL_)).toBe('sb-abcdefghij-auth-token')
    expect(sessionStorageKey('http://localhost:54321')).toBe('sb-localhost-auth-token')
  })
})

describe('hasStoredSession', () => {
  const key = sessionStorageKey(URL_)
  it('is true for a stored session with a refresh token, also when it has expired', () => {
    expect(hasStoredSession(storage({ [key]: JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 1 }) }), URL_)).toBe(true)
  })
  it('is false without a session, a refresh token, readable JSON or storage', () => {
    expect(hasStoredSession(storage({}), URL_)).toBe(false)
    expect(hasStoredSession(storage({ [key]: JSON.stringify({ access_token: 'a' }) }), URL_)).toBe(false)
    expect(hasStoredSession(storage({ [key]: JSON.stringify({ refresh_token: '' }) }), URL_)).toBe(false)
    expect(hasStoredSession(storage({ [key]: 'null' }), URL_)).toBe(false)
    expect(hasStoredSession(storage({ [key]: '{oops' }), URL_)).toBe(false)
    expect(hasStoredSession(null, URL_)).toBe(false)
    expect(hasStoredSession(storage({ [key]: JSON.stringify({ refresh_token: 'r' }) }), undefined)).toBe(false)
  })
  it('reads the key of the given project only', () => {
    expect(hasStoredSession(storage({ 'sb-other-auth-token': JSON.stringify({ refresh_token: 'r' }) }), URL_)).toBe(false)
  })
})

describe('decideSignedIn', () => {
  const never = () => new Promise<boolean>(() => {})

  it('offline with a stored login: signed in without asking', async () => {
    const check = vi.fn(async () => false)
    expect(await decideSignedIn({ online: false, stored: true, check, waitMs: 2500 })).toBe(true)
    expect(check).not.toHaveBeenCalled()
  })
  it('online: the check decides when it answers in time', async () => {
    expect(await decideSignedIn({ online: true, stored: true, check: async () => false, waitMs: 2500 })).toBe(false)
    expect(await decideSignedIn({ online: true, stored: true, check: async () => true, waitMs: 2500 })).toBe(true)
  })
  it('online with a stored login: signed in when the check has not answered after waitMs', async () => {
    vi.useFakeTimers()
    try {
      const result = decideSignedIn({ online: true, stored: true, check: never, waitMs: 2500 })
      await vi.advanceTimersByTimeAsync(2499)
      let settled = false
      void result.then(() => { settled = true })
      await Promise.resolve()
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await result).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
  it('without a stored login: waits for the check, online or not', async () => {
    expect(await decideSignedIn({ online: true, stored: false, check: async () => false, waitMs: 1 })).toBe(false)
    expect(await decideSignedIn({ online: false, stored: false, check: async () => true, waitMs: 1 })).toBe(true)
  })
  it('a failing check counts as the stored login', async () => {
    expect(await decideSignedIn({ online: true, stored: true, check: async () => { throw new Error('x') }, waitMs: 2500 })).toBe(true)
    expect(await decideSignedIn({ online: true, stored: false, check: async () => { throw new Error('x') }, waitMs: 2500 })).toBe(false)
  })
})
