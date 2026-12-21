import { describe, it, expect } from 'vitest'
import {
  aboveQuad, belowQuad, boundsOf, isConvex, isRectQuad, moveQuadCorner, parseQuad, quadCornerAt, quadFromRect, quadMap, quadOk,
  rowHeight, rowLines, rowQuad, uAtX, type Pt, type Quad,
} from './chart-quad'
import { rowBand } from './chart-rows'

const rect = { x: 0.2, y: 0.3, w: 0.4, h: 0.24 }
const close = (a: Pt, b: Pt) => {
  expect(a.x).toBeCloseTo(b.x, 9)
  expect(a.y).toBeCloseTo(b.y, 9)
}

// A flat 30 × 24 grid seen in perspective and turned: a 3 × 3 projective matrix applied to
// grid coordinates, written out here apart from quadMap.
const H = [[0.0105, -0.0012, 0.21], [0.0016, 0.0098, 0.3], [0.0009, 0.0011, 1]]
const project = (gx: number, gy: number): Pt => {
  const w = H[2][0] * gx + H[2][1] * gy + H[2][2]
  return { x: (H[0][0] * gx + H[0][1] * gy + H[0][2]) / w, y: (H[1][0] * gx + H[1][1] * gy + H[1][2]) / w }
}
const COLS = 30, ROWS = 24
const photo: Quad = [project(0, 0), project(COLS, 0), project(COLS, ROWS), project(0, ROWS)]

describe('quadMap', () => {
  it('maps the unit square onto the four corners', () => {
    const m = quadMap(photo)
    close(m(0, 0), photo[0]); close(m(1, 0), photo[1]); close(m(1, 1), photo[2]); close(m(0, 1), photo[3])
  })

  it('splits a rectangle evenly, like rowBand', () => {
    const q = quadFromRect(rect)
    for (const row of [1, 5, 12]) {
      const b = rowBand(rect, 12, row)
      const r = rowQuad(q, 12, row)
      close(r[0], { x: b.x, y: b.y }); close(r[2], { x: b.x + b.w, y: b.y + b.h })
    }
  })

  it('puts the row lines on the grid lines of a photographed grid', () => {
    const lines = rowLines(photo, ROWS)
    expect(lines).toHaveLength(ROWS - 1)
    lines.forEach(([l, r], i) => {
      close(l, project(0, i + 1))
      close(r, project(COLS, i + 1))
    })
    // Row 1 is the bottom row of the grid.
    const r1 = rowQuad(photo, ROWS, 1)
    close(r1[3], project(0, ROWS)); close(r1[1], project(COLS, ROWS - 1))
  })

  it('gives the rows below a row, and nothing below row 1', () => {
    expect(belowQuad(photo, ROWS, 1)).toBeNull()
    const b = belowQuad(photo, ROWS, 5)!
    close(b[0], project(0, ROWS - 4)); close(b[2], project(COLS, ROWS))
  })
})

describe('frame checks', () => {
  it('tells a rectangle from a slanted frame', () => {
    expect(isRectQuad(quadFromRect(rect))).toBe(true)
    expect(isRectQuad(photo)).toBe(false)
    expect(boundsOf(quadFromRect(rect))).toEqual({ x: 0.2, y: 0.3, w: expect.closeTo(0.4), h: expect.closeTo(0.24) })
  })

  it('takes a frame clockwise and not folded', () => {
    expect(isConvex(photo)).toBe(true)
    const q = quadFromRect(rect)
    expect(isConvex([q[0], q[2], q[1], q[3]])).toBe(false)
    expect(isConvex([q[3], q[2], q[1], q[0]])).toBe(false)
    expect(quadOk(photo)).toBe(true)
    expect(quadOk(quadFromRect({ x: 0.2, y: 0.2, w: 0.005, h: 0.3 }))).toBe(false)
  })

  it('parses a stored quad', () => {
    expect(parseQuad(JSON.parse(JSON.stringify(photo)))).toEqual(photo)
    expect(parseQuad(null)).toBeNull()
    expect(parseQuad([{ x: 0, y: 0 }])).toBeNull()
    expect(parseQuad(photo.map(p => ({ ...p, x: String(p.x) })))).toBeNull()
    expect(parseQuad(photo.map(p => ({ x: p.x + 1, y: p.y })))).toBeNull()
  })
})

describe('moving a corner', () => {
  const q = quadFromRect(rect)

  it('moves one corner on its own', () => {
    const m = moveQuadCorner(q, 2, { x: 0.65, y: 0.6 }, 0.001, 0.001)
    expect(m[2]).toEqual({ x: 0.65, y: 0.6 })
    expect(m.slice(0, 2)).toEqual(q.slice(0, 2))
    expect(m[3]).toEqual(q[3])
  })

  it('lines up with the corner above and beside within the snap distance', () => {
    const m = moveQuadCorner(q, 2, { x: 0.603, y: 0.538 }, 0.005, 0.005)
    expect(m[2]).toEqual({ x: q[1].x, y: q[3].y })
    expect(isRectQuad(m)).toBe(true)
    const tl = moveQuadCorner(q, 0, { x: 0.196, y: 0.31 }, 0.005, 0.005)
    expect(tl[0]).toEqual({ x: q[3].x, y: 0.31 })
  })

  it('keeps the corner on the page', () => {
    expect(moveQuadCorner(q, 1, { x: 1.2, y: -0.1 }, 0, 0)[1]).toEqual({ x: 1, y: 0 })
  })

  it('finds the corner nearest the finger', () => {
    expect(quadCornerAt(photo, { x: photo[2].x + 0.01, y: photo[2].y }, 0.03, 0.02)).toBe(2)
    expect(quadCornerAt(q, { x: 0.4, y: 0.4 }, 0.03, 0.02)).toBeNull()
  })
})

describe('aboveQuad, uAtX and rowHeight', () => {
  const q = quadFromRect(rect)
  it('takes the rows above a row, none above the top row', () => {
    // Row 3 of 12 from the bottom: rows 4–12 above it, the top 9/12 of the frame.
    const a = aboveQuad(q, 12, 3)!
    close(a[0], { x: rect.x, y: rect.y })
    close(a[2], { x: rect.x + rect.w, y: rect.y + (rect.h * 9) / 12 })
    expect(aboveQuad(q, 12, 12)).toBeNull()
  })

  it('finds where along a row a page x is, held to the frame', () => {
    expect(uAtX(q, 0.5, rect.x + rect.w * 0.3)).toBeCloseTo(0.3, 9)
    expect(uAtX(q, 0.5, 0)).toBe(0)
    expect(uAtX(q, 0.5, 1)).toBe(1)
    // On the photographed grid: column 12 of 30 at grid row 6.
    const p = project(12, 6)
    expect(uAtX(photo, 6 / ROWS, p.x)).toBeCloseTo(12 / COLS, 6)
  })

  it('measures a row on the sides of the frame', () => {
    expect(rowHeight(q, 12)).toBeCloseTo(rect.h / 12, 12)
    const slant: Quad = [{ x: 0.2, y: 0.3 }, { x: 0.8, y: 0.36 }, { x: 0.8, y: 0.66 }, { x: 0.2, y: 0.6 }]
    expect(rowHeight(slant, 10)).toBeCloseTo(0.03, 12)
  })
})
