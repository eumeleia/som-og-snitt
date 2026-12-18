import { describe, expect, it } from 'vitest'
import { modeBootScript, pathMode } from './mode-core'

describe('pathMode', () => {
  it('maps pages to their mode and leaves shared pages neutral', () => {
    expect(pathMode('/strikk/garnlager')).toBe('strikk')
    expect(pathMode('/strikk')).toBe('strikk')
    expect(pathMode('/dashboard/projects')).toBe('sy')
    expect(pathMode('/dashboard/embroidery/arranger')).toBe('sy')
    expect(pathMode('/dashboard/oppskrifter/ny')).toBe('sy')
    expect(pathMode('/dashboard')).toBeNull()
    expect(pathMode('/dashboard/techniques')).toBe('sy')
    expect(pathMode('/strikk/teknikker')).toBe('strikk')
    expect(pathMode('/dashboard/settings')).toBeNull()
    expect(pathMode('/strikkefasthet')).toBeNull()
  })
})

describe('modeBootScript', () => {
  // Runs the inline script against a fake page and returns the mode it sets.
  function boot(pathname: string, stored: string | null): string | null {
    let set: string | null = null
    const fn = new Function('location', 'localStorage', 'document', modeBootScript())
    fn({ pathname }, { getItem: () => stored }, { documentElement: { setAttribute: (_: string, v: string) => { set = v } } })
    return set
  }

  it('agrees with pathMode, then falls back to storage, then strikk', () => {
    expect(boot('/strikk/oppskrifter', 'sy')).toBe('strikk')
    expect(boot('/dashboard/inventory', 'strikk')).toBe('sy')
    // Teknikker has one page per mode.
    expect(boot('/dashboard/techniques', 'strikk')).toBe('sy')
    expect(boot('/strikk/teknikker', 'sy')).toBe('strikk')
    expect(boot('/dashboard', 'sy')).toBe('sy')
    expect(boot('/dashboard', null)).toBe('strikk')
    expect(boot('/dashboard', 'tull')).toBe('strikk')
  })
})
