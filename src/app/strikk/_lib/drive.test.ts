import { describe, it, expect } from 'vitest'
import { tokenUsable } from './drive'

describe('tokenUsable', () => {
  const now = 1_000_000_000
  it('reuses a token until five minutes before it expires', () => {
    expect(tokenUsable({ accessToken: 't', expiresAt: now + 5 * 60_000 + 1 }, now)).toBe(true)
    expect(tokenUsable({ accessToken: 't', expiresAt: now + 5 * 60_000 }, now)).toBe(false)
    expect(tokenUsable({ accessToken: 't', expiresAt: now - 1 }, now)).toBe(false)
  })
  it('does not reuse a missing token or one without an expiry', () => {
    expect(tokenUsable(null, now)).toBe(false)
    expect(tokenUsable({ accessToken: 't', expiresAt: null }, now)).toBe(false)
  })
})
