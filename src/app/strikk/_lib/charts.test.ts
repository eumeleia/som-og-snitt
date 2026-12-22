import { describe, it, expect } from 'vitest'
import { chartFromRow, chartQuad, chartSchemaMissing, chartsOf, frameFromDrag, legendsOf, nextLabel, nextLegendLabel, parseChart, symbolsAction } from './charts'
import { boundsOf, quadFromRect, type Quad } from './chart-quad'

const sha = 'a'.repeat(64)
const good = { id: '0b6f5a54-3c1e-4c1b-9a7e-2f6a0b1c2d3e', label: ' Diagram A ', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3, rows: 24, pdf_sha256: sha }

describe('parseChart', () => {
  it('accepts a frame on the page and trims the name', () => {
    expect(parseChart(good)).toEqual({ chart: { ...good, label: 'Diagram A', quad: null, kind: 'chart' } })
  })
  it('refuses a frame outside the page, no rows, no name or no checksum', () => {
    expect(parseChart({ ...good, x: 0.6 })).toHaveProperty('error')
    expect(parseChart({ ...good, rows: 0 })).toHaveProperty('error')
    expect(parseChart({ ...good, rows: 2.5 })).toHaveProperty('error')
    expect(parseChart({ ...good, label: '  ' })).toHaveProperty('error')
    expect(parseChart({ ...good, pdf_sha256: 'x' })).toHaveProperty('error')
    expect(parseChart({ ...good, id: 'nope' })).toHaveProperty('error')
    expect(parseChart({ ...good, page: 0 })).toHaveProperty('error')
    expect(parseChart(null)).toHaveProperty('error')
  })
})

describe('parseChart with four corners', () => {
  const quad: Quad = [{ x: 0.12, y: 0.2 }, { x: 0.6, y: 0.22 }, { x: 0.64, y: 0.55 }, { x: 0.1, y: 0.48 }]
  const box = boundsOf(quad)
  it('accepts a slanted frame whose box is x/y/w/h', () => {
    expect(parseChart({ ...good, ...box, quad })).toEqual({ chart: { ...good, ...box, label: 'Diagram A', quad, kind: 'chart' } })
  })
  it('refuses corners that cross, leave the page or do not match the box', () => {
    expect(parseChart({ ...good, ...box, quad: [quad[0], quad[2], quad[1], quad[3]] })).toHaveProperty('error')
    expect(parseChart({ ...good, ...box, quad: quad.slice(0, 3) })).toHaveProperty('error')
    expect(parseChart({ ...good, quad })).toHaveProperty('error')
  })
  it('reads a row before and after migration 041', () => {
    const row = { ...good, oppskrift_id: 'o', sort_order: 0, created_at: 'x' }
    expect(chartFromRow(row).quad).toBeNull()
    expect(chartFromRow({ ...row, ...box, quad }).quad).toEqual(quad)
    expect(chartQuad(chartFromRow(row))).toEqual(quadFromRect(good))
  })
  it('reads who marked it, what is unclear and the note, and before migration 042 every chart is Maria’s', () => {
    const row = { ...good, oppskrift_id: 'o', sort_order: 0 }
    expect(chartFromRow(row)).toMatchObject({ source: 'manual', review: null, note: null })
    expect(chartFromRow({ ...row, source: 'claude', review: ' Over to sider ', note: 'Strikk A 2 ganger' }))
      .toMatchObject({ source: 'claude', review: 'Over to sider', note: 'Strikk A 2 ganger' })
    expect(chartFromRow({ ...row, source: 'claude', review: '' }).review).toBeNull()
  })
})

describe('nextLabel', () => {
  it('takes the first free letter', () => {
    expect(nextLabel([])).toBe('Diagram A')
    expect(nextLabel(['Diagram A', 'diagram b'])).toBe('Diagram C')
    expect(nextLabel(['Diagram B'])).toBe('Diagram A')
    const az = Array.from({ length: 26 }, (_, i) => `Diagram ${String.fromCharCode(65 + i)}`)
    expect(nextLabel(az)).toBe('Diagram AA')
  })
})

describe('frame geometry', () => {
  it('makes a frame from a drag in any direction, kept on the page', () => {
    expect(frameFromDrag({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.1 })).toEqual({ x: 0.2, y: 0.1, w: expect.closeTo(0.4), h: expect.closeTo(0.4) })
    expect(frameFromDrag({ x: -0.2, y: 0.5 }, { x: 1.3, y: 0.6 })).toMatchObject({ x: 0, w: 1 })
  })
})

describe('chartSchemaMissing', () => {
  it('knows what Supabase answers before migration 040', () => {
    expect(chartSchemaMissing({ code: '42703' })).toBe(true)
    expect(chartSchemaMissing({ code: 'PGRST205' })).toBe(true)
    expect(chartSchemaMissing({ code: '23505' })).toBe(false)
    expect(chartSchemaMissing(null)).toBe(false)
  })
})

describe('the symbol key (migration 043)', () => {
  const row = { ...good, oppskrift_id: 'o', sort_order: 0 }
  it('reads a frame as a chart before the migration and unless the row says legend', () => {
    expect(chartFromRow(row).kind).toBe('chart')
    expect(chartFromRow({ ...row, kind: 'chart' }).kind).toBe('chart')
    expect(chartFromRow({ ...row, kind: 'legend' }).kind).toBe('legend')
  })
  it('takes a piece of the key with rows 1 whatever is sent, and refuses an unknown kind', () => {
    const r = parseChart({ ...good, kind: 'legend', rows: 0 })
    expect(r).toMatchObject({ chart: { kind: 'legend', rows: 1 } })
    expect(parseChart({ ...good, kind: 'note' })).toHaveProperty('error')
  })
  it('keeps charts and pieces of the key apart, the pieces for one version of the PDF', () => {
    const other = 'b'.repeat(64)
    const list = [
      chartFromRow({ ...row, id: 'c' }),
      chartFromRow({ ...row, id: 'l1', kind: 'legend' }),
      chartFromRow({ ...row, id: 'l2', kind: 'legend', pdf_sha256: other }),
    ]
    expect(chartsOf(list).map(c => c.id)).toEqual(['c'])
    expect(legendsOf(list).map(c => c.id)).toEqual(['l1', 'l2'])
    expect(legendsOf(list, sha).map(c => c.id)).toEqual(['l1'])
    expect(legendsOf(list, other).map(c => c.id)).toEqual(['l2'])
  })
  it('names the pieces Symbolforklaring, Symbolforklaring 2 …', () => {
    expect(nextLegendLabel([])).toBe('Symbolforklaring')
    expect(nextLegendLabel(['Diagram A', 'symbolforklaring'])).toBe('Symbolforklaring 2')
    expect(nextLegendLabel(['Symbolforklaring', 'Symbolforklaring 3'])).toBe('Symbolforklaring 2')
  })
})

describe('symbolsAction', () => {
  const row = { ...good, oppskrift_id: 'o', sort_order: 0 }
  const other = 'b'.repeat(64)
  const c = chartFromRow({ ...row, id: 'c' })
  const here = chartFromRow({ ...row, id: 'l1', kind: 'legend' })
  const old = chartFromRow({ ...row, id: 'l2', kind: 'legend', pdf_sha256: other })
  it('shows the key when it is marked in this version of the PDF', () => {
    expect(symbolsAction([c, here, old], sha)).toEqual({ kind: 'toggle' })
  })
  it('asks for a new marking of a key from another version, so it is replaced and not doubled', () => {
    expect(symbolsAction([c, old], sha)).toEqual({ kind: 'remark', legend: old })
  })
  it('starts a new marking when there is none, and never counts a chart as a key', () => {
    expect(symbolsAction([c], sha)).toEqual({ kind: 'new' })
  })
})
