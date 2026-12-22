import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Simulated Supabase: the recipe's charts, which migrations have run, and what was written.
const sim = vi.hoisted(() => ({
  charts: [] as Record<string, unknown>[],
  quad: true,
  source: true,
  kind: true,
  updates: [] as Record<string, unknown>[],
  upserts: [] as Record<string, unknown>[],
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const st: { op: string; cols?: string; payload?: Record<string, unknown> } = { op: 'select' }
      const missing = { data: null, error: { code: '42703', message: 'column does not exist' } }
      const result = () => {
        if (table === 'strikk_oppskrift') return { data: { id: 'r1' }, error: null }
        if (st.op === 'update') { sim.updates.push(st.payload!); return { error: null } }
        if (st.op === 'upsert') { sim.upserts.push(st.payload!); return { error: null } }
        if (st.cols === 'quad') return sim.quad ? { data: [], error: null } : missing
        if (st.cols === 'source') return sim.source ? { data: [], error: null } : missing
        if (st.cols === 'kind') return sim.kind ? { data: [], error: null } : missing
        return { data: sim.charts, error: null }
      }
      const q = {
        select: (cols: string) => { st.cols = cols; return q },
        eq: () => q,
        limit: () => q,
        maybeSingle: async () => result(),
        update: (p: Record<string, unknown>) => { st.op = 'update'; st.payload = p; return q },
        upsert: (p: Record<string, unknown>) => { st.op = 'upsert'; st.payload = p; return q },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
      }
      return q
    },
  }),
}))

const { POST } = await import('./route')
const ID = '0b6f5a54-3c1e-4c1b-9a7e-2f6a0b1c2d3e'
const body = { id: ID, label: 'Diagram A', page: 3, x: 0.1, y: 0.2, w: 0.5, h: 0.3, rows: 24, pdf_sha256: 'a'.repeat(64) }
const post = (extra: Record<string, unknown> = {}) => POST(
  new NextRequest('https://app.test/api/strikk/oppskrifter/r1/charts', { method: 'POST', body: JSON.stringify({ ...body, ...extra }) }),
  { params: Promise.resolve({ id: 'r1' }) } as never,
)
const row = { ...body, oppskrift_id: 'r1', sort_order: 0, quad: null }

beforeEach(() => { sim.charts = []; sim.quad = true; sim.source = true; sim.kind = true; sim.updates = []; sim.upserts = [] })

describe('POST /api/strikk/oppskrifter/[id]/charts', () => {
  it('makes a frame from Claude Code Maria’s own when she saves it, settled, keeping the note', async () => {
    sim.charts = [{ ...row, source: 'claude', review: 'Over to sider', note: 'Strikk A 2 ganger' }]
    expect((await post()).status).toBe(200)
    expect(sim.updates[0]).toMatchObject({ source: 'manual', review: null })
    expect(sim.updates[0]).not.toHaveProperty('note')
  })
  it('saves a new frame as Maria’s own', async () => {
    expect((await post()).status).toBe(200)
    expect(sim.upserts[0]).toMatchObject({ id: ID, source: 'manual', review: null })
  })
  it('saves as before when migration 042 has not run', async () => {
    sim.source = false
    sim.quad = false
    expect((await post()).status).toBe(200)
    expect(sim.upserts[0]).not.toHaveProperty('source')
    expect(sim.upserts[0]).not.toHaveProperty('review')
    expect(sim.upserts[0]).not.toHaveProperty('quad')
  })
})

describe('POST with the symbol key (migration 043)', () => {
  it('saves a piece of the key as a legend with rows 1, and a chart as a chart', async () => {
    expect((await post({ kind: 'legend', label: 'Symbolforklaring', rows: 7 })).status).toBe(200)
    expect(sim.upserts[0]).toMatchObject({ kind: 'legend', rows: 1, source: 'manual' })
    expect((await post({ id: '1c7f6b65-4d2f-4d2c-8b8f-3a7b1c2d3e4f' })).status).toBe(200)
    expect(sim.upserts[1]).toMatchObject({ kind: 'chart', rows: 24 })
  })
  it('says which migration is missing for a legend, and saves a chart as before without the column', async () => {
    sim.kind = false
    const res = await post({ kind: 'legend' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('043')
    expect(sim.upserts).toEqual([])
    expect((await post()).status).toBe(200)
    expect(sim.upserts[0]).not.toHaveProperty('kind')
  })
  it('never turns a chart into a piece of the key, or a piece of the key into a chart', async () => {
    sim.charts = [{ ...row, source: 'manual', kind: 'chart' }]
    expect((await post({ kind: 'legend' })).status).toBe(400)
    sim.charts = [{ ...row, source: 'manual', kind: 'legend', rows: 1 }]
    expect((await post()).status).toBe(400)
    expect((await post({ kind: 'legend' })).status).toBe(200)
    expect(sim.updates[0]).toMatchObject({ kind: 'legend', rows: 1 })
    expect(sim.updates).toHaveLength(1)
  })
})
