// A chart frame with four free corners (strikk_chart.quad, migration 041), for a chart
// photographed a little askew. Rows are laid out by the projective map from the unit square
// to the four corners: that is how a flat grid looks in a photo taken at an angle, so the
// rows far from the camera come out a little lower. For a rectangle it is the even split.
// Pure; page fractions 0–1 like FrameRect.
import type { FrameRect } from './charts'

export interface Pt { x: number; y: number }
// Top left, top right, bottom right, bottom left.
export type Quad = [Pt, Pt, Pt, Pt]

// Smallest side of the box around a frame, as a fraction of the page.
export const MIN_SIDE = 0.01

export function quadFromRect(r: FrameRect): Quad {
  return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }]
}

export function boundsOf(q: Quad): FrameRect {
  const xs = q.map(p => p.x), ys = q.map(p => p.y)
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

// Straight sides along the page: such a frame is saved as x/y/w/h alone.
export function isRectQuad(q: Quad): boolean {
  const e = 1e-9
  return Math.abs(q[0].x - q[3].x) < e && Math.abs(q[1].x - q[2].x) < e
    && Math.abs(q[0].y - q[1].y) < e && Math.abs(q[3].y - q[2].y) < e
}

// (u, v) in the unit square → the page; u = 0 left, 1 right; v = 0 top, 1 bottom.
export function quadMap(q: Quad): (u: number, v: number) => Pt {
  const [p0, p1, p2, p3] = q
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dx3 = p0.x - p1.x + p2.x - p3.x
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, dy3 = p0.y - p1.y + p2.y - p3.y
  const den = dx1 * dy2 - dx2 * dy1
  const g = den ? (dx3 * dy2 - dx2 * dy3) / den : 0
  const h = den ? (dx1 * dy3 - dx3 * dy1) / den : 0
  const a = p1.x - p0.x + g * p1.x, b = p3.x - p0.x + h * p3.x
  const d = p1.y - p0.y + g * p1.y, e = p3.y - p0.y + h * p3.y
  return (u, v) => {
    const w = g * u + h * v + 1
    return { x: (a * u + b * v + p0.x) / w, y: (d * u + e * v + p0.y) / w }
  }
}

// The part of the frame between v0 (upper) and v1 (lower).
function strip(q: Quad, v0: number, v1: number): Quad {
  const m = quadMap(q)
  return [m(0, v0), m(1, v0), m(1, v1), m(0, v1)]
}

// Row k of n; row 1 is at the bottom.
export function rowQuad(q: Quad, rows: number, row: number): Quad {
  return strip(q, 1 - row / rows, 1 - (row - 1) / rows)
}

// The rows below row k (already knitted); for k = 1 nothing.
export function belowQuad(q: Quad, rows: number, row: number): Quad | null {
  return row > 1 ? strip(q, 1 - (row - 1) / rows, 1) : null
}

// The rows above row k (not knitted yet); for the top row nothing.
export function aboveQuad(q: Quad, rows: number, row: number): Quad | null {
  return row < rows ? strip(q, 0, 1 - row / rows) : null
}

// Where along the line v of the frame (u 0 left, 1 right) the page x is x, held to the
// frame. The map keeps the order of points along a line, so x only grows with u.
export function uAtX(q: Quad, v: number, x: number): number {
  const m = quadMap(q)
  if (x <= m(0, v).x) return 0
  if (x >= m(1, v).x) return 1
  let lo = 0, hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (m(mid, v).x < x) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

// The mean height of one row, as a fraction of the page height: the mean of the left and
// right sides, since the box around a slanted frame is taller than its rows.
export function rowHeight(q: Quad, rows: number): number {
  return ((q[3].y - q[0].y) + (q[2].y - q[1].y)) / 2 / Math.max(1, rows)
}

// The lines between the rows, top to bottom.
export function rowLines(q: Quad, rows: number): [Pt, Pt][] {
  const m = quadMap(q)
  return Array.from({ length: Math.max(0, rows - 1) }, (_, i) => {
    const v = (i + 1) / rows
    return [m(0, v), m(1, v)] as [Pt, Pt]
  })
}

// Corners clockwise on screen (y down) and no side folded back: a frame the map can use.
export function isConvex(q: Quad): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4]
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false
  }
  return true
}

export function quadOk(q: Quad): boolean {
  const r = boundsOf(q)
  return q.every(p => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) && isConvex(q) && r.w >= MIN_SIDE && r.h >= MIN_SIDE
}

// A quad as stored (jsonb), or null when it is missing or not a usable frame.
export function parseQuad(v: unknown): Quad | null {
  if (!Array.isArray(v) || v.length !== 4) return null
  const q: Pt[] = []
  for (const p of v) {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    if (typeof o.x !== 'number' || typeof o.y !== 'number' || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return null
    q.push({ x: o.x, y: o.y })
  }
  return quadOk(q as Quad) ? q as Quad : null
}

// The corner within tx (fraction of page width) and ty (of page height) of p, nearest first.
export function quadCornerAt(q: Quad, p: Pt, tx: number, ty: number): number | null {
  let best: number | null = null
  let bestD = Infinity
  q.forEach((c, i) => {
    const dx = Math.abs(p.x - c.x) / tx, dy = Math.abs(p.y - c.y) / ty
    if (dx > 1 || dy > 1) return
    const d = Math.hypot(dx, dy)
    if (d < bestD) { bestD = d; best = i }
  })
  return best
}

// The corner above or below, and the one beside.
const VERTICAL = [3, 2, 1, 0]
const HORIZONTAL = [1, 0, 3, 2]
const clamp = (v: number) => Math.min(1, Math.max(0, v))

// Corner i moved to p. Within snapX/snapY (page fractions, from a few screen px) of the
// corner above/below or beside, it lines up with it, so a digital chart keeps straight sides.
// Zoomed in, the same screen px are a smaller part of the page, so a slight slant can be
// followed.
export function moveQuadCorner(q: Quad, i: number, p: Pt, snapX: number, snapY: number): Quad {
  let x = clamp(p.x), y = clamp(p.y)
  const v = q[VERTICAL[i]], h = q[HORIZONTAL[i]]
  if (Math.abs(x - v.x) <= snapX) x = v.x
  if (Math.abs(y - h.y) <= snapY) y = h.y
  const next = [...q] as Quad
  next[i] = { x, y }
  return next
}

// An SVG points attribute, to 1/100 of the drawing's unit.
const r2 = (v: number) => Math.round(v * 100) / 100
export const pointsAttr = (q: Pt[], X: (v: number) => number, Y: (v: number) => number) =>
  q.map(p => `${r2(X(p.x))},${r2(Y(p.y))}`).join(' ')

// An SVG path of closed shapes, one sub-path each.
export const pathAttr = (shapes: Pt[][], X: (v: number) => number, Y: (v: number) => number) =>
  shapes.map(q => `M${pointsAttr(q, X, Y).replace(/ /g, ' L')} Z`).join(' ')
