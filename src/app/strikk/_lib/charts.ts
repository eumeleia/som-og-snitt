// Strikk › Prosjekter › Diagrammer: frames marked around a chart in the recipe's PDF
// (strikk_chart, migration 040). Pure; shared by the charts route and the project view.
import type { ChartLink } from './markup-ops'

export type { ChartLink }

// x, y, w and h are fractions of the page (0–1), like the size marks.
export interface FrameRect { x: number; y: number; w: number; h: number }

export interface ChartFrame extends FrameRect {
  id: string
  oppskrift_id: string
  label: string
  page: number
  rows: number
  pdf_sha256: string
  sort_order: number
}

export const CHART_SELECT = 'id, oppskrift_id, label, page, x, y, w, h, rows, pdf_sha256, sort_order'
export const MAX_ROWS = 999
// Smallest frame side, as a fraction of the page width or height.
export const MIN_SIDE = 0.01

export const MIGRATION_040 = 'Diagrammer krever migrering 040 (supabase/migrations/040_strikk_chart.sql).'

// Postgres «column does not exist» and PostgREST «table not in the schema cache», which is
// what Supabase answers before migration 040 has run (checked against the database).
export function chartSchemaMissing(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === '42P01' || error?.code === 'PGRST205'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA = /^[0-9a-f]{64}$/

export type ChartInput = Omit<ChartFrame, 'oppskrift_id' | 'sort_order'>

// The body of a POST to the charts route.
export function parseChart(body: unknown): { chart: ChartInput } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const num = (k: string) => (typeof b[k] === 'number' && Number.isFinite(b[k]) ? b[k] as number : NaN)
  if (typeof b.id !== 'string' || !UUID.test(b.id)) return { error: 'Ugyldig id' }
  const label = typeof b.label === 'string' ? b.label.trim() : ''
  if (!label || label.length > 80) return { error: 'Diagrammet må ha et navn' }
  const page = num('page')
  if (!Number.isInteger(page) || page < 1) return { error: 'Ugyldig side' }
  const rows = num('rows')
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_ROWS) return { error: `Antall rader må være mellom 1 og ${MAX_ROWS}` }
  const [x, y, w, h] = ['x', 'y', 'w', 'h'].map(num)
  const e = 1e-6
  if ([x, y, w, h].some(v => !(v >= 0 && v <= 1)) || w < MIN_SIDE - e || h < MIN_SIDE - e || x + w > 1 + e || y + h > 1 + e) {
    return { error: 'Rammen må ligge innenfor siden' }
  }
  if (typeof b.pdf_sha256 !== 'string' || !SHA.test(b.pdf_sha256)) return { error: 'Mangler sjekksum for PDF-en' }
  return { chart: { id: b.id, label, page, x, y, w, h, rows, pdf_sha256: b.pdf_sha256 } }
}

// «Diagram A», B, C … Z, AA, AB …: the first letter name not in use.
export function nextLabel(used: string[]): string {
  const taken = new Set(used.map(l => l.trim().toLowerCase()))
  for (let i = 0; ; i++) {
    let n = i
    let letters = ''
    do { letters = String.fromCharCode(65 + (n % 26)) + letters; n = Math.floor(n / 26) - 1 } while (n >= 0)
    const label = `Diagram ${letters}`
    if (!taken.has(label.toLowerCase())) return label
  }
}

const clamp = (v: number) => Math.min(1, Math.max(0, v))

// The frame between two points of a drag, in either direction, kept on the page.
export function frameFromDrag(a: { x: number; y: number }, b: { x: number; y: number }): FrameRect {
  const x0 = clamp(Math.min(a.x, b.x)), x1 = clamp(Math.max(a.x, b.x))
  const y0 = clamp(Math.min(a.y, b.y)), y1 = clamp(Math.max(a.y, b.y))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export type Corner = 'tl' | 'tr' | 'bl' | 'br'

// The corner opposite the one being dragged stays where it is.
export function moveCorner(r: FrameRect, corner: Corner, p: { x: number; y: number }): FrameRect {
  const fixed = {
    x: corner === 'tl' || corner === 'bl' ? r.x + r.w : r.x,
    y: corner === 'tl' || corner === 'tr' ? r.y + r.h : r.y,
  }
  return frameFromDrag(fixed, p)
}

// The corner within tx (fraction of page width) and ty (of page height) of p, nearest first.
export function cornerAt(r: FrameRect, p: { x: number; y: number }, tx: number, ty: number): Corner | null {
  const corners: [Corner, number, number][] = [
    ['tl', r.x, r.y], ['tr', r.x + r.w, r.y], ['bl', r.x, r.y + r.h], ['br', r.x + r.w, r.y + r.h],
  ]
  let best: Corner | null = null
  let bestD = Infinity
  for (const [c, cx, cy] of corners) {
    const dx = Math.abs(p.x - cx) / tx, dy = Math.abs(p.y - cy) / ty
    if (dx > 1 || dy > 1) continue
    const d = Math.hypot(dx, dy)
    if (d < bestD) { bestD = d; best = c }
  }
  return best
}

export const bigEnough = (r: FrameRect) => r.w >= MIN_SIDE && r.h >= MIN_SIDE

export function sortCharts<T extends Pick<ChartFrame, 'sort_order' | 'page' | 'y'>>(list: T[]): T[] {
  return [...list].sort((a, b) => a.sort_order - b.sort_order || a.page - b.page || a.y - b.y)
}
