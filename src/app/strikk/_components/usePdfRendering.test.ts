import { describe, expect, it } from 'vitest'
import { cappedScale, coversRect, growRect } from './usePdfRendering'

const A4 = { width: 595.32, height: 841.92 }

describe('growRect', () => {
  it('adds the margin on every side and stays inside the page', () => {
    expect(growRect({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, 0.5)).toEqual({ x: 0.30000000000000004, y: 0.30000000000000004, w: 0.4, h: 0.4 })
    const r = growRect({ x: 0, y: 0.9, w: 0.3, h: 0.1 }, 0.5)
    expect(r.x).toBe(0)
    expect(r.y + r.h).toBeLessThanOrEqual(1)
  })
})

describe('coversRect', () => {
  it('is true only when the second rect lies inside the first', () => {
    expect(coversRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, { x: 0.2, y: 0.2, w: 0.3, h: 0.3 })).toBe(true)
    expect(coversRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.2, w: 0.3, h: 0.3 })).toBe(false)
  })
})

describe('cappedScale', () => {
  it('keeps the scale when the canvas fits and lowers it to the cap when not', () => {
    const full = { x: 0, y: 0, w: 1, h: 1 }
    expect(cappedScale(1, A4, full, 4_000_000)).toBe(1)
    // A whole A4 page at 3× zoom on a 3× iPhone (390 CSS px wide): ~17 MP, capped to 12.
    const s = cappedScale((390 / A4.width) * 3 * 3, A4, full, 12_000_000)
    expect(Math.round(A4.width * s * A4.height * s)).toBeLessThanOrEqual(12_000_000)
    expect(Math.round(A4.width * s * A4.height * s)).toBeGreaterThan(11_990_000)
  })
})
