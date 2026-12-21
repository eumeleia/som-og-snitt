// Strikk › Prosjekter › Diagrammer: frames marked around a chart in the recipe's PDF
// (strikk_chart, migration 040). Pure; shared by the charts route and the project view.
import type { ChartLink } from './markup-ops'
import { MIN_SIDE, boundsOf, parseQuad, quadFromRect, type Quad } from './chart-quad'

export type { ChartLink }
export { MIN_SIDE }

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
  // Four free corners (migration 041); null or missing: the rectangle x/y/w/h. When set,
  // x/y/w/h is the box around it.
  quad?: Quad | null
  // Migration 042: who marked it ('manual' in the app, 'claude' by scripts/strikk/charts.mjs),
  // what is unclear about it («Trenger deg»), and what the recipe says about it.
  source?: ChartSource
  review?: string | null
  note?: string | null
}

export type ChartSource = 'manual' | 'claude'

export const MAX_ROWS = 999

export const MIGRATION_040 = 'Diagrammer krever migrering 040 (supabase/migrations/040_strikk_chart.sql).'
export const MIGRATION_041 = 'Skrå rammer krever migrering 041 (supabase/migrations/041_strikk_chart_quad.sql).'
export const MIGRATION_042 = 'Diagrammer fra Claude Code krever migrering 042 (supabase/migrations/042_strikk_chart_source.sql).'

export const chartQuad = (c: FrameRect & { quad?: Quad | null }): Quad => c.quad ?? quadFromRect(c)

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

// A row of strikk_chart, read with select('*') so it works before and after migrations 041
// and 042. Before 042 every chart is Maria's own.
export function chartFromRow(r: Record<string, unknown>): ChartFrame {
  return {
    id: r.id as string, oppskrift_id: r.oppskrift_id as string, label: r.label as string, page: r.page as number,
    x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number, rows: r.rows as number,
    pdf_sha256: r.pdf_sha256 as string, sort_order: r.sort_order as number, quad: parseQuad(r.quad),
    source: r.source === 'claude' ? 'claude' : 'manual', review: text(r.review), note: text(r.note),
  }
}

// Postgres «column does not exist» and PostgREST «table not in the schema cache», which is
// what Supabase answers before migration 040 has run (checked against the database).
export function chartSchemaMissing(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === '42P01' || error?.code === 'PGRST205'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA = /^[0-9a-f]{64}$/

export type ChartInput = Omit<ChartFrame, 'oppskrift_id' | 'sort_order' | 'source' | 'review' | 'note'>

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
  let quad: Quad | null = null
  if (b.quad !== undefined && b.quad !== null) {
    quad = parseQuad(b.quad)
    if (!quad) return { error: 'Rammen må ha fire hjørner innenfor siden, uten å krysse seg selv' }
    const box = boundsOf(quad)
    if (Math.abs(box.x - x) > e || Math.abs(box.y - y) > e || Math.abs(box.w - w) > e || Math.abs(box.h - h) > e) {
      return { error: 'Rammens boks stemmer ikke med hjørnene' }
    }
  }
  return { chart: { id: b.id, label, page, x, y, w, h, rows, pdf_sha256: b.pdf_sha256, quad } }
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

export function sortCharts<T extends Pick<ChartFrame, 'sort_order' | 'page' | 'y'>>(list: T[]): T[] {
  return [...list].sort((a, b) => a.sort_order - b.sort_order || a.page - b.page || a.y - b.y)
}
