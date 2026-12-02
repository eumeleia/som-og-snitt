import { describe, it, expect, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { expiredGroups, listTrash, moveToTrash, purgeGroup, restoreGroup, restoreOrder, TrashError } from './soppelkurv-server'

// In-memory Supabase with the foreign keys that matter here: cascade from a recipe, a
// project and a stash row to what hangs on them, «set null» from a project to its recipe, and
// an insert that fails when the row it points to is missing (as Postgres does).
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let removedFiles: string[]
const CASCADE: Record<string, [string, string][]> = {
  strikk_oppskrift: [['strikk_size', 'oppskrift_id'], ['strikk_yarn_line', 'oppskrift_id'], ['strikk_yarn_amount', 'oppskrift_id'], ['strikk_wish', 'oppskrift_id'], ['strikk_folder_recipe', 'oppskrift_id']],
  strikk_project: [['strikk_project_yarn', 'project_id'], ['strikk_project_photo', 'project_id'], ['strikk_project_counter', 'project_id'], ['strikk_yarn_stash_project', 'project_id']],
  strikk_project_counter: [['strikk_project_counter_note', 'counter_id']],
  strikk_yarn_stash: [['strikk_yarn_stash_project', 'stash_id']],
}
const FK: Record<string, [string, string][]> = {
  strikk_yarn_amount: [['size_id', 'strikk_size']],
  strikk_project_counter_note: [['counter_id', 'strikk_project_counter']],
  strikk_yarn_stash_project: [['stash_id', 'strikk_yarn_stash'], ['project_id', 'strikk_project']],
}
function remove(table: string, gone: Row[]) {
  tables[table] = (tables[table] ?? []).filter(r => !gone.includes(r))
  for (const [child, key] of CASCADE[table] ?? []) remove(child, (tables[child] ?? []).filter(c => gone.some(g => g.id === c[key])))
  if (table === 'strikk_oppskrift') for (const p of tables.strikk_project ?? []) if (gone.some(g => g.id === p.oppskrift_id)) p.oppskrift_id = null
}
// jsonb sorts object keys; so does this, so a restore cannot lean on insertion order.
const asJsonb = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort((a, b) => a.length - b.length || a.localeCompare(b)).map(k => [k, x[k]])) : x)))
function from(table: string) {
  let op = 'select'
  let value: unknown = null
  const filters: ((r: Row) => boolean)[] = []
  const field = (r: Row, c: string) => (c.includes('->>') ? (r[c.split('->>')[0]] as Row | undefined)?.[c.split('->>')[1]] : r[c])
  const run = () => {
    const rows = (tables[table] ??= [])
    const hit = rows.filter(r => filters.every(f => f(r)))
    if (op === 'update') hit.forEach(r => Object.assign(r, value))
    if (op === 'delete') remove(table, hit)
    if (op === 'insert') {
      const list = (Array.isArray(value) ? value : [value]) as Row[]
      for (const v of list) {
        if (table === 'strikk_yarn_amount' && 'amount_calc' in v) return { data: null, error: { message: 'cannot insert a non-DEFAULT value into column "amount_calc"' } }
        if (rows.some(r => r.id !== undefined && r.id === v.id)) return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
        for (const [col, target] of FK[table] ?? []) {
          if (v[col] && !(tables[target] ?? []).some(t => t.id === v[col])) return { data: null, error: { message: `violates foreign key constraint on ${col}` } }
        }
      }
      rows.push(...list.map(v => (table === 'soppelkurv' ? { id: crypto.randomUUID(), slettet_tid: new Date().toISOString(), ...asJsonb(v) } : { ...v })))
      return { data: list, error: null }
    }
    return { data: hit.map(r => ({ ...r })), error: null }
  }
  const q = {
    select: () => q,
    update: (v: Row) => { op = 'update'; value = v; return q },
    delete: () => { op = 'delete'; return q },
    insert: (v: unknown) => { op = 'insert'; value = v; return q },
    eq: (c: string, v: unknown) => { filters.push(r => field(r, c) === v); return q },
    in: (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return q },
    is: (c: string, v: null) => { filters.push(r => (r[c] ?? null) === v); return q },
    not: (c: string, _op: 'is', v: null) => { filters.push(r => (r[c] ?? null) !== v); return q },
    lt: (c: string, v: string) => { filters.push(r => typeof r[c] === 'string' && (r[c] as string) < v); return q },
    maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
  }
  return q
}
const db = {
  from,
  storage: { from: (bucket: string) => ({ remove: async (paths: string[]) => { removedFiles.push(...paths.map(p => `${bucket}/${p}`)); return { error: null } } }) },
} as unknown as SupabaseClient
const dbs = { admin: db, app: db }

beforeEach(() => {
  removedFiles = []
  tables = {
    strikk_oppskrift: [{ id: 'r1', title: 'Frej', thumbnail_path: 'r1.jpg' }, { id: 'r2', title: 'Iris', thumbnail_path: null }],
    strikk_size: [{ id: 'sz1', oppskrift_id: 'r1', label: 'M' }],
    strikk_yarn_line: [{ id: 'l1', oppskrift_id: 'r1', yarn_id: 'puno' }],
    strikk_yarn_amount: [{ id: 'a1', oppskrift_id: 'r1', size_id: 'sz1', amount: 200, amount_calc: 200 }],
    strikk_wish: [{ id: 'w1', oppskrift_id: 'r1', image_path: 'w1.jpg' }],
    strikk_folder_recipe: [{ folder_id: 'f1', oppskrift_id: 'r1' }],
    strikk_project: [
      { id: 'p1', name: 'Frej til meg', status: 'done', oppskrift_id: 'r1', cover_path: 'p1/cover.jpg' },
      { id: 'p2', name: 'Iris', status: 'in_progress', oppskrift_id: 'r2', cover_path: null },
    ],
    strikk_project_yarn: [{ id: 'py1', project_id: 'p1' }],
    strikk_project_photo: [{ id: 'ph1', project_id: 'p1', path: 'p1/photo.jpg' }],
    strikk_project_counter: [{ id: 'c1', project_id: 'p1' }],
    strikk_project_counter_note: [{ id: 'n1', counter_id: 'c1', note: 'øk' }],
    strikk_yarn_stash: [{ id: 's1', yarn_id: 'puno', color_number: '01', thumbnail_path: 's1.jpg' }],
    strikk_yarn_stash_project: [{ stash_id: 's1', project_id: 'p1', skeins: 2 }],
    strikk_yarn: [{ id: 'puno', brand: 'Rauma', name: 'Puno' }],
    soppelkurv: [],
    embroidery: [
      { id: 'm1', data: { navn: 'Hare', bundleId: 'b1', sizes: [{ pesUrl: 'https://x/m1.pes' }] }, slettet_tid: null, slettet_gruppe: null },
      { id: 'm2', data: { navn: 'Rev', bundleId: 'b1', sizes: [{ pesUrl: 'https://x/m2.pes' }], coverImage: 'https://x/m2.png' }, slettet_tid: null, slettet_gruppe: null },
      { id: 'm3', data: { navn: 'Ugle', sizes: [] }, slettet_tid: null, slettet_gruppe: null },
    ],
    embroidery_bundles: [{ id: 'b1', data: { navn: 'Skogsdyr' }, slettet_tid: null, slettet_gruppe: null }],
    recipes: [{ id: 'sy1', data: { name: 'Serena Shorts' }, slettet_tid: null, slettet_gruppe: null }],
    projects: [], inventory: [], techniques: [],
  }
})

describe('strikk recipe', () => {
  it('refuses while a planned or in-progress project uses it, naming the project', async () => {
    await expect(moveToTrash(dbs, 'strikk_oppskrift', 'r2')).rejects.toThrow(/brukes i «Iris»/)
    await expect(moveToTrash(dbs, 'strikk_oppskrift', 'r2')).rejects.toBeInstanceOf(TrashError)
    expect(tables.strikk_oppskrift.map(r => r.id)).toEqual(['r1', 'r2'])
  })

  it('moves the recipe and all that hangs on it to the trash, and restores it with the same ids and the done project linked again', async () => {
    const { gruppe, title } = await moveToTrash(dbs, 'strikk_oppskrift', 'r1')
    expect(title).toBe('Frej')
    expect(tables.strikk_oppskrift.map(r => r.id)).toEqual(['r2'])
    expect(tables.strikk_yarn_amount).toEqual([])
    expect(tables.strikk_project.find(p => p.id === 'p1')!.oppskrift_id).toBeNull()

    const r = await restoreGroup(dbs, gruppe)
    expect(r).toEqual({ restored: 1, skipped: [] })
    expect(tables.strikk_oppskrift.map(x => x.id).sort()).toEqual(['r1', 'r2'])
    expect(tables.strikk_yarn_amount.map(x => x.size_id)).toEqual(['sz1'])
    expect(tables.strikk_wish.map(x => x.id)).toEqual(['w1'])
    expect(tables.strikk_folder_recipe).toHaveLength(1)
    expect(tables.strikk_project.find(p => p.id === 'p1')!.oppskrift_id).toBe('r1')
    expect(tables.soppelkurv).toEqual([])
  })

  it('cannot restore the same thing twice', async () => {
    const { gruppe } = await moveToTrash(dbs, 'strikk_oppskrift', 'r1')
    const copy = { ...tables.soppelkurv[0], id: 'kopi' }
    await restoreGroup(dbs, gruppe)
    tables.soppelkurv.push(copy)
    await expect(restoreGroup(dbs, gruppe)).rejects.toThrow(/finnes allerede/)
  })
})

describe('strikk project and stash', () => {
  it('restores a project with its counter notes after the counters, though jsonb lost the order', async () => {
    expect(restoreOrder('strikk_project')).toEqual(['strikk_project_yarn', 'strikk_project_photo', 'strikk_project_counter', 'strikk_project_counter_note', 'strikk_yarn_stash_project'])
    const { gruppe } = await moveToTrash(dbs, 'strikk_project', 'p1')
    expect(tables.strikk_project_counter_note).toEqual([])
    expect(tables.strikk_yarn_stash_project).toEqual([])
    expect(removedFiles).toEqual([])
    expect(await restoreGroup(dbs, gruppe)).toEqual({ restored: 1, skipped: [] })
    expect(tables.strikk_project_counter_note.map(n => n.note)).toEqual(['øk'])
    expect(tables.strikk_yarn_stash_project).toHaveLength(1)
  })

  it('keeps the rest when a share points to a stash row that is gone, and names what was skipped', async () => {
    const { gruppe } = await moveToTrash(dbs, 'strikk_project', 'p1')
    tables.strikk_yarn_stash = []
    const r = await restoreGroup(dbs, gruppe)
    expect(r.restored).toBe(1)
    expect(r.skipped).toHaveLength(1)
    expect(r.skipped[0]).toMatch(/^strikk_yarn_stash_project: .*stash_id/)
    expect(tables.strikk_project_counter_note).toHaveLength(1)
  })

  it('removes the files only when the trash is emptied, and only those listed', async () => {
    const { gruppe } = await moveToTrash(dbs, 'strikk_project', 'p1')
    const s = await moveToTrash(dbs, 'strikk_yarn_stash', 's1')
    expect(s.title).toBe('Rauma Puno · 01')
    const r = await purgeGroup(dbs, gruppe)
    expect(r.rows).toBe(1)
    expect(removedFiles.sort()).toEqual(['strikk-covers/p1/cover.jpg', 'strikk-covers/p1/photo.jpg'])
    expect(tables.soppelkurv.map(e => e.kind)).toEqual(['strikk_yarn_stash'])
  })
})

describe('rows marked as deleted', () => {
  it('takes an embroidery set with its motifs, lists it as one, and brings back exactly that set', async () => {
    await moveToTrash(dbs, 'embroidery', 'm3')
    const { gruppe, title } = await moveToTrash(dbs, 'embroidery_bundles', 'b1')
    expect(title).toBe('Skogsdyr')
    expect(tables.embroidery.filter(m => m.slettet_gruppe === gruppe).map(m => m.id)).toEqual(['m1', 'm2'])
    const list = await listTrash(dbs)
    expect(list.map(e => [e.kind, e.title, e.extra]).sort()).toEqual([['embroidery', 'Ugle', 0], ['embroidery_bundles', 'Skogsdyr', 2]])
    expect(await restoreGroup(dbs, gruppe)).toEqual({ restored: 3, skipped: [] })
    expect(tables.embroidery.filter(m => m.slettet_tid === null).map(m => m.id)).toEqual(['m1', 'm2'])
    expect(tables.embroidery.find(m => m.id === 'm3')!.slettet_tid).not.toBeNull()
  })

  it('empties a set with the motif files, the way the old delete did', async () => {
    const { gruppe } = await moveToTrash(dbs, 'embroidery_bundles', 'b1')
    expect(await purgeGroup(dbs, gruppe)).toMatchObject({ rows: 3 })
    expect(removedFiles.sort()).toEqual(['embroidery-files/m1.pes', 'embroidery-files/m2.pes', 'embroidery-files/m2.png'])
    expect(tables.embroidery.map(m => m.id)).toEqual(['m3'])
  })

  it('does not mark a row twice', async () => {
    await moveToTrash(dbs, 'recipes', 'sy1')
    await expect(moveToTrash(dbs, 'recipes', 'sy1')).rejects.toThrow(/Fant ikke/)
  })

  it('chooses only groups in the trash older than 30 days', async () => {
    const old = new Date(Date.now() - 31 * 86400000).toISOString()
    await moveToTrash(dbs, 'recipes', 'sy1')
    const { gruppe } = await moveToTrash(dbs, 'embroidery', 'm3')
    tables.embroidery.find(m => m.id === 'm3')!.slettet_tid = old
    tables.embroidery.find(m => m.id === 'm1')!.slettet_tid = null
    expect(await expiredGroups(dbs, new Date())).toEqual([gruppe])
  })
})
