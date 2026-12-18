import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACK_FALLBACK_MS, goBackWith, type BackEnv } from './in-app-history'

function env(behind: boolean) {
  const target = new EventTarget()
  const calls: string[] = []
  const e: BackEnv = {
    hasAppPageBehind: () => behind,
    back: () => { calls.push('back') },
    replace: href => { calls.push(`replace ${href}`) },
    target,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: id => clearTimeout(id as ReturnType<typeof setTimeout>),
  }
  return { e, target, calls }
}

describe('goBackWith', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('opens the fallback at once when no app page is behind', () => {
    const { e, calls } = env(false)
    goBackWith(e, '/strikk/oppskrifter')
    expect(calls).toEqual(['replace /strikk/oppskrifter'])
    vi.advanceTimersByTime(BACK_FALLBACK_MS * 2)
    expect(calls).toEqual(['replace /strikk/oppskrifter'])
  })

  it('goes back, and stays there when popstate comes', () => {
    const { e, target, calls } = env(true)
    goBackWith(e, '/dashboard')
    expect(calls).toEqual(['back'])
    target.dispatchEvent(new Event('popstate'))
    vi.advanceTimersByTime(BACK_FALLBACK_MS * 2)
    expect(calls).toEqual(['back'])
  })

  it('stays when the page is left (pagehide) instead', () => {
    const { e, target, calls } = env(true)
    goBackWith(e, '/dashboard')
    target.dispatchEvent(new Event('pagehide'))
    vi.advanceTimersByTime(BACK_FALLBACK_MS * 2)
    expect(calls).toEqual(['back'])
  })

  it('opens the fallback when back did nothing within the time limit', () => {
    const { e, calls } = env(true)
    goBackWith(e, '/dashboard')
    vi.advanceTimersByTime(BACK_FALLBACK_MS - 1)
    expect(calls).toEqual(['back'])
    vi.advanceTimersByTime(1)
    expect(calls).toEqual(['back', 'replace /dashboard'])
  })

  it('a late popstate after the fallback changes nothing, and listeners are removed', () => {
    const { e, target, calls } = env(true)
    goBackWith(e, '/dashboard')
    vi.advanceTimersByTime(BACK_FALLBACK_MS)
    target.dispatchEvent(new Event('popstate'))
    vi.advanceTimersByTime(BACK_FALLBACK_MS)
    expect(calls).toEqual(['back', 'replace /dashboard'])
  })
})
