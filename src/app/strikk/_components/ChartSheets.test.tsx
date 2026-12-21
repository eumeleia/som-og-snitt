import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChartsSheet } from './ChartSheets'
import type { ChartFrame } from '../_lib/charts'

const sha = 'a'.repeat(64)
const chart = (over: Partial<ChartFrame>): ChartFrame => ({
  id: 'c1', oppskrift_id: 'o', label: 'Diagram A', page: 3, x: 0.1, y: 0.1, w: 0.5, h: 0.4, rows: 24, pdf_sha256: sha, sort_order: 0, ...over,
})
const html = (charts: ChartFrame[]) => renderToStaticMarkup(
  <ChartsSheet charts={charts} pdfSha={sha} online error={null}
    onOpen={() => {}} onEdit={() => {}} onDelete={() => {}} onNew={() => {}} onClose={() => {}} />,
)

describe('ChartsSheet', () => {
  it('shows «Trenger deg» with the reason, and the note', () => {
    const out = html([chart({ source: 'claude', review: 'Diagrammet er delt over side 3 og 4', note: 'Strikk A 2 ganger i høyden' })])
    expect(out).toMatch(/<p data-chart-review[^>]*><span[^>]*>Trenger deg:<\/span> Diagrammet er delt over side 3 og 4<\/p>/)
    expect(out).toMatch(/<p data-chart-note[^>]*>Strikk A 2 ganger i høyden<\/p>/)
  })
  it('shows neither for a chart that is settled', () => {
    const out = html([chart({ source: 'manual', review: null, note: null })])
    expect(out).not.toContain('Trenger deg')
    expect(out).not.toContain('data-chart-note')
  })
})
