import { describe, it, expect } from 'vitest'
import { answerErrors, candidatePages, chartKey, cutSides, finalCharts, finalLegends, firstSnapHit, legendKey, legendPages, legendPlan, nextLegendRound, nextRound, partOf, planFor, statusCounts, touchesOnly, writePlan } from './charts-lib.mjs'

const SHA = 'a'.repeat(64)
const OLD = 'b'.repeat(64)
const chart = (over: Record<string, unknown>) => ({ id: 'x', oppskrift_id: 'r1', label: 'Diagram A', page: 2, x: 0.1, y: 0.1, w: 0.5, h: 0.4, rows: 20, pdf_sha256: SHA, sort_order: 0, ...over })

describe('planFor', () => {
  it('skips a recipe with Maria’s own frames for this version, also before migration 042', () => {
    expect(planFor([chart({ source: 'manual' })], SHA)).toEqual({ action: 'skip', reason: 'manual' })
    expect(planFor([chart({})], SHA)).toEqual({ action: 'skip', reason: 'manual' })
    expect(planFor([chart({ source: 'claude' }), chart({ id: 'm', source: 'manual' })], SHA)).toEqual({ action: 'skip', reason: 'manual' })
  })
  it('skips a recipe Claude Code has done for this version', () => {
    expect(planFor([chart({ source: 'claude' })], SHA)).toEqual({ action: 'skip', reason: 'done' })
  })
  it('replaces Claude Code’s frames for an older version, never Maria’s', () => {
    const list = [chart({ id: 'c1', source: 'claude', pdf_sha256: OLD }), chart({ id: 'm1', source: 'manual', pdf_sha256: OLD })]
    expect(planFor(list, SHA)).toEqual({ action: 'scan', replace: ['c1'] })
    expect(planFor([], SHA)).toEqual({ action: 'scan', replace: [] })
  })
})

describe('writePlan', () => {
  let n = 0
  const newId = () => `new-${++n}`
  const c = { label: 'Diagram A', page: 3, x: 0.2, y: 0.2, w: 0.4, h: 0.3, quad: null, rows: 24, note: null, review: null, snapped: true }

  it('keeps the id of an older frame of its own with the same name, so project links still work', () => {
    const existing = [
      chart({ id: 'c1', source: 'claude', pdf_sha256: OLD, label: 'Diagram A', sort_order: 1 }),
      chart({ id: 'c2', source: 'claude', pdf_sha256: OLD, label: 'Diagram B', sort_order: 2 }),
      chart({ id: 'm1', source: 'manual', pdf_sha256: OLD, label: 'Min', sort_order: 0 }),
    ]
    const plan = writePlan(existing, SHA, [c], newId)
    expect(plan.upsert).toEqual([{ id: 'c1', label: 'Diagram A', page: 3, x: 0.2, y: 0.2, w: 0.4, h: 0.3, quad: null, rows: 24, note: null, review: null, kind: 'chart', pdf_sha256: SHA, source: 'claude', sort_order: 1 }])
    expect(plan.delete).toEqual(['c2'])
  })
  it('never writes over or deletes Maria’s frames', () => {
    const existing = [chart({ id: 'm1', source: 'manual', pdf_sha256: OLD, label: 'Diagram A', sort_order: 4 })]
    const plan = writePlan(existing, SHA, [c], newId)
    expect(plan.upsert[0].id).not.toBe('m1')
    expect(plan.upsert[0].sort_order).toBe(5)
    expect(plan.delete).toEqual([])
    expect(writePlan([chart({ source: 'manual' })], SHA, [c], newId)).toEqual({ skip: 'manual' })
  })
})

describe('candidatePages', () => {
  it('takes pages with a grid and pages whose text speaks of a chart', () => {
    expect(candidatePages([
      { page: 1, grid: false, text: 'Garn: 3 nøster' },
      { page: 2, grid: true, text: '' },
      { page: 3, grid: false, text: 'Strikk etter diagram A' },
      { page: 4, grid: false, text: 'Follow Chart 2' },
      { page: 5, grid: false, text: 'Mønsterstrikk, se tabell' },
    ])).toEqual([2, 3, 4])
  })
})

describe('nextRound', () => {
  it('picks recipes with candidate pages that are not in a round yet', () => {
    const ledger = { a: { status: 'candidates', title: 'B' }, b: { status: 'none', title: 'A' }, c: { status: 'candidates', title: 'A' }, d: { status: 'candidates', title: 'C' } }
    expect(nextRound(ledger, new Set(['d']), 20).map(r => r.id)).toEqual(['c', 'a'])
    expect(nextRound(ledger, new Set(), 1).map(r => r.id)).toEqual(['c'])
  })
})

const meta = { images: { 2: { width: 1000, height: 1400 } } }
const answer = (over: Record<string, unknown> = {}) => ({ charts: [{ label: 'Diagram A', page: 2, box: [100, 280, 600, 840], rows: 24, note: 'Strikk A 2 ganger i høyden', review: null, ...over }] })

describe('answerErrors', () => {
  it('accepts a good answer and an empty one with a reason', () => {
    expect(answerErrors(answer(), meta)).toEqual([])
    expect(answerErrors({ charts: [], none_reason: 'Bare en størrelsestabell' }, meta)).toEqual([])
  })
  it('refuses what cannot be saved', () => {
    expect(answerErrors({ charts: [] }, meta)).toHaveLength(1)
    expect(answerErrors(answer({ page: 5 }), meta)[0]).toMatch(/ikke noe bilde/)
    expect(answerErrors(answer({ box: [100, 280, 1600, 840] }), meta)[0]).toMatch(/box/)
    expect(answerErrors(answer({ rows: null }), meta)[0]).toMatch(/rows/)
    expect(answerErrors(answer({ corners: [[0, 0], [1, 1]] }), meta)[0]).toMatch(/corners/)
    const two = { charts: [answer().charts[0], { ...answer().charts[0] }] }
    expect(answerErrors(two, meta)[0]).toMatch(/brukt før/)
  })
})

describe('finalCharts', () => {
  const snapFor = (a: ReturnType<typeof answer>, over: Record<string, unknown> = {}) =>
    [{ key: chartKey(a.charts[0]), label: 'Diagram A', page: 2, found: true, frame: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, rows: 24, ...over }]

  it('uses the frame snap found', () => {
    const a = answer()
    expect(finalCharts(a, snapFor(a), meta)).toEqual({ charts: [{ label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.4, quad: null, rows: 24, note: 'Strikk A 2 ganger i høyden', review: null, snapped: true }] })
  })
  it('uses the reader’s frame when snap found nothing or was turned down', () => {
    const a = answer({ snap: false })
    const r = finalCharts(a, snapFor(a), meta) as { charts: { x: number; y: number; w: number; h: number; snapped: boolean }[] }
    expect(r.charts[0]).toMatchObject({ x: 0.1, y: 0.2, w: 0.5, h: 0.4, snapped: false })
  })
  it('wants the rows settled when snap and the reader disagree', () => {
    const a = answer({ rows: 20 })
    expect(finalCharts(a, snapFor(a), meta)).toHaveProperty('errors')
    const checked = answer({ rows: 20, rows_checked: true })
    expect(finalCharts(checked, snapFor(checked), meta)).toHaveProperty('charts')
    const left = answer({ rows: 20, review: 'Teksten sier 20 rader, rutenettet har 24' })
    expect(finalCharts(left, snapFor(left), meta)).toHaveProperty('charts')
  })
  it('wants snap run again after the answer changed', () => {
    const a = answer()
    expect(finalCharts(answer({ box: [90, 280, 600, 840] }), snapFor(a), meta)).toHaveProperty('errors')
  })
  it('saves a slanted frame with corners after migration 041, before that straight with a review', () => {
    const corners = [[100, 300], [600, 280], [610, 840], [110, 860]]
    const a = answer({ corners })
    const snaps = snapFor(a, { found: false })
    const after = finalCharts(a, snaps, meta, { quad: true }) as { charts: { quad: unknown; review: string | null }[] }
    expect(after.charts[0].quad).toEqual([{ x: 0.1, y: 300 / 1400 }, { x: 0.6, y: 0.2 }, { x: 0.61, y: 0.6 }, { x: 0.11, y: 860 / 1400 }])
    expect(after.charts[0].review).toBeNull()
    const before = finalCharts(a, snaps, meta) as { charts: { quad: unknown; review: string | null }[] }
    expect(before.charts[0].quad).toBeNull()
    expect(before.charts[0].review).toMatch(/skjevt/)
  })
})

describe('firstSnapHit', () => {
  const first = [{ label: 'Diagram A', page: 2, found: true, frame: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, rows: 24 }]
  it('counts a hit only when the first snap was kept as it was', () => {
    expect(firstSnapHit({ label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.4, rows: 24, snapped: true }, first)).toBe(true)
    expect(firstSnapHit({ label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.4, rows: 25, snapped: true }, first)).toBe(false)
    expect(firstSnapHit({ label: 'Diagram A', page: 2, x: 0.15, y: 0.2, w: 0.5, h: 0.4, rows: 24, snapped: true }, first)).toBe(false)
    expect(firstSnapHit({ label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.4, rows: 24, snapped: false }, first)).toBe(false)
  })
})

describe('statusCounts', () => {
  it('counts scanned, with and without charts, needing Maria, and older PDFs', () => {
    const ledger = { r1: { sha: SHA, status: 'saved' }, r2: { sha: SHA, status: 'none' }, r3: { sha: SHA, status: 'saved' }, r4: { sha: SHA, status: 'candidates' } }
    const charts = [
      chart({ oppskrift_id: 'r1', review: 'Over to sider' }),
      chart({ oppskrift_id: 'r1', id: 'y' }),
      chart({ oppskrift_id: 'r3', pdf_sha256: OLD }),
    ]
    expect(statusCounts(ledger, charts)).toEqual({ scanned: 4, withCharts: 1, withoutCharts: 1, needsYou: 1, olderPdf: 1, waiting: 1, withLegend: 0, legendsNeedYou: 0, noLegend: 0, legendWaiting: 1, missing: [{ id: 'r1', title: 'r1', reason: 'ikke lest ennå' }] })
  })
})

describe('partOf', () => {
  const found = { frame: { x: 0.1, y: 0.2, w: 0.6, h: 0.3 }, rows: 15, check: { agree: true, top: 15 } }
  it('cuts the frame to the rows of a part, on the grid’s lines', () => {
    const box = { x: 0.1, y: 0.26, w: 0.6, h: 0.241 }
    const r = partOf(found, box, 12)!
    expect(r.rows).toBe(12)
    expect(r.frame.y).toBeCloseTo(0.26)
    expect(r.frame.h).toBeCloseTo(0.24)
    expect(r.check).toBeNull()
  })
  it('leaves it when the box does not span that many rows', () => {
    expect(partOf(found, { x: 0.1, y: 0.2, w: 0.6, h: 0.3 }, 12)).toBeNull()
  })
})

describe('the symbol key', () => {
  const legend = (over: Record<string, unknown> = {}) => chart({ id: 'l', kind: 'legend', label: 'Symbolforklaring', rows: 1, ...over })
  const good = { label: 'Symbolforklaring', page: 2, box: [100, 700, 600, 980], corners: null, note: null, review: null }
  const f = { label: 'Symbolforklaring', page: 2, x: 0.1, y: 0.5, w: 0.5, h: 0.2, quad: null, rows: 1, note: null, review: null }

  describe('kept apart from the charts', () => {
    it('in planFor: a key of Maria’s never stops the charts, and charts never stop the key', () => {
      expect(planFor([legend({ source: 'manual' })], SHA)).toEqual({ action: 'scan', replace: [] })
      expect(planFor([legend({ source: 'claude' })], SHA)).toEqual({ action: 'scan', replace: [] })
      expect(planFor([legend({ source: 'manual' })], SHA, 'legend')).toEqual({ action: 'skip', reason: 'manual' })
      expect(planFor([chart({ source: 'manual' })], SHA, 'legend')).toEqual({ action: 'scan', replace: [] })
      expect(planFor([legend({ source: 'claude', pdf_sha256: OLD })], SHA)).toEqual({ action: 'scan', replace: [] })
      expect(planFor([chart({ id: 'c', source: 'claude', pdf_sha256: OLD })], SHA, 'legend')).toEqual({ action: 'scan', replace: [] })
    })
    it('in writePlan: charts replace only charts, keys only keys, never one of Maria’s', () => {
      const existing = [
        chart({ id: 'c', source: 'claude', pdf_sha256: OLD, label: 'Symbolforklaring', sort_order: 0 }),
        legend({ id: 'l1', source: 'claude', pdf_sha256: OLD, sort_order: 1 }),
        legend({ id: 'l2', source: 'claude', pdf_sha256: OLD, label: 'Symbolforklaring 2', sort_order: 2 }),
        legend({ id: 'm', source: 'manual', pdf_sha256: OLD, sort_order: 3 }),
      ]
      const keys = writePlan(existing, SHA, [f], () => 'new', 'legend')
      expect(keys.upsert).toEqual([{ ...f, id: 'l1', kind: 'legend', pdf_sha256: SHA, source: 'claude', sort_order: 1 }])
      expect(keys.delete).toEqual(['l2'])
      const charts = writePlan(existing, SHA, [], () => 'new', 'chart')
      expect(charts.delete).toEqual(['c'])
      expect(writePlan([legend({ source: 'manual' })], SHA, [{ ...f, label: 'Diagram A', rows: 20 }], () => 'new').upsert[0].kind).toBe('chart')
    })
    it('in writePlan: the key comes after the new charts of the same round', () => {
      expect(writePlan([], SHA, [f], () => 'new', 'legend', 3).upsert[0].sort_order).toBe(3)
    })
    it('in statusCounts: keys are not counted as charts, and the missing are listed with the reason', () => {
      const e = { sha: SHA, status: 'saved' }
      const ledger = {
        r1: { ...e, title: 'Én' }, r2: { ...e, title: 'To', legend_status: 'none', legends_none_reason: 'Fargene er bare vist i rutene' },
        r3: { ...e, title: 'Tre' }, r4: { sha: SHA, status: 'no-charts' }, r5: { sha: SHA, status: 'no-charts', title: 'Fem' },
      }
      const frames = [
        chart({}), legend({ review: 'Mangler et symbol' }), legend({ id: 'l2', label: 'Symbolforklaring 2' }),
        chart({ oppskrift_id: 'r2' }), chart({ oppskrift_id: 'r3' }), legend({ oppskrift_id: 'r5', source: 'manual' }),
      ]
      expect(statusCounts(ledger, frames)).toEqual({
        scanned: 5, withCharts: 3, withoutCharts: 2, needsYou: 1, olderPdf: 0, waiting: 0,
        withLegend: 1, legendsNeedYou: 1, noLegend: 1, legendWaiting: 1,
        missing: [{ id: 'r2', title: 'To', reason: 'Fargene er bare vist i rutene' }, { id: 'r3', title: 'Tre', reason: 'ikke lest ennå' }],
      })
    })
  })

  describe('which recipes scan --legends takes', () => {
    const e = { sha: SHA, status: 'saved' }
    it('takes a recipe with charts for this PDF and no key, whoever marked the charts', () => {
      expect(legendPlan(e, [chart({ source: 'claude' })])).toEqual({ action: 'scan', replace: [] })
      expect(legendPlan({ sha: SHA, status: 'skip-manual' }, [chart({ source: 'manual' })])).toEqual({ action: 'scan', replace: [] })
      expect(legendPlan(e, [chart({ source: 'claude' }), legend({ source: 'claude', pdf_sha256: OLD })])).toEqual({ action: 'scan', replace: ['l'] })
    })
    it('skips a key Maria marked herself, one saved for this PDF, and recipes without charts for it', () => {
      expect(legendPlan(e, [chart({}), legend({ source: 'manual' })])).toEqual({ action: 'skip', reason: 'manual' })
      expect(legendPlan(e, [chart({}), legend({ source: 'claude' })])).toEqual({ action: 'skip', reason: 'done' })
      expect(legendPlan(e, [chart({ pdf_sha256: OLD })])).toEqual({ action: 'skip', reason: 'no-charts' })
      expect(legendPlan(e, [legend({})])).toEqual({ action: 'skip', reason: 'no-charts' })
      expect(legendPlan({ status: 'error' }, [chart({})])).toEqual({ action: 'skip', reason: 'no-sha' })
    })
    it('skips a recipe read before for this PDF, or already waiting', () => {
      expect(legendPlan({ ...e, legend_status: 'none' }, [chart({})])).toEqual({ action: 'skip', reason: 'read' })
      expect(legendPlan({ ...e, legend_status: 'saved' }, [chart({})])).toEqual({ action: 'skip', reason: 'read' })
      expect(legendPlan({ ...e, legend_status: 'candidates' }, [chart({})])).toEqual({ action: 'skip', reason: 'waiting' })
      expect(legendPlan({ ...e, legend_status: 'candidates' }, [chart({}), legend({ source: 'manual' })])).toEqual({ action: 'skip', reason: 'manual' })
    })
    it('shows the chart pages, the scanned pages and those that speak of a key', () => {
      const texts = ['Garn', 'Se diagrammet', 'Symbolforklaring', 'Tegnforklaring:', 'Forklaring til mønsteret', 'Symboler', 'Key', 'Legend', 'Teckenförklaring', 'Monkey bread', 'Strikk glatt']
      expect(legendPages(texts, [2, 2], [1])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(legendPages(['', ''], [5], [])).toEqual([])
    })
    it('picks the next round from those, once per version of the PDF', () => {
      const ledger: Record<string, Record<string, unknown>> = {
        a: { ...e, title: 'B', legend_status: 'candidates' }, b: { ...e, title: 'A', legend_status: 'candidates' },
        c: { ...e, title: 'C', legend_status: 'none' }, d: { ...e, title: 'D' },
      }
      expect(nextLegendRound(ledger, new Set()).map(r => r.id)).toEqual(['b', 'a'])
      expect(nextLegendRound(ledger, new Set([`b ${SHA}`])).map(r => r.id)).toEqual(['a'])
      expect(nextLegendRound(ledger, new Set([`b ${OLD}`]), 1).map(r => r.id)).toEqual(['b'])
    })
    it('adds the pages that speak of a key to a chart round, only in a recipe with charts', () => {
      const key = { page: 2, grid: false, text: 'Symbolforklaringer: kast' }
      expect(candidatePages([{ page: 1, grid: true, text: '' }, key])).toEqual([1, 2])
      expect(candidatePages([{ page: 1, grid: false, text: '' }, key])).toEqual([])
    })
  })

  describe('legends in the answer', () => {
    const c = answer().charts
    it('wants a reason for no key, a name, a box on the page, and no key without charts', () => {
      expect(answerErrors({ charts: c, legends: [good] }, meta)).toEqual([])
      expect(answerErrors({ charts: c, legends: [] }, meta)[0]).toMatch(/legends_none_reason/)
      expect(answerErrors({ charts: c, legends: [], legends_none_reason: 'Bare rutefarger' }, meta)).toEqual([])
      expect(answerErrors({ charts: c, legends: [{ ...good, box: [100, 700, 1100, 980] }] }, meta)[0]).toMatch(/box/)
      expect(answerErrors({ charts: c, legends: [{ ...good, page: 4 }] }, meta)[0]).toMatch(/ikke noe bilde/)
      expect(answerErrors({ charts: c, legends: [{ ...good, label: 'Tegnforklaring' }] }, meta)[0]).toMatch(/label/)
      expect(answerErrors({ charts: c, legends: [{ ...good, label: undefined }] }, meta)[0]).toMatch(/label/)
      expect(answerErrors({ charts: c, legends: [good, { ...good }] }, meta)[0]).toMatch(/brukt før/)
      expect(answerErrors({ charts: c, legends: [good, { ...good, label: 'Symbolforklaring 2' }] }, meta)).toEqual([])
      expect(answerErrors({ charts: [], none_reason: 'Glattstrikk', legends: [good] }, meta)[0]).toMatch(/tom/)
      expect(answerErrors({ charts: [], none_reason: 'Glattstrikk', legends: [] }, meta)).toEqual([])
    })
    it('takes corners like the charts', () => {
      const corners = [[100, 710], [600, 700], [605, 980], [105, 990]]
      expect(answerErrors({ charts: c, legends: [{ ...good, corners }] }, meta)).toEqual([])
      expect(answerErrors({ charts: c, legends: [{ ...good, corners: [[0, 0], [1, 1]] }] }, meta)[0]).toMatch(/corners/)
    })
    it('must be there in a chart round that reads the key, and may be left out in an older one', () => {
      expect(answerErrors({ charts: c }, meta)).toEqual([])
      expect(answerErrors({ charts: c }, { ...meta, read_legends: true })[0]).toMatch(/legends/)
      expect(answerErrors({ charts: [], none_reason: 'Glattstrikk' }, { ...meta, read_legends: true })[0]).toMatch(/legends/)
    })
    it('is all a round for the key reads: charts in the answer are refused', () => {
      const only = { ...meta, legends_only: true }
      expect(answerErrors({ legends: [good] }, only)).toEqual([])
      expect(answerErrors({ legends: [], legends_none_reason: 'Ingen symboler' }, only)).toEqual([])
      expect(answerErrors({ legends: [] }, only)[0]).toMatch(/legends_none_reason/)
      expect(answerErrors({}, only)[0]).toMatch(/legends/)
      expect(answerErrors({ charts: c, legends: [good] }, only)[0]).toMatch(/charts/)
    })
    it('is saved with the reader’s name and box, and wants a control image of the box as it stands', () => {
      const two = { legends: [good, { ...good, label: 'Symbolforklaring 2', box: [100, 1000, 600, 1100] }] }
      const snaps = two.legends.map(l => ({ key: legendKey(l) }))
      const r = finalLegends(two, snaps, meta) as { legends: Record<string, unknown>[] }
      expect(r.legends.map(l => l.label)).toEqual(['Symbolforklaring', 'Symbolforklaring 2'])
      expect(r.legends[0]).toEqual(f)
      expect(finalLegends(two, snaps.slice(1), meta)).toHaveProperty('errors')
      expect(finalLegends({ legends: [{ ...good, box: [100, 700, 610, 980] }] }, snaps, meta)).toHaveProperty('errors')
      expect(finalLegends({ charts: [] }, [], meta)).toEqual({ legends: null })
    })
    it('keeps the corners of a slanted key after migration 041, the box around them before', () => {
      const l = { ...good, corners: [[100, 710], [600, 700], [600, 980], [100, 990]] }
      const snaps = [{ key: legendKey(l) }]
      const after = finalLegends({ legends: [l] }, snaps, meta, { quad: true }) as { legends: { h: number }[] }
      expect(after.legends[0].h).toBeCloseTo(290 / 1400)
      expect(after.legends[0]).toMatchObject({ x: 0.1, y: 0.5, w: 0.5, quad: [{ x: 0.1, y: 710 / 1400 }, { x: 0.6, y: 0.5 }, { x: 0.6, y: 0.7 }, { x: 0.1, y: 990 / 1400 }] })
      const before = finalLegends({ legends: [l] }, snaps, meta) as { legends: { h: number }[] }
      expect(before.legends[0].h).toBeCloseTo(290 / 1400)
      expect(before.legends[0]).toMatchObject({ x: 0.1, y: 0.5, w: 0.5, quad: null, review: null })
    })
  })

  it('guards the writes: a plan may touch only Claude Code’s frames of its own kind', () => {
    const existing = [chart({ id: 'c', source: 'claude' }), chart({ id: 'm', source: 'manual' }), legend({ id: 'l', source: 'claude' })]
    const row = (id: string, kind: string) => ({ id, kind })
    expect(touchesOnly({ upsert: [row('l', 'legend'), row('new', 'legend')], delete: [] }, existing, 'legend')).toBe(true)
    expect(touchesOnly({ upsert: [row('c', 'legend')], delete: [] }, existing, 'legend')).toBe(false)
    expect(touchesOnly({ upsert: [row('m', 'chart')], delete: [] }, existing, 'chart')).toBe(false)
    expect(touchesOnly({ upsert: [], delete: ['c'] }, existing, 'legend')).toBe(false)
    expect(touchesOnly({ upsert: [row('new', 'chart')], delete: [] }, existing, 'legend')).toBe(false)
    expect(touchesOnly({ skip: 'manual' }, existing, 'legend')).toBe(true)
  })

  it('says which sides of a box cut through something', () => {
    const img = { width: 20, height: 20, data: new Uint8ClampedArray(20 * 20 * 4).fill(255) }
    for (let x = 5; x <= 12; x++) img.data.set([0, 0, 0, 255], (10 * 20 + x) * 4)
    expect(cutSides(img, { x: 3, y: 5, w: 12, h: 10 })).toEqual([])
    expect(cutSides(img, { x: 3, y: 5, w: 6, h: 10 })).toEqual(['til høyre'])
    expect(cutSides(img, { x: 3, y: 10, w: 12, h: 5 })).toEqual(['øverst'])
  })
})
