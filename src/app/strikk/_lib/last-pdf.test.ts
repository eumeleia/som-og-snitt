import { describe, it, expect } from 'vitest'
import { LAST_PDF_KEY, parseLastPdf, pickStartProject, readLastPdf, startNavigation, startPath, writeLastPdf, type StoredProject } from './last-pdf'

function memory() {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) } }
}

const stored = (projectId: string, last_opened_at: string | null, status: StoredProject['project']['status'] = 'in_progress'): StoredProject =>
  ({ projectId, project: { status, last_opened_at, created_at: '2026-01-01T00:00:00.000Z' } })

describe('last PDF', () => {
  it('writes id and time under strikk-last-pdf, and reads them back', () => {
    const s = memory()
    writeLastPdf('p1', s, () => '2026-12-04T10:00:00.000Z')
    expect(JSON.parse(s.items.get(LAST_PDF_KEY)!)).toEqual({ id: 'p1', at: '2026-12-04T10:00:00.000Z' })
    expect(readLastPdf(s)).toEqual({ id: 'p1', at: '2026-12-04T10:00:00.000Z' })
    expect(readLastPdf(memory())).toBeNull()
    expect(readLastPdf(null)).toBeNull()
  })
  it('refuses broken values', () => {
    expect(parseLastPdf(null)).toBeNull()
    expect(parseLastPdf('')).toBeNull()
    expect(parseLastPdf('{oops')).toBeNull()
    expect(parseLastPdf('null')).toBeNull()
    expect(parseLastPdf('{"at":"2026-12-04"}')).toBeNull()
    expect(parseLastPdf('{"id":"","at":"2026-12-04"}')).toBeNull()
    expect(parseLastPdf('{"id":42,"at":"2026-12-04"}')).toBeNull()
    expect(parseLastPdf('{"id":"p1"}')).toBeNull()
  })
  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('full') } }
    expect(readLastPdf(broken)).toBeNull()
    expect(() => writeLastPdf('p1', broken)).not.toThrow()
  })
})

describe('pickStartProject', () => {
  const last = { id: 'a', at: '2026-12-04T10:00:00.000Z' }
  it('picks the project last shown in PDF view, over one opened later elsewhere', () => {
    const list = [stored('a', '2026-12-01T00:00:00.000Z'), stored('b', '2026-12-03T00:00:00.000Z')]
    expect(pickStartProject(last, list, new Set(['a', 'b']))).toBe('a')
  })
  it('falls back to the newest in progress when the last one is no longer in progress', () => {
    const list = [stored('a', '2026-12-04T00:00:00.000Z', 'done'), stored('b', '2026-12-01T00:00:00.000Z'), stored('c', '2026-12-02T00:00:00.000Z')]
    expect(pickStartProject(last, list, new Set(['a', 'b', 'c']))).toBe('c')
  })
  it('falls back to the newest with its PDF when the last one has no PDF on the device', () => {
    const list = [stored('a', '2026-12-04T00:00:00.000Z'), stored('b', '2026-12-03T00:00:00.000Z'), stored('c', '2026-12-02T00:00:00.000Z')]
    expect(pickStartProject(last, list, new Set(['c']))).toBe('c')
  })
  it('falls back when the last one is not stored at all', () => {
    expect(pickStartProject(last, [stored('b', '2026-12-01T00:00:00.000Z')], new Set(['b']))).toBe('b')
  })
  it('picks the newest when nothing was shown in PDF view on this device', () => {
    const list = [stored('b', null), stored('c', '2026-12-02T00:00:00.000Z'), stored('d', '2026-12-01T00:00:00.000Z')]
    expect(pickStartProject(null, list, new Set(['b', 'c', 'd']))).toBe('c')
  })
  it('gives null with nothing stored, or nothing ready', () => {
    expect(pickStartProject(last, [], new Set())).toBeNull()
    expect(pickStartProject(last, [stored('a', null)], new Set())).toBeNull()
  })
})

describe('startPath', () => {
  const base = { signedIn: true, phoneApp: true, mode: 'strikk', projectId: 'p1' }
  it('opens the project PDF in the home-screen app on a phone in knitting mode', () => {
    expect(startPath(base)).toBe('/strikk/prosjekt/p1?view=pdf')
  })
  it('goes to login when signed out, whatever else', () => {
    expect(startPath({ ...base, signedIn: false })).toBe('/login')
  })
  it('goes to Hjem outside the phone app, in sewing mode, or without a project', () => {
    expect(startPath({ ...base, phoneApp: false })).toBe('/dashboard')
    expect(startPath({ ...base, mode: 'sy' })).toBe('/dashboard')
    expect(startPath({ ...base, projectId: null })).toBe('/dashboard')
  })
})

describe('startNavigation', () => {
  const base = { signedIn: true, phoneApp: true, mode: 'strikk', projectId: 'p1', startDone: false }
  it('pushes the PDF, so the start page lies behind it', () => {
    expect(startNavigation(base)).toEqual({ path: '/strikk/prosjekt/p1?view=pdf', push: true })
  })
  it('replaces with Hjem and login', () => {
    expect(startNavigation({ ...base, projectId: null })).toEqual({ path: '/dashboard', push: false })
    expect(startNavigation({ ...base, phoneApp: false })).toEqual({ path: '/dashboard', push: false })
    expect(startNavigation({ ...base, signedIn: false })).toEqual({ path: '/login', push: false })
  })
  it('back on the start page later in the session goes to Hjem, never the PDF again', () => {
    expect(startNavigation({ ...base, startDone: true })).toEqual({ path: '/dashboard', push: false })
  })
  it('back on the start page when signed out since goes to login', () => {
    expect(startNavigation({ ...base, startDone: true, signedIn: false })).toEqual({ path: '/login', push: false })
  })
})
