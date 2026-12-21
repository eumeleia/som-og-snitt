import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import ChartViewer from './ChartViewer'
import type { ChartFrame } from '../_lib/charts'

const chart = (id: string, label: string): ChartFrame => ({ id, oppskrift_id: 'r1', label, page: 1, x: 0.1, y: 0.2, w: 0.6, h: 0.4, rows: 24, pdf_sha256: 'a'.repeat(64), sort_order: 0 })
const a = chart('ch1', 'Diagram A')
const counters = [{ id: 'c1', name: 'Bol', total: null, value: 41 }]
const html = (value: number, repeat = false, linked = [a]) => renderToStaticMarkup(
  <ChartViewer doc={{} as PDFDocumentProxy} sizes={[{ width: 595, height: 842 }]} chart={a} linked={linked}
    counters={[{ ...counters[0], value }]} link={{ id: 'l1', chart_id: 'ch1', counter_id: 'c1', start: 37, repeat, flat: false }}
    onStep={() => {}} onEditStart={() => {}} onSwitch={() => {}} onShowInPdf={() => {}} onClose={() => {}} />,
)

describe('ChartViewer', () => {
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
