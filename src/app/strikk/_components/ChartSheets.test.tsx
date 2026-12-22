import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChartEditPanel, ChartsSheet } from './ChartSheets'
import type { ChartFrame } from '../_lib/charts'

const sha = 'a'.repeat(64)
const chart = (over: Partial<ChartFrame>): ChartFrame => ({
  id: 'c1', oppskrift_id: 'o', label: 'Diagram A', page: 3, x: 0.1, y: 0.1, w: 0.5, h: 0.4, rows: 24, pdf_sha256: sha, sort_order: 0, ...over,
})
const html = (charts: ChartFrame[], legendsEnabled = true) => renderToStaticMarkup(
  <ChartsSheet frames={charts} legendsEnabled={legendsEnabled} pdfSha={sha} online error={null}
    onOpen={() => {}} onEdit={() => {}} onDelete={() => {}} onNew={() => {}} onNewLegend={() => {}} onClose={() => {}} />,
)
const panel = (legend: boolean) => renderToStaticMarkup(
  <ChartEditPanel isNew legend={legend} label="X" rows={10} hasFrame busy={false} error={null} finding={false} found={null}
    onFind={() => {}} onLabel={() => {}} onRows={() => {}} onSave={() => {}} onCancel={() => {}} onHeight={() => {}} />,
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

describe('Symbolforklaring in Diagrammer', () => {
  const key = chart({ id: 'l1', label: 'Symbolforklaring', kind: 'legend', rows: 1, page: 4 })
  const key2 = chart({ id: 'l2', label: 'Symbolforklaring 2', kind: 'legend', rows: 1, page: 4, pdf_sha256: 'b'.repeat(64) })
  const a = chart({ kind: 'chart' })
  // The part of the markup before and after the section.
  const parts = (out: string) => out.split('data-legend-section')

  it('lists a piece of the key only under Symbolforklaring, never with the charts', () => {
    const [charts, legends] = parts(html([a, key]))
    expect(charts).toContain('data-chart-row="c1"')
    expect(charts).not.toContain('Symbolforklaring<')
    expect(charts).not.toContain('l1')
    expect(legends).toContain('data-legend-row="l1"')
    expect(legends).not.toContain('data-chart-row')
    expect(legends).not.toContain('rader')
    expect(legends).not.toContain('Åpne')
    expect(legends).toContain('Marker symbolforklaring')
  })
  it('asks for a new marking of a piece from another version of the PDF', () => {
    const [, legends] = parts(html([key2]))
    expect(legends).toContain('Markert i en annen versjon av PDF-en')
    expect(legends).toContain('Marker på nytt')
  })
  it('says which migration is missing before 043, with no button', () => {
    const [, legends] = parts(html([a], false))
    expect(legends).toContain('043')
    expect(legends).not.toContain('Marker symbolforklaring')
  })
  it('marks a piece of the key with no rows and no Finn rutene', () => {
    const out = panel(true)
    expect(out).toContain('aria-label="Ny symbolforklaring"')
    expect(out).not.toContain('Antall rader')
    expect(out).not.toContain('Finn rutene')
    const chartPanel = panel(false)
    expect(chartPanel).toContain('Antall rader')
    expect(chartPanel).toContain('Finn rutene')
  })
})
