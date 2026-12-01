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

const { POST } = await import('./route')
const complete = (id: string, leftovers: unknown[] = []) => POST(
  new NextRequest(`https://app.test/api/strikk/projects/${id}/complete`, { method: 'POST', body: JSON.stringify({ leftovers }) }),
  { params: Promise.resolve({ id }) } as never,
)
const stash = (id: string) => db.tables.strikk_yarn_stash.find(r => r.id === id)!

beforeEach(() => {
  db.tables.strikk_project = projects()
  db.tables.strikk_yarn_stash = [
    { id: 'daisy', skein_count: 8, leftover_g: null, yarn_id: 'y', color_number: '02', color_name: 'Marsipan', thumbnail_path: null },
    { id: 'rest', skein_count: 1, leftover_g: 20, yarn_id: 'y', color_number: '03', color_name: null, thumbnail_path: null },
  ]
  db.tables.strikk_yarn_stash_project = [
    { stash_id: 'daisy', project_id: 'minny', skeins: 6 },
    { stash_id: 'daisy', project_id: 'teodor', skeins: 1 },
    { stash_id: 'rest', project_id: 'minny', skeins: null },
  ]
})

describe('POST /api/strikk/projects/[id]/complete', () => {
  it('takes the project\'s skeins off each row and leaves other projects\' shares', async () => {
    expect((await complete('minny')).status).toBe(200)
    expect(stash('daisy')).toMatchObject({ skein_count: 2 })
    expect(stash('rest')).toMatchObject({ skein_count: 0, leftover_g: null })
    expect(sharesOf('daisy')).toEqual([['minny', 6], ['teodor', 1]])
    expect(db.tables.strikk_project.find(p => p.id === 'minny')).toMatchObject({ status: 'done' })
  })

  it('puts leftovers back as new rows, only for yarn the project had', async () => {
    await complete('minny', [{ stash_id: 'daisy', skein_count: 1, leftover_g: 0 }, { stash_id: 'other', skein_count: 1, leftover_g: 0 }])
    const added = db.tables.strikk_yarn_stash.filter(r => r.note === 'Rest fra Minny Sweater')
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ color_number: '02', skein_count: 1, status: 'godkjent' })
  })

  it('refuses a project that is done already, so nothing is taken twice', async () => {
    expect((await complete('leah')).status).toBe(409)
  })
})
