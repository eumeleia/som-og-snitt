import { describe, it, expect, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { REMOVE_BATCH, embroideryObjectName, expiredGroups, groupTitle, listTrash, moveImportToTrash, moveToTrash, purgeGroup, restoreGroup, restoreOrder, TrashError } from './soppelkurv-server'

// In-memory Supabase with the foreign keys that matter here: cascade from a recipe, a
// project and a stash row to what hangs on them, «set null» from a project to its recipe, and
// an insert that fails when the row it points to is missing (as Postgres does). Like
// PostgREST it answers at most 1000 rows per select; like Storage, remove() takes at most
// 1000 paths and reports only the objects it found, by their raw names.
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let removedFiles: string[]
let removeCalls: number[]
let stored: Set<string>
const MAX_ROWS = 1000
const CASCADE: Record<string, [string, string][]> = {
  strikk_oppskrift: [['strikk_size', 'oppskrift_id'], ['strikk_yarn_line', 'oppskrift_id'], ['strikk_yarn_amount', 'oppskrift_id'], ['strikk_wish', 'oppskrift_id'], ['strikk_folder_recipe', 'oppskrift_id'], ['strikk_chart', 'oppskrift_id']],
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
  let wantCount = false
  let returning = false
  let range: [number, number] | null = null
  const orders: [string, boolean][] = []
  const filters: ((r: Row) => boolean)[] = []
  const field = (r: Row, c: string) => (c.includes('->>') ? (r[c.split('->>')[0]] as Row | undefined)?.[c.split('->>')[1]] : r[c])
  const run = () => {
    const rows = (tables[table] ??= [])
    const hit = rows.filter(r => filters.every(f => f(r)))
    const count = wantCount ? hit.length : null
    // Without .select() a write answers no rows, as PostgREST does («return=minimal»).
    const written = () => (returning ? hit.map(r => ({ ...r })) : null)
    if (op === 'update') { hit.forEach(r => Object.assign(r, value)); return { data: written(), error: null, count } }
    if (op === 'delete') { remove(table, hit); return { data: written(), error: null, count } }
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
    const sorted = [...hit].sort((a, b) => {
      for (const [c, asc] of orders) {
        const x = String(a[c] ?? ''), y = String(b[c] ?? '')
        if (x !== y) return (x < y ? -1 : 1) * (asc ? 1 : -1)
      }
      return 0
    })
    const page = (range ? sorted.slice(range[0], range[1] + 1) : sorted).slice(0, MAX_ROWS)
    return { data: page.map(r => ({ ...r })), error: null, count }
  }
  const q = {
    select: (_cols?: string, opts?: { count?: string }) => { if (op === 'select') wantCount = !!opts?.count; else returning = true; return q },
    update: (v: Row, opts?: { count?: string }) => { op = 'update'; value = v; wantCount = !!opts?.count; return q },
    delete: (opts?: { count?: string }) => { op = 'delete'; wantCount = !!opts?.count; return q },
    order: (c: string, o?: { ascending?: boolean }) => { orders.push([c, o?.ascending !== false]); return q },
    range: (a: number, b: number) => { range = [a, b]; return q },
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
  storage: {
    from: (bucket: string) => ({
      remove: async (paths: string[]) => {
        if (paths.length > MAX_ROWS) return { data: null, error: { message: 'too many paths' } }
        removeCalls.push(paths.length)
        removedFiles.push(...paths.map(p => `${bucket}/${p}`))
        const found = paths.filter(p => stored.delete(`${bucket}/${p}`))
        return { data: found.map(name => ({ name })), error: null }
      },
    }),
  },
} as unknown as SupabaseClient
const dbs = { admin: db, app: db }

beforeEach(() => {
  removedFiles = []
  removeCalls = []
  stored = new Set()
  tables = {
    strikk_oppskrift: [{ id: 'r1', title: 'Frej', thumbnail_path: 'r1.jpg' }, { id: 'r2', title: 'Iris', thumbnail_path: null }],
    strikk_size: [{ id: 'sz1', oppskrift_id: 'r1', label: 'M' }],
    strikk_yarn_line: [{ id: 'l1', oppskrift_id: 'r1', yarn_id: 'puno' }],
    strikk_yarn_amount: [{ id: 'a1', oppskrift_id: 'r1', size_id: 'sz1', amount: 200, amount_calc: 200 }],
    strikk_wish: [{ id: 'w1', oppskrift_id: 'r1', image_path: 'w1.jpg' }],
    strikk_folder_recipe: [{ folder_id: 'f1', oppskrift_id: 'r1' }],
    strikk_chart: [{ id: 'ch1', oppskrift_id: 'r1', label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3, rows: 24, pdf_sha256: 'abc' }],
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
    expect(tables.strikk_chart).toEqual([])
    expect(tables.strikk_project.find(p => p.id === 'p1')!.oppskrift_id).toBeNull()

    const r = await restoreGroup(dbs, gruppe)
    expect(r).toEqual({ restored: 1, skipped: [] })
    expect(tables.strikk_oppskrift.map(x => x.id).sort()).toEqual(['r1', 'r2'])
    expect(tables.strikk_yarn_amount.map(x => x.size_id)).toEqual(['sz1'])
    expect(tables.strikk_wish.map(x => x.id)).toEqual(['w1'])
    expect(tables.strikk_chart).toEqual([{ id: 'ch1', oppskrift_id: 'r1', label: 'Diagram A', page: 2, x: 0.1, y: 0.2, w: 0.5, h: 0.3, rows: 24, pdf_sha256: 'abc' }])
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

// What getPublicUrl gives for an object in embroidery-files: the raw name, run through encodeURI.
const publicUrl = (name: string) => encodeURI(`https://p.supabase.co/storage/v1/object/public/embroidery-files/${name}`)

describe('embroidery file names', () => {
  it('decodes the object name from the public URL, so names with spaces and æøå are found', () => {
    expect(embroideryObjectName(publicUrl('1-ab-Hare med blåbær.PES'))).toBe('1-ab-Hare med blåbær.PES')
    expect(embroideryObjectName(publicUrl('1-ab-Sø%te.pes'))).toBe('1-ab-Sø%te.pes')
    expect(embroideryObjectName('https://p.supabase.co/storage/v1/object/public/embroidery-files/1-ab-%E0%A4%A.pes')).toBe('1-ab-%E0%A4%A.pes')
    expect(embroideryObjectName('https://x/m1.pes')).toBe('m1.pes')
    expect(embroideryObjectName('')).toBeNull()
    expect(embroideryObjectName(undefined)).toBeNull()
  })

  it('names a group of loose motifs after the first', () => {
    expect(groupTitle(['Hare'], 'motiv')).toBe('Hare')
    expect(groupTitle(['Hare', 'Rev'], 'motiv')).toBe('Hare og 1 annet motiv')
    expect(groupTitle(['Hare', 'Rev', 'Ugle'], 'motiv')).toBe('Hare og 2 andre motiver')
  })
})

describe('a group of more than 1000 motifs', () => {
  const N = 1500
  beforeEach(() => {
    const t = new Date(Date.now() - 86400000).toISOString()
    const shared = 'embroidery-rendered-1-felles bilde.jpg'
    stored.add(`embroidery-files/${shared}`)
    for (let i = 0; i < N; i++) {
      const name = `${1000 + i}-x-Bokstav ${i} æøå.PES`
      stored.add(`embroidery-files/${name}`)
      tables.embroidery.push({
        id: `f${String(i).padStart(4, '0')}`, created_at: t,
        data: { navn: `Bokstav ${i}`, bundleId: 'font', sizes: [{ pesUrl: publicUrl(name) }], coverImage: publicUrl(shared) },
        slettet_tid: t, slettet_gruppe: 'stor',
      })
    }
    tables.embroidery_bundles.push({ id: 'font', created_at: t, data: { navn: 'Feilimport 4. desember, del 1' }, slettet_tid: t, slettet_gruppe: 'stor' })
  })

  it('lists it as one set with every motif counted', async () => {
    const entry = (await listTrash(dbs)).find(e => e.gruppe === 'stor')!
    expect(entry).toMatchObject({ kind: 'embroidery_bundles', title: 'Feilimport 4. desember, del 1', extra: N })
  })

  it('restores every row', async () => {
    expect(await restoreGroup(dbs, 'stor')).toEqual({ restored: N + 1, skipped: [] })
    expect(tables.embroidery.filter(m => m.slettet_gruppe === 'stor')).toHaveLength(0)
  })

  it('empties every row and every file, at most 1000 files per remove() and each file once', async () => {
    const r = await purgeGroup(dbs, 'stor')
    expect(r.rows).toBe(N + 1)
    expect(r.files).toHaveLength(N + 1)
    expect(tables.embroidery.filter(m => m.slettet_gruppe === 'stor')).toHaveLength(0)
    expect(tables.embroidery_bundles).toHaveLength(1)
    expect(removeCalls).toEqual([REMOVE_BATCH, N + 1 - REMOVE_BATCH])
    expect([...stored]).toEqual([])
  })

  it('is chosen when it is older than 30 days', async () => {
    const old = new Date(Date.now() - 31 * 86400000).toISOString()
    for (const m of tables.embroidery) if (m.slettet_gruppe === 'stor') m.slettet_tid = old
    expect(await expiredGroups(dbs, new Date())).toEqual(['stor'])
  })
})

describe('trash list', () => {
  it('shows loose motifs deleted together as one entry, and a set as before', async () => {
    const t = new Date().toISOString()
    tables.embroidery.push(
      { id: 'l1', created_at: '2026-12-04T10:00:00Z', data: { navn: 'Hare' }, slettet_tid: t, slettet_gruppe: 'g' },
      { id: 'l2', created_at: '2026-12-04T10:00:01Z', data: { navn: 'Rev' }, slettet_tid: t, slettet_gruppe: 'g' },
      { id: 'l3', created_at: '2026-12-04T10:00:02Z', data: { navn: 'Ugle' }, slettet_tid: t, slettet_gruppe: 'g' },
      { id: 'l4', created_at: '2026-12-04T10:00:00Z', data: { navn: 'Mus' }, slettet_tid: t, slettet_gruppe: 'h' },
    )
    await moveToTrash(dbs, 'embroidery_bundles', 'b1')
    const list = (await listTrash(dbs)).map(e => [e.kind, e.title, e.extra]).sort()
    expect(list).toEqual([['embroidery', 'Hare og 2 andre motiver', 0], ['embroidery', 'Mus', 0], ['embroidery_bundles', 'Skogsdyr', 2]])
  })
})

describe('undo an import', () => {
  beforeEach(() => {
    tables.embroidery_bundles.push({ id: 'ib', data: { navn: 'Alfabet', importId: 'imp' }, slettet_tid: null, slettet_gruppe: null })
    tables.embroidery.push(
      { id: 'i1', created_at: '2026-12-04T10:00:00Z', data: { navn: 'A', bundleId: 'ib', importId: 'imp' }, slettet_tid: null, slettet_gruppe: null },
      { id: 'i2', created_at: '2026-12-04T10:00:01Z', data: { navn: 'B', bundleId: 'ib', importId: 'imp' }, slettet_tid: null, slettet_gruppe: null },
      // Split out as a variant: no bundle, the same import.
      { id: 'i3', created_at: '2026-12-04T10:00:02Z', data: { navn: 'B variant', importId: 'imp' }, slettet_tid: null, slettet_gruppe: null },
      { id: 'o1', created_at: '2026-12-04T10:00:03Z', data: { navn: 'Annen import', importId: 'annen' }, slettet_tid: null, slettet_gruppe: null },
    )
  })

  it('moves everything with the importId to the trash as one group, with one time, and «Angre» brings it back', async () => {
    const r = await moveImportToTrash(dbs, 'imp')
    expect(r).toMatchObject({ title: 'Alfabet', rows: 4 })
    const marked = [...tables.embroidery, ...tables.embroidery_bundles].filter(x => x.slettet_gruppe === r.gruppe)
    expect(marked.map(x => x.id).sort()).toEqual(['i1', 'i2', 'i3', 'ib'])
    expect(new Set(marked.map(x => x.slettet_tid)).size).toBe(1)
    expect(tables.embroidery.find(m => m.id === 'o1')!.slettet_tid).toBeNull()
    expect((await listTrash(dbs)).filter(e => e.gruppe === r.gruppe)).toEqual([
      expect.objectContaining({ kind: 'embroidery_bundles', title: 'Alfabet', extra: 3 }),
    ])

    expect(await restoreGroup(dbs, r.gruppe)).toEqual({ restored: 4, skipped: [] })
    expect(marked.every(x => x.slettet_tid === null && x.slettet_gruppe === null)).toBe(true)
  })

  it('names a loose import after its first motif', async () => {
    const r = await moveImportToTrash(dbs, 'annen')
    expect(r).toMatchObject({ title: 'Annen import', rows: 1 })
  })

  it('answers 404 when nothing has the importId', async () => {
    await expect(moveImportToTrash(dbs, 'ingen')).rejects.toMatchObject({ status: 404 })
  })
})
