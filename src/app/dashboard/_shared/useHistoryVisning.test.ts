import { describe, expect, it } from 'vitest'
import { gjenopprettVisning } from './useHistoryVisning'

describe('gjenopprettVisning', () => {
  const finnes = (id: string) => id === 'a'
  it('shows the folder or recipe that was open, when it still exists', () => {
    expect(gjenopprettVisning({ v: 'item', id: 'a' }, finnes, false)).toBe('a')
  })
  it('shows the list when it no longer exists', () => {
    expect(gjenopprettVisning({ v: 'item', id: 'b' }, finnes, false)).toBeNull()
  })
  it('shows the list for «ny», a PDF, the list itself, or nothing stored', () => {
    expect(gjenopprettVisning({ v: 'ny' }, finnes, false)).toBeNull()
    expect(gjenopprettVisning({ v: 'pdf', id: 'a', pdfId: 'x', over: 'item' }, finnes, false)).toBeNull()
    expect(gjenopprettVisning({ v: 'pdf', id: 'a', pdfId: 'x', over: 'liste' }, finnes, false)).toBeNull()
    expect(gjenopprettVisning({ v: 'liste' }, finnes, false)).toBeNull()
    expect(gjenopprettVisning(null, finnes, false)).toBeNull()
  })
  it('leaves it to a request from another page', () => {
    expect(gjenopprettVisning({ v: 'item', id: 'a' }, finnes, true)).toBeNull()
  })
})
