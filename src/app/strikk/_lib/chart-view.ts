// Where the chart view puts the chart on screen: its own zoom and pan, the start fitted to
// the width with the band a little below the middle, and the band kept at the same height
// on screen after + and −. Pure, so it can be tested without a phone.
import type { FrameRect } from './charts'
import { boundsOf, quadMap, rowHeight, uAtX, type Quad } from './chart-quad'

// The part of the page shown: the frame and a margin of about one row above and below and
// two rows on each side, so the row numbers right beside the chart show.
export const MARGIN_ROWS_Y = 1
export const MARGIN_ROWS_X = 2
// Where the band sits when the view opens, as a share of the height from the top.
export const BAND_AT = 0.6
export const MAX_SCALE = 8

export function chartRegion(quad: Quad, rows: number, page: { width: number; height: number }): FrameRect {
  const f = boundsOf(quad)
  const row = rowHeight(quad, rows)
  const my = row * MARGIN_ROWS_Y
  // The same length on the page across: a fraction of the height is height/width as much of the width.
  const mx = row * MARGIN_ROWS_X * (page.height / page.width)
  const x0 = Math.max(0, f.x - mx), x1 = Math.min(1, f.x + f.w + mx)
  const y0 = Math.max(0, f.y - my), y1 = Math.min(1, f.y + f.h + my)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

// vw × vh: the stage on screen, CSS px. cw × ch: the region laid out at the stage's width
// (scale 1 fits the width).
export interface Layout { vw: number; vh: number; cw: number; ch: number }

export function layoutFor(vw: number, vh: number, region: FrameRect, page: { width: number; height: number }): Layout {
  return layoutForRatio(vw, vh, (region.h * page.height) / (region.w * page.width))
}

// ratio: the content's height per width.
export function layoutForRatio(vw: number, vh: number, ratio: number): Layout {
  return { vw, vh, cw: vw, ch: vw * ratio }
}

// ---- The symbol key ----

// The margin around a piece of the key, in PDF points: small and fixed. chartRegion's margin
// comes from the row height and would be as high as the key itself.
export const LEGEND_MARGIN_PT = 6
// The gap between pieces of the key laid out one under the other, in PDF points.
export const LEGEND_GAP_PT = 8
// The key never takes more than this share of the height; the chart has the rest.
export const LEGEND_SHARE = 0.45

export function legendRegion(quad: Quad, page: { width: number; height: number }): FrameRect {
  const f = boundsOf(quad)
  const mx = LEGEND_MARGIN_PT / page.width, my = LEGEND_MARGIN_PT / page.height
  const x0 = Math.max(0, f.x - mx), x1 = Math.min(1, f.x + f.w + mx)
  const y0 = Math.max(0, f.y - my), y1 = Math.min(1, f.y + f.h + my)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

// Parts of pages laid out one under the other at the same size on the page, so the symbols of
// every piece are as big as each other, the widest piece filling the width. rects: where each
// sits, as fractions of the content; ratio: the content's height per width.
export function stackTiles(tiles: { region: FrameRect; page: { width: number; height: number } }[], gapPt = LEGEND_GAP_PT): { ratio: number; rects: FrameRect[] } {
  if (!tiles.length) return { ratio: 1, rects: [] }
  const pt = tiles.map(t => ({ w: t.region.w * t.page.width, h: t.region.h * t.page.height }))
  const width = Math.max(...pt.map(p => p.w))
  const height = pt.reduce((sum, p) => sum + p.h, 0) + gapPt * (pt.length - 1)
  let top = 0
  const rects = pt.map(p => {
    const r = { x: 0, y: top / height, w: p.w / width, h: p.h / height }
    top += p.h + gapPt
    return r
  })
  return { ratio: height / width, rects }
}

// The height of the key above the chart: what it needs at the width, at most LEGEND_SHARE.
export function legendPaneHeight(width: number, height: number, ratio: number): number {
  return Math.max(0, Math.min(width * ratio, height * LEGEND_SHARE))
}

// screen = content × scale + t
export interface View { scale: number; tx: number; ty: number }

// The content y of the middle of row k of n, at u along the row (0 left edge, 1 right).
// On a slanted frame a row is higher at one end, so where along it matters.
export function rowMiddle(quad: Quad, rows: number, row: number, u: number, region: FrameRect, l: Layout): number {
  const y = quadMap(quad)(u, 1 - (row - 0.5) / rows).y
  return ((y - region.y) / region.h) * l.ch
}

const wide = (l: Layout, scale: number) => l.cw * scale > l.vw + 0.5

// Where along row k the band is held still on screen. In the round, when the chart is wider
// than the screen, the right edge every row starts at (the view goes there), else the
// middle. Back and forth the view stays where it is, so the point of the row in the middle
// of the screen: there the band stays at its height also on a slanted frame.
export function holdAt(flat: boolean, l: Layout, v: View, quad: Quad, rows: number, row: number, region: FrameRect): number {
  if (!flat) return wide(l, v.scale) ? 1 : 0.5
  const x = region.x + ((l.vw / 2 - v.tx) / v.scale / l.cw) * region.w
  return uAtX(quad, 1 - (row - 0.5) / rows, x)
}

const minScale = (l: Layout) => Math.min(1, l.vh / l.ch) * 0.9

// Keeps some of the chart on the stage: an edge of the chart may come to KEEP from the far
// side of the stage, no further. Loose enough that the band can stay at its height on screen
// when it is on the first or last row.
const KEEP = 0.15

export function clampView(v: View, l: Layout): View {
  const scale = Math.min(MAX_SCALE, Math.max(minScale(l), v.scale))
  const axis = (t: number, size: number, stage: number) => Math.min(Math.max(t, stage * KEEP - size), stage * (1 - KEEP))
  return { scale, tx: axis(v.tx, l.cw * scale, l.vw), ty: axis(v.ty, l.ch * scale, l.vh) }
}

// Fitted to the width, the band at BAND_AT of the height; without a band, centred.
export function initialView(l: Layout, bandY: number | null): View {
  const ty = bandY === null ? (l.vh - l.ch) / 2 : l.vh * BAND_AT - bandY
  return clampView({ scale: 1, tx: 0, ty }, l)
}

// Pinch: scale by f around the point (cx, cy) on screen.
export function zoomAt(v: View, f: number, cx: number, cy: number, l: Layout): View {
  const scale = Math.min(MAX_SCALE, Math.max(minScale(l), v.scale * f))
  const k = scale / v.scale
  return clampView({ scale, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k }, l)
}

export function panBy(v: View, dx: number, dy: number, l: Layout): View {
  return clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }, l)
}

// After + or −: the zoom stays and the chart moves so the new band is where the old one was
// on screen. In the round, when the chart is wider than the screen, the view goes to the
// right edge the row starts at. Back and forth the next row starts where the last one
// ended, so the view does not move sideways.
export function viewAfterStep(v: View, l: Layout, fromY: number, toY: number, flat: boolean): View {
  const ty = v.ty + (fromY - toY) * v.scale
  const tx = !flat && wide(l, v.scale) ? l.vw - l.cw * v.scale : v.tx
  return clampView({ scale: v.scale, tx, ty }, l)
}

// The stage got another height (the key opened or closed above it): the zoom and the place
// sideways stay, and the band (top to bottom, content px) is moved up or down only as much
// as it takes to show, a little in from the edge.
const BAND_PAD = 12
export function keepBandVisible(v: View, l: Layout, top: number, bottom: number): View {
  const pad = Math.min(BAND_PAD, l.vh / 4)
  const y0 = top * v.scale + v.ty, y1 = bottom * v.scale + v.ty
  let ty = v.ty
  if (y1 - y0 > l.vh - 2 * pad || y0 < pad) ty += pad - y0
  else if (y1 > l.vh - pad) ty -= y1 - (l.vh - pad)
  return clampView({ ...v, ty }, l)
}

// The part of the region on screen, as fractions of the region (for the sharp canvas).
export function visibleRegion(v: View, l: Layout): FrameRect {
  const x0 = Math.max(0, -v.tx / (l.cw * v.scale)), y0 = Math.max(0, -v.ty / (l.ch * v.scale))
  const x1 = Math.min(1, (l.vw - v.tx) / (l.cw * v.scale)), y1 = Math.min(1, (l.vh - v.ty) / (l.ch * v.scale))
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}
