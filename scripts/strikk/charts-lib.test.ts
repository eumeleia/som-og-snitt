import { describe, it, expect } from 'vitest'
import { answerErrors, candidatePages, chartKey, finalCharts, firstSnapHit, nextRound, partOf, planFor, statusCounts, writePlan } from './charts-lib.mjs'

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
    expect(plan.upsert).toEqual([{ id: 'c1', label: 'Diagram A', page: 3, x: 0.2, y: 0.2, w: 0.4, h: 0.3, quad: null, rows: 24, note: null, review: null, pdf_sha256: SHA, source: 'claude', sort_order: 1 }])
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
    expect(statusCounts(ledger, charts)).toEqual({ scanned: 4, withCharts: 1, withoutCharts: 1, needsYou: 1, olderPdf: 1, waiting: 1 })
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
