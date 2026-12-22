import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import ChartViewer, { ChartViewerOverlay } from './ChartViewer'
import type { ChartFrame } from '../_lib/charts'
import { chartPosition, type ChartPosition } from '../_lib/chart-rows'
import { chartRegion, layoutFor } from '../_lib/chart-view'
import { quadFromRect } from '../_lib/chart-quad'

const chart = (id: string, label: string): ChartFrame => ({ id, oppskrift_id: 'r1', label, page: 1, x: 0.1, y: 0.2, w: 0.6, h: 0.4, rows: 24, pdf_sha256: 'a'.repeat(64), sort_order: 0 })
const a = chart('ch1', 'Diagram A')
const counters = [{ id: 'c1', name: 'Bol', total: null, value: 41 }]
const html = (value: number, repeat = false, linked = [a]) => renderToStaticMarkup(
  <ChartViewer doc={{} as PDFDocumentProxy} sizes={[{ width: 595, height: 842 }]} chart={a} linked={linked}
    counters={[{ ...counters[0], value }]} link={{ id: 'l1', chart_id: 'ch1', counter_id: 'c1', start: 37, repeat, flat: false }}
    onStep={() => {}} onEditStart={() => {}} onSwitch={() => {}} onShowInPdf={() => {}} onClose={() => {}} />,
)

// Whether a point is darkened: inside the dim path by the even-odd rule, read from its
// d attribute (sub-paths «Mx,y Lx,y … Z»), apart from the code that builds it.
const dimAt = (markup: string, tag: string, x: number, y: number) => {
  const d = new RegExp(`<path ${tag}[^>]* d="([^"]+)"`).exec(markup)?.[1]
  if (!d) return false
  let inside = false
  for (const sub of d.split('Z').filter(t => t.trim())) {
    const pts = sub.replace(/[ML]/g, ' ').trim().split(/\s+/).map(p => p.split(',').map(Number))
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j]
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

describe('ChartViewerOverlay', () => {
  const quad = quadFromRect({ x: 0.1, y: 0.2, w: 0.6, h: 0.4 })
  const page = { width: 595, height: 842 }
  const region = chartRegion(quad, 4, page)
  const layout = layoutFor(390, 600, region, page)
  const draw = (pos: ChartPosition) => renderToStaticMarkup(<ChartViewerOverlay quad={quad} rows={4} pos={pos} region={region} layout={layout} />)
  // A point on the page, in the overlay's own px.
  const dim = (out: string, x: number, y: number) =>
    dimAt(out, 'data-viewer-dim', ((x - region.x) / region.w) * layout.cw, ((y - region.y) / region.h) * layout.ch)
  const link = { start: 10, repeat: false, flat: false }

  it('darkens all of the view but a hole for the row, with no line over the row', () => {
    // Row 3 of 4: y 0.3–0.4 of the page.
    const out = draw(chartPosition(link, 12, 4))
    expect(out).toContain('fill-rule="evenodd"')
    expect(out).toContain('fill-opacity="0.35"')
    expect(dim(out, 0.4, 0.35)).toBe(false)
    expect(dim(out, 0.4, 0.25)).toBe(true)
    expect(dim(out, 0.4, 0.5)).toBe(true)
    // The margin beside the row and the corners of the view too.
    expect(dim(out, region.x + 0.001, 0.35)).toBe(true)
    expect(dim(out, region.x + 0.001, region.y + 0.001)).toBe(true)
    expect(out).not.toMatch(/stroke=/)
  })

  it('darkens nothing before the start, and the chart when it is done', () => {
    const before = draw(chartPosition(link, 9, 4))
    expect(before).not.toContain('data-viewer-dim')
    expect(before).toMatch(/stroke=/)
    const done = draw(chartPosition(link, 14, 4))
    for (const y of [0.25, 0.35, 0.45, 0.55]) expect(dim(done, 0.4, y)).toBe(true)
    expect(dim(done, region.x + 0.001, 0.35)).toBe(false)
  })
})

describe('ChartViewer', () => {
  it('stops Safari zooming: no double tap zoom on the view, no pinch zoom on the chart', () => {
    const out = html(41)
    expect(out).toMatch(/data-chart-viewer[^>]*style="touch-action:manipulation"/)
    expect(out).toMatch(/data-chart-stage[^>]*style="touch-action:none"/)
  })

  it('says the row, the pass and when the chart starts', () => {
    expect(html(41)).toContain('Rad 5 av 24')
    const second = html(37 + 24, true)
    expect(second).toContain('Rad 1 av 24')
    expect(second).toContain('2. gang')
    expect(html(30)).toContain('Starter når Bol står på 37')
  })

  it('has big − and + for the linked counter, Vis i oppskriften, and a switch when several charts are linked', () => {
    const one = html(41)
    expect(one).toContain('aria-label="Bol pluss én"')
    expect(one).toContain('aria-label="Bol minus én"')
    expect(one).toContain('Vis i oppskriften')
    expect(one).not.toContain('role="tablist"')
    const two = html(41, false, [a, chart('ch2', 'Diagram B')])
    expect(two).toContain('role="tablist"')
    expect(two).toContain('Diagram B')
  })
})

describe('ChartViewer with the symbol key', () => {
  const key = (id: string, y: number): ChartFrame => ({ ...chart(id, 'Symbolforklaring'), kind: 'legend', rows: 1, y, h: 0.05 })
  const keys = [key('l1', 0.7), key('l2', 0.8)]
  const view = (props: { legends?: ChartFrame[]; legendOpen?: boolean; onSymbols?: () => void }) => renderToStaticMarkup(
    <ChartViewer doc={{} as PDFDocumentProxy} sizes={[{ width: 595, height: 842 }]} chart={a} linked={[a]}
      counters={counters} link={{ id: 'l1', chart_id: 'ch1', counter_id: 'c1', start: 37, repeat: false, flat: false }}
      onStep={() => {}} onEditStart={() => {}} onSwitch={() => {}} onShowInPdf={() => {}} onClose={() => {}} {...props} />,
  )

  it('has Symboler beside Vis i oppskriften, and none before migration 043', () => {
    expect(view({ legends: keys, onSymbols: () => {} })).toMatch(/data-chart-symbols[^>]*>Symboler<\/button><button[^>]*>Vis i oppskriften/)
    expect(view({ legends: keys })).not.toContain('Symboler')
  })
  it('shows the key above the chart when open, with a zoom of its own, and the chart below it', () => {
    const open = view({ legends: keys, legendOpen: true, onSymbols: () => {} })
    expect(open).toContain('aria-pressed="true"')
    expect(open.indexOf('data-legend-stage')).toBeGreaterThan(-1)
    expect(open.indexOf('data-legend-stage')).toBeLessThan(open.indexOf('data-chart-stage'))
    expect(open).toMatch(/data-legend-stage[^>]*style="touch-action:none"/)
    const closed = view({ legends: keys, legendOpen: false, onSymbols: () => {} })
    expect(closed).not.toContain('data-legend-stage')
    expect(closed).toContain('aria-pressed="false"')
  })
  it('has nothing to show without pieces for this version of the PDF', () => {
    expect(view({ legends: [], legendOpen: true, onSymbols: () => {} })).not.toContain('data-legend-stage')
  })
})
