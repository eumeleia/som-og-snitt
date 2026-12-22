import { describe, it, expect } from 'vitest'
import { BAND_AT, LEGEND_MARGIN_PT, chartRegion, holdAt, initialView, keepBandVisible, layoutFor, legendPaneHeight, legendRegion, panBy, rowMiddle, stackTiles, viewAfterStep, visibleRegion, zoomAt, type View } from './chart-view'
import { rowBand } from './chart-rows'
import { quadFromRect, type Quad } from './chart-quad'

const page = { width: 595, height: 842 }
const frame = { x: 0.2, y: 0.3, w: 0.6, h: 0.3 }
const quad = quadFromRect(frame)
const region = chartRegion(quad, 24, page)
const l = layoutFor(390, 600, region, page)
const middle = (row: number) => rowMiddle(quad, 24, row, 0.5, region, l)
const screenY = (v: { scale: number; ty: number }, y: number) => y * v.scale + v.ty

describe('chartRegion', () => {
  it('takes about one row above and below and two rows on each side, the same length on the page', () => {
    const row = 0.3 / 24
    expect(region.y).toBeCloseTo(frame.y - row, 9)
    expect(region.y + region.h).toBeCloseTo(frame.y + frame.h + row, 9)
    // Two rows of height, in pt, beside the frame on either side.
    expect((frame.x - region.x) * page.width).toBeCloseTo(2 * row * page.height, 6)
    expect((region.x + region.w - frame.x - frame.w) * page.width).toBeCloseTo(2 * row * page.height, 6)
  })
  it('measures the rows on the sides of a slanted frame, not the box around it', () => {
    const slant: Quad = [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.36 }, { x: 0.8, y: 0.66 }, { x: 0.2, y: 0.6 }]
    expect(chartRegion(slant, 24, page).y).toBeCloseTo(0.3 - 0.3 / 24, 9)
  })
  it('stays inside the page', () => {
    expect(chartRegion(quadFromRect({ x: 0, y: 0, w: 1, h: 1 }), 10, page)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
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
  it('in the round holds the band at the right edge when the chart is wider than the screen, else the middle', () => {
    const at = (scale: number) => holdAt(false, l, { scale, tx: 0, ty: 0 }, quad, 24, 5, region)
    expect(at(1)).toBe(0.5)
    expect(at(3)).toBe(1)
  })
  it('back and forth holds the band at the point of the row in the middle of the screen', () => {
    const v: View = { scale: 3, tx: -500, ty: 0 }
    const pageX = region.x + ((l.vw / 2 - v.tx) / v.scale / l.cw) * region.w
    expect(holdAt(true, l, v, quad, 24, 5, region)).toBeCloseTo((pageX - frame.x) / frame.w, 6)
    // Off the chart it is held at the end nearest the middle of the screen.
    expect(holdAt(true, l, { scale: 3, tx: 150, ty: 0 }, quad, 24, 5, region)).toBe(0)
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
    const after = viewAfterStep(v, l, middle(5), middle(6), false)
    expect(after.scale).toBeCloseTo(v.scale)
    expect(screenY(after, middle(6))).toBeCloseTo(before)
  })

  it('goes to the right edge in the round when zoomed in', () => {
    const v = zoomAt(initialView(l, middle(5)), 3, 200, 300, l)
    const right = viewAfterStep(v, l, middle(5), middle(6), false)
    expect(right.tx + l.cw * right.scale).toBeCloseTo(l.vw)
  })

  it('back and forth stands still sideways and keeps the band at its height on a slanted frame', () => {
    // A parallelogram: the right side 0.06 lower. The middle of row k at page x is then
    // found by straight lines, apart from the code under test.
    const slant: Quad = [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.36 }, { x: 0.8, y: 0.66 }, { x: 0.2, y: 0.6 }]
    const r = chartRegion(slant, 24, page)
    const lay = layoutFor(390, 600, r, page)
    const pageYAt = (row: number, x: number) => 0.3 + ((x - 0.2) / 0.6) * 0.06 + (1 - (row - 0.5) / 24) * 0.3
    const onScreen = (v: View, row: number) => {
      const x = r.x + ((lay.vw / 2 - v.tx) / v.scale / lay.cw) * r.w
      return ((pageYAt(row, x) - r.y) / r.h) * lay.ch * v.scale + v.ty
    }
    const bandY = (row: number, v: View) => rowMiddle(slant, 24, row, holdAt(true, lay, v, slant, 24, row, r), r, lay)
    // Zoomed in around a point left of the middle, so the middle of the screen is not the middle of the row.
    const v = zoomAt(initialView(lay, bandY(5, { scale: 1, tx: 0, ty: 0 })), 3, 120, 300, lay)
    const plus = viewAfterStep(v, lay, bandY(5, v), bandY(6, v), true)
    expect(plus.tx).toBe(v.tx)
    expect(onScreen(plus, 6)).toBeCloseTo(onScreen(v, 5), 6)
    const minus = viewAfterStep(plus, lay, bandY(6, plus), bandY(5, plus), true)
    expect(minus.tx).toBe(v.tx)
    expect(onScreen(minus, 5)).toBeCloseTo(onScreen(plus, 6), 6)
  })

  it('leaves the sideways place alone when the chart fits the width', () => {
    const v = initialView(l, middle(5))
    expect(viewAfterStep(v, l, middle(5), middle(6), false).tx).toBe(v.tx)
  })

  it('keeps the band in place on the top row and when the chart starts again at row 1', () => {
    const v = zoomAt(initialView(l, middle(23)), 2, 200, 300, l)
    const top = viewAfterStep(v, l, middle(23), middle(24), false)
    expect(screenY(top, middle(24))).toBeCloseTo(screenY(v, middle(23)))
    const again = viewAfterStep(top, l, middle(24), middle(1), false)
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

describe('the symbol key', () => {
  it('takes a small fixed margin around a piece, not one from the row height', () => {
    const r = legendRegion(quadFromRect({ x: 0.1, y: 0.5, w: 0.8, h: 0.1 }), page)
    expect((0.1 - r.x) * page.width).toBeCloseTo(LEGEND_MARGIN_PT, 6)
    expect((0.5 - r.y) * page.height).toBeCloseTo(LEGEND_MARGIN_PT, 6)
    expect((r.y + r.h - 0.6) * page.height).toBeCloseTo(LEGEND_MARGIN_PT, 6)
    // A key of one row: chartRegion would add its whole height above and below.
    expect(r.h).toBeLessThan(chartRegion(quadFromRect({ x: 0.1, y: 0.5, w: 0.8, h: 0.1 }), 1, page).h)
    expect(legendRegion(quadFromRect({ x: 0, y: 0, w: 1, h: 1 }), page)).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
  it('lays pieces one under the other at the same size on the page', () => {
    const a = { region: { x: 0, y: 0, w: 0.5, h: 0.1 }, page }
    const b = { region: { x: 0, y: 0, w: 0.25, h: 0.1 }, page }
    const { ratio, rects } = stackTiles([a, b], 8)
    const h = 0.1 * page.height
    expect(ratio).toBeCloseTo((2 * h + 8) / (0.5 * page.width), 9)
    expect(rects[0]).toMatchObject({ x: 0, y: 0, w: 1 })
    expect(rects[1].w).toBeCloseTo(0.5, 9)
    expect(rects[1].y).toBeCloseTo((h + 8) / (2 * h + 8), 9)
    expect(rects[0].h).toBeCloseTo(rects[1].h, 9)
  })
  it('gives the key what it needs at the width, at most 45 % of the height', () => {
    expect(legendPaneHeight(390, 700, 0.2)).toBeCloseTo(78, 9)
    expect(legendPaneHeight(390, 700, 2)).toBeCloseTo(315, 9)
  })
})

describe('keepBandVisible', () => {
  const zoomed: View = { scale: 3, tx: -400, ty: -900 }
  const band = (row: number) => {
    const half = (l.ch * (0.3 / 24) / region.h) / 2
    return [middle(row) - half, middle(row) + half] as const
  }
  it('keeps the zoom and the place sideways, and the band where it was when it shows', () => {
    const [t, b] = band(12)
    const v = { ...zoomed, ty: 300 - t * 3 }
    const after = keepBandVisible(v, { ...l, vh: 400 }, t, b)
    expect(after).toEqual(v)
  })
  it('moves the band up only as much as it takes to show when the stage gets lower', () => {
    const [t, b] = band(12)
    const v = { ...zoomed, ty: 550 - t * 3 }
    const low = { ...l, vh: 360 }
    const after = keepBandVisible(v, low, t, b)
    expect(after.scale).toBe(3)
    expect(after.tx).toBe(v.tx)
    expect(screenY(after, b)).toBeCloseTo(360 - 12, 6)
  })
  it('moves the band down when it is above the stage', () => {
    const [t, b] = band(3)
    const v = { ...zoomed, ty: -20 - t * 3 }
    const after = keepBandVisible(v, l, t, b)
    expect(screenY(after, t)).toBeCloseTo(12, 6)
  })
})
