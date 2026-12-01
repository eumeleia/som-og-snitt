import { describe, expect, it } from 'vitest'
import { pdfStartPage, withLastPage } from './pdf-pages'

describe('pdfStartPage', () => {
  it('prefers the bookmark over the last-read page', () => {
    expect(pdfStartPage({ a: 5 }, { a: 12 }, 'a')).toBe(5)
  })
  it('falls back to the last-read page', () => {
    expect(pdfStartPage({}, { a: 12 }, 'a')).toBe(12)
    expect(pdfStartPage(undefined, { a: 12 }, 'a')).toBe(12)
  })
  it('falls back to page 1', () => {
    expect(pdfStartPage(undefined, undefined, 'a')).toBe(1)
    expect(pdfStartPage({ b: 3 }, { b: 4 }, 'a')).toBe(1)
  })
})

describe('withLastPage', () => {
  it('returns the same object when the page is unchanged', () => {
    const pages = { a: 12 }
    expect(withLastPage(pages, 'a', 12)).toBe(pages)
  })
  it('returns a new object with the page set, keeping other PDFs', () => {
    const pages = { a: 12, b: 3 }
    const next = withLastPage(pages, 'a', 7)
    expect(next).toEqual({ a: 7, b: 3 })
    expect(next).not.toBe(pages)
    expect(pages).toEqual({ a: 12, b: 3 })
  })
  it('creates the map when there is none', () => {
    expect(withLastPage(undefined, 'a', 2)).toEqual({ a: 2 })
  })
})
