import { describe, it, expect } from 'vitest'
import { localPositionKey, parseLocalPosition, readLocalPosition, withLocalPosition, writeLocalPosition } from './local-position'

function memory() {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) } }
}

describe('local position', () => {
  it('writes page, offset and time under strikk-position:<id>, and reads them back', () => {
    const s = memory()
    writeLocalPosition('p1', { page: 4, offset: 0.3 }, s, () => '2026-12-04T10:00:00.000Z')
    expect(localPositionKey('p1')).toBe('strikk-position:p1')
    expect(JSON.parse(s.items.get('strikk-position:p1')!)).toEqual({ page: 4, offset: 0.3, at: '2026-12-04T10:00:00.000Z' })
    expect(readLocalPosition('p1', s)).toEqual({ page: 4, offset: 0.3, at: '2026-12-04T10:00:00.000Z' })
    expect(readLocalPosition('p2', s)).toBeNull()
  })
  it('refuses broken values and clamps the offset', () => {
    expect(parseLocalPosition(null)).toBeNull()
    expect(parseLocalPosition('{oops')).toBeNull()
    expect(parseLocalPosition(JSON.stringify({ page: 0, offset: 0.1 }))).toBeNull()
    expect(parseLocalPosition(JSON.stringify({ page: 1.5, offset: 0.1 }))).toBeNull()
    expect(parseLocalPosition(JSON.stringify({ page: 2 }))).toBeNull()
    expect(parseLocalPosition(JSON.stringify({ page: 2, offset: 1.4, at: 'x' }))).toEqual({ page: 2, offset: 1, at: 'x' })
  })
  it('wins over the position in the copy and the database', () => {
    const p = { last_page: 9, last_offset: 0.8, current_page: null }
    expect(withLocalPosition(p, { page: 3, offset: 0.25, at: '' })).toEqual({ last_page: 3, last_offset: 0.25, current_page: null })
    expect(withLocalPosition(p, null)).toBe(p)
  })
  it('does not throw when storage does', () => {
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(readLocalPosition('p1', broken)).toBeNull()
    expect(() => writeLocalPosition('p1', { page: 1, offset: 0 }, broken)).not.toThrow()
  })
})
