import { describe, it, expect } from 'vitest'
import { chartItemsByPage } from './useChartTools'
import { linkedChartsOf, type ChartFrame } from '../_lib/charts'
import type { ChartLink } from '../_lib/markup-ops'

const sha = 'a'.repeat(64)
const frame = (id: string, over: Partial<ChartFrame> = {}): ChartFrame => ({
  id, oppskrift_id: 'o', label: id, page: 2, x: 0.1, y: 0.1, w: 0.5, h: 0.3, rows: 10, pdf_sha256: sha, sort_order: 0, kind: 'chart', ...over,
})
const chart = frame('A')
const key = frame('K', { kind: 'legend', rows: 1, y: 0.6, h: 0.1 })
const old = frame('B', { pdf_sha256: 'b'.repeat(64) })
// A link even to the piece of the key, as an old copy of the app could have saved it.
const links: ChartLink[] = ['A', 'K', 'B'].map(id => ({ id: `l${id}`, chart_id: id, counter_id: 'c1', start: 1, repeat: false, flat: false }))
const linkOf = (id: string) => links.find(l => l.chart_id === id) ?? null
const counters = [{ id: 'c1', name: 'Bol', total: null, value: 3 }]

describe('the symbol key is kept apart from the charts', () => {
  it('never labels or dims a piece of the key in the PDF, and not a chart from another version', () => {
    const items = chartItemsByPage([chart, key, old], sha, null, linkOf, counters).get(2) ?? []
    expect(items.map(i => i.id)).toEqual(['A'])
    expect(items[0].pos?.kind).toBe('row')
  })
  it('leaves out the frame being marked', () => {
    expect(chartItemsByPage([chart, key], sha, 'A', linkOf, counters).size).toBe(0)
  })
  it('never opens a piece of the key in the chart view, even when it is linked', () => {
    expect(linkedChartsOf([chart, key, old], sha, id => linkOf(id) !== null).map(c => c.id)).toEqual(['A'])
  })
})
