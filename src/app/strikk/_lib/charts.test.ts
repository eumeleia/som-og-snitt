import { describe, it, expect } from 'vitest'
import { chartSchemaMissing, cornerAt, frameFromDrag, moveCorner, nextLabel, parseChart } from './charts'

const sha = 'a'.repeat(64)
const good = { id: '0b6f5a54-3c1e-4c1b-9a7e-2f6a0b1c2d3e', label: ' Diagram A ', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3, rows: 24, pdf_sha256: sha }

describe('parseChart', () => {
  it('accepts a frame on the page and trims the name', () => {
    expect(parseChart(good)).toEqual({ chart: { ...good, label: 'Diagram A' } })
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
  it('moves one corner and keeps the opposite one', () => {
    const r = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 }
    const m = moveCorner(r, 'br', { x: 0.7, y: 0.9 })
    expect(m.x).toBeCloseTo(0.2)
    expect(m.y).toBeCloseTo(0.2)
    expect(m.w).toBeCloseTo(0.5)
    expect(m.h).toBeCloseTo(0.7)
    const t = moveCorner(r, 'tl', { x: 0.1, y: 0.3 })
    expect(t.x + t.w).toBeCloseTo(0.6)
    expect(t.y).toBeCloseTo(0.3)
  })
  it('finds the nearest corner within the tolerance', () => {
    const r = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 }
    expect(cornerAt(r, { x: 0.61, y: 0.59 }, 0.03, 0.02)).toBe('br')
    expect(cornerAt(r, { x: 0.21, y: 0.2 }, 0.03, 0.02)).toBe('tl')
    expect(cornerAt(r, { x: 0.4, y: 0.4 }, 0.03, 0.02)).toBeNull()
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
