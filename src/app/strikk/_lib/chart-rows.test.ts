import { describe, it, expect } from 'vitest'
import { chartPosition, positionText, rowBand, rowEdge } from './chart-rows'

const round = { start: 37, repeat: false, flat: false }

describe('chartPosition', () => {
  it('shows no row before the start', () => {
    expect(chartPosition(round, 36, 24)).toEqual({ kind: 'before', startsAt: 37 })
    expect(chartPosition(round, 0, 24)).toEqual({ kind: 'before', startsAt: 37 })
  })

  it('is on row value − start + 1', () => {
    expect(chartPosition(round, 37, 24)).toEqual({ kind: 'row', row: 1, rows: 24, pass: 1, edge: 'right' })
    expect(chartPosition(round, 41, 24)).toMatchObject({ row: 5, pass: 1 })
    expect(chartPosition(round, 60, 24)).toMatchObject({ row: 24, pass: 1 })
  })

  it('is done after the last row without repeat', () => {
    expect(chartPosition(round, 61, 24)).toEqual({ kind: 'done', rows: 24 })
  })

  it('starts on row 1 again after the last row with repeat, and counts the passes', () => {
    const rep = { ...round, repeat: true }
    expect(chartPosition(rep, 60, 24)).toMatchObject({ row: 24, pass: 1 })
    expect(chartPosition(rep, 61, 24)).toMatchObject({ kind: 'row', row: 1, pass: 2 })
    expect(chartPosition(rep, 37 + 24 * 2 + 4, 24)).toMatchObject({ row: 5, pass: 3 })
  })

  it('needs the counter', () => {
    expect(chartPosition(round, undefined, 24)).toEqual({ kind: 'no-counter' })
    expect(chartPosition(round, null, 24)).toEqual({ kind: 'no-counter' })
  })

  it('starts every row at the right in the round, and alternates back and forth', () => {
    expect(rowEdge(1, false)).toBe('right')
    expect(rowEdge(2, false)).toBe('right')
    expect(rowEdge(1, true)).toBe('right')
    expect(rowEdge(2, true)).toBe('left')
    const flat = { start: 1, repeat: true, flat: true }
    expect(chartPosition(flat, 1, 4)).toMatchObject({ row: 1, edge: 'right' })
    expect(chartPosition(flat, 2, 4)).toMatchObject({ row: 2, edge: 'left' })
    // Row 1 of the second pass is a right side row again.
    expect(chartPosition(flat, 5, 4)).toMatchObject({ row: 1, pass: 2, edge: 'right' })
  })
})

describe('rowBand', () => {
  it('puts row 1 at the bottom of the frame and the last row at the top', () => {
    const f = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
    const b1 = rowBand(f, 4, 1)
    expect(b1.x).toBe(0.1)
    expect(b1.w).toBe(0.5)
    expect(b1.y).toBeCloseTo(0.5)
    expect(b1.h).toBeCloseTo(0.1)
    expect(rowBand(f, 4, 4).y).toBeCloseTo(0.2)
  })
})

describe('positionText', () => {
  it('says the row, the pass after the first, the start and done', () => {
    expect(positionText({ kind: 'row', row: 5, rows: 24, pass: 1, edge: 'right' }, 'Bol')).toBe('rad 5 av 24')
    expect(positionText({ kind: 'row', row: 1, rows: 24, pass: 2, edge: 'right' }, 'Bol')).toBe('rad 1 av 24 · 2. gang')
    expect(positionText({ kind: 'before', startsAt: 37 }, 'Bol')).toBe('starter når Bol står på 37')
    expect(positionText({ kind: 'done', rows: 24 }, 'Bol')).toBe('ferdig')
  })
})
