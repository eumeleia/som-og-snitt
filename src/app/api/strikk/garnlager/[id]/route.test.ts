import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// In-memory Supabase: tables of rows, eq/in filters, insert/update/delete/upsert, and the
// embeds these routes read (strikk_project by project_id, strikk_yarn_stash by stash_id).
const db = vi.hoisted(() => {
  type Row = Record<string, unknown>
  const tables: Record<string, Row[]> = {}
  const EMBED: Record<string, string> = { strikk_project: 'project_id', strikk_yarn_stash: 'stash_id' }
  const embed = (row: Row, select: string): Row => {
    const out = { ...row }
    for (const [t, key] of Object.entries(EMBED)) {
      if (select.includes(`${t}(`)) out[t] = (tables[t] ?? []).find(r => r.id === row[key]) ?? null
    }
    return out
  }
  const from = (table: string) => {
    let op = 'select'
    let value: unknown = null
    let conflict: string[] = []
    let select = ''
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      const rows = (tables[table] ??= [])
      const hit = rows.filter(r => filters.every(f => f(r)))
      if (op === 'update') hit.forEach(r => Object.assign(r, value))
      if (op === 'delete') tables[table] = rows.filter(r => !hit.includes(r))
      if (op === 'insert') rows.push(...(Array.isArray(value) ? value : [value]).map(v => ({ ...v as Row })))
      if (op === 'upsert') {
        for (const v of value as Row[]) {
          const prev = rows.find(r => conflict.every(k => r[k] === v[k]))
          if (prev) Object.assign(prev, v)
          else rows.push({ ...v })
        }
      }
      return { data: hit.map(r => embed(r, select)), error: null }
    }
    const q = {
      select: (s = '') => { select = s; return q },
      update: (v: Row) => { op = 'update'; value = v; return q },
      delete: () => { op = 'delete'; return q },
      insert: (v: unknown) => { op = 'insert'; value = v; return q },
      upsert: (v: Row[], o: { onConflict: string }) => { op = 'upsert'; value = v; conflict = o.onConflict.split(','); return q },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q },
      in: (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return q },
      order: () => q,
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      single: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    }
    return q
  }
  return { tables, client: { from, storage: { from: () => ({ remove: async () => ({ error: null }) }) } } }
})
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db.client }))

const projects = () => [
  { id: 'teodor', name: 'Teodor Teddy', status: 'planned' },
  { id: 'bukken', name: 'Bukken Buster', status: 'planned' },
  { id: 'minny', name: 'Minny Sweater', status: 'in_progress' },
  { id: 'leah', name: 'Leahs kjole', status: 'done' },
]
const sharesOf = (stash_id: string) => db.tables.strikk_yarn_stash_project
  .filter(r => r.stash_id === stash_id).map(r => [r.project_id, r.skeins])

const { PATCH } = await import('./route')
const patch = (body: unknown) => PATCH(
  new NextRequest('https://app.test/api/strikk/garnlager/s1', { method: 'PATCH', body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: 's1' }) } as never,
)

beforeEach(() => {
  db.tables.strikk_project = projects()
  db.tables.strikk_yarn_stash = [{ id: 's1', skein_count: 8, leftover_g: null, uncertain_fields: [], uncertain_reasons: {} }]
  db.tables.strikk_yarn_stash_project = []
})

describe('PATCH /api/strikk/garnlager/[id] with project shares', () => {
  it('lets one row go to three projects', async () => {
    const res = await patch({ allocations: [
      { project_id: 'teodor', skeins: 1 }, { project_id: 'bukken', skeins: 1 }, { project_id: 'minny', skeins: 6 },
    ] })
    expect(res.status).toBe(200)
    expect(sharesOf('s1')).toEqual([['teodor', 1], ['bukken', 1], ['minny', 6]])
  })

  it('stores one share of every skein as the whole row', async () => {
    await patch({ allocations: [{ project_id: 'teodor', skeins: 8 }] })
    expect(sharesOf('s1')).toEqual([['teodor', null]])
  })

  it('refuses more skeins than the row has, and writes nothing', async () => {
    const res = await patch({ allocations: [{ project_id: 'teodor', skeins: 5 }, { project_id: 'bukken', skeins: 4 }] })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Prosjektene får 9 nøster, men raden har 8')
    expect(sharesOf('s1')).toEqual([])
  })

  it('refuses a done project', async () => {
    expect((await patch({ allocations: [{ project_id: 'leah', skeins: 1 }] })).status).toBe(400)
  })

  it('replaces the active shares and keeps a done project\'s share as history', async () => {
    db.tables.strikk_yarn_stash_project = [
      { stash_id: 's1', project_id: 'leah', skeins: 2 },
      { stash_id: 's1', project_id: 'teodor', skeins: 3 },
    ]
    expect((await patch({ allocations: [{ project_id: 'bukken', skeins: 2 }] })).status).toBe(200)
    expect(sharesOf('s1')).toEqual([['leah', 2], ['bukken', 2]])
    expect((await patch({ allocations: [] })).status).toBe(200)
    expect(sharesOf('s1')).toEqual([['leah', 2]])
  })

  it('refuses fewer skeins in the row than its projects have', async () => {
    db.tables.strikk_yarn_stash_project = [{ stash_id: 's1', project_id: 'teodor', skeins: 6 }]
    expect((await patch({ skein_count: 5 })).status).toBe(400)
    expect(db.tables.strikk_yarn_stash[0].skein_count).toBe(8)
    expect((await patch({ skein_count: 6 })).status).toBe(200)
    expect(db.tables.strikk_yarn_stash[0].skein_count).toBe(6)
  })
})
