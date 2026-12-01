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
const merge = (keep_id: string, remove_id: string) => POST(
  new NextRequest('https://app.test/api/strikk/garnlager/merge', { method: 'POST', body: JSON.stringify({ keep_id, remove_id }) }),
)
const row = (id: string, skein_count: number) => ({
  id, skein_count, leftover_g: null, color_number: '02', color_name: 'Marsipan', note: null,
  uncertain_fields: [], uncertain_reasons: {}, source_images: [], thumbnail_path: null, status: 'godkjent',
})

beforeEach(() => {
  db.tables.strikk_project = projects()
  db.tables.strikk_yarn_stash = [row('a', 1), row('b', 1), row('c', 6)]
  db.tables.strikk_yarn_stash_project = [
    { stash_id: 'a', project_id: 'teodor', skeins: null },
    { stash_id: 'b', project_id: 'bukken', skeins: null },
    { stash_id: 'c', project_id: 'minny', skeins: null },
  ]
})

describe('POST /api/strikk/garnlager/merge', () => {
  it('makes the three split Daisy rows one row with all three projects', async () => {
    expect((await merge('a', 'b')).status).toBe(200)
    expect((await merge('a', 'c')).status).toBe(200)
    expect(db.tables.strikk_yarn_stash.map(r => [r.id, r.skein_count])).toEqual([['a', 8]])
    expect(sharesOf('a')).toEqual([['teodor', 1], ['bukken', 1], ['minny', 6]])
  })

  it('refuses two leftover-only rows in the same project, and changes nothing', async () => {
    db.tables.strikk_yarn_stash = [row('a', 0), row('b', 0)]
    db.tables.strikk_yarn_stash_project = [
      { stash_id: 'a', project_id: 'teodor', skeins: null },
      { stash_id: 'b', project_id: 'teodor', skeins: null },
    ]
    expect((await merge('a', 'b')).status).toBe(400)
    expect(db.tables.strikk_yarn_stash).toHaveLength(2)
  })
})
