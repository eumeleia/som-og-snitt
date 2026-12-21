import { describe, it, expect } from 'vitest'
import { BAND_AT, chartRegion, holdAt, initialView, layoutFor, panBy, rowMiddle, viewAfterStep, visibleRegion, zoomAt } from './chart-view'
import { rowBand } from './chart-rows'
import { quadFromRect, type Quad } from './chart-quad'

const page = { width: 595, height: 842 }
const frame = { x: 0.2, y: 0.3, w: 0.6, h: 0.3 }
const region = chartRegion(frame)
const l = layoutFor(390, 600, region, page)
const middle = (row: number) => rowMiddle(quadFromRect(frame), 24, row, 0.5, region, l)
const screenY = (v: { scale: number; ty: number }, y: number) => y * v.scale + v.ty

describe('chartRegion', () => {
  it('takes the frame with a margin for the row numbers, inside the page', () => {
    expect(region.x).toBeCloseTo(0.14)
    expect(region.w).toBeCloseTo(0.72)
    expect(chartRegion({ x: 0, y: 0, w: 1, h: 1 })).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('rowMiddle and holdAt', () => {
  it('is the middle of the row band for a straight frame', () => {
    const b = rowBand(frame, 24, 5)
    expect(middle(5)).toBeCloseTo(((b.y + b.h / 2 - region.y) / region.h) * l.ch)
  })
  it('follows a slanted row to the end it is held at', () => {
    // The right side 0.06 lower than the left: row 1 is lower at the right end.
    const slant: Quad = [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.36 }, { x: 0.8, y: 0.66 }, { x: 0.2, y: 0.6 }]
    const y = (u: number) => rowMiddle(slant, 24, 1, u, region, l)
    expect(y(1) - y(0)).toBeCloseTo((0.06 / region.h) * l.ch)
    expect(y(0.5)).toBeCloseTo((y(0) + y(1)) / 2)
  })
  it('holds the band at the edge the row starts at when the chart is wider than the screen', () => {
    expect(holdAt('right', l, 1)).toBe(0.5)
    expect(holdAt('right', l, 3)).toBe(1)
    expect(holdAt('left', l, 3)).toBe(0)
  })
})

describe('initialView', () => {
  it('fits the width with the band a little below the middle', () => {
    const v = initialView(l, middle(5))
    expect(v.scale).toBe(1)
    expect(v.tx).toBe(0)
    expect(screenY(v, middle(5))).toBeCloseTo(l.vh * BAND_AT)
  })
})

describe('viewAfterStep', () => {
  it('keeps the zoom and the band at the same height on screen, one row higher in the chart', () => {
    let v = initialView(l, middle(5))
    v = zoomAt(v, 3, 200, 300, l)
    const before = screenY(v, middle(5))
    const after = viewAfterStep(v, l, middle(5), middle(6), 'right')
    expect(after.scale).toBeCloseTo(v.scale)
    expect(screenY(after, middle(6))).toBeCloseTo(before)
  })

  it('goes to the right edge in the round, and to the left on even rows back and forth, when zoomed in', () => {
    const v = zoomAt(initialView(l, middle(5)), 3, 200, 300, l)
    const right = viewAfterStep(v, l, middle(5), middle(6), 'right')
    expect(right.tx + l.cw * right.scale).toBeCloseTo(l.vw)
    const left = viewAfterStep(v, l, middle(5), middle(6), 'left')
    expect(left.tx).toBeCloseTo(0)
  })

  it('leaves the sideways place alone when the chart fits the width', () => {
    const v = initialView(l, middle(5))
    expect(viewAfterStep(v, l, middle(5), middle(6), 'left').tx).toBe(v.tx)
  })

  it('keeps the band in place on the top row and when the chart starts again at row 1', () => {
    const v = zoomAt(initialView(l, middle(23)), 2, 200, 300, l)
    const top = viewAfterStep(v, l, middle(23), middle(24), 'right')
    expect(screenY(top, middle(24))).toBeCloseTo(screenY(v, middle(23)))
    const again = viewAfterStep(top, l, middle(24), middle(1), 'right')
    expect(screenY(again, middle(1))).toBeCloseTo(screenY(top, middle(24)))
  })
})

describe('zoom and pan', () => {
  it('zooms around the fingers', () => {
    const v = initialView(l, middle(5))
    const z = zoomAt(v, 2, 100, 250, l)
    // The point under the fingers stays under them.
    expect((100 - z.tx) / z.scale).toBeCloseTo((100 - v.tx) / v.scale)
    expect((250 - z.ty) / z.scale).toBeCloseTo((250 - v.ty) / v.scale)
  })

  it('cannot pan the chart off the screen', () => {
    const v = panBy(initialView(l, middle(5)), 5000, 0, l)
    expect(v.tx).toBeLessThan(l.vw)
  })

  it('knows the part on screen', () => {
    const v = zoomAt(initialView(l, null), 2, 0, 0, l)
    const r = visibleRegion(v, l)
    expect(r.w).toBeCloseTo(0.5)
  })
})
