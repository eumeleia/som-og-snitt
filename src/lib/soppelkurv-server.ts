// Søppelkurven på serveren: flytte til kurven, gjenopprette og tømme. Bare for API-rutene
// (service-nøkkelen). Se migrasjon 037 og src/lib/soppelkurv.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { COVER_BUCKET } from '@/app/strikk/_lib/projects'
import { THUMBNAIL_BUCKET } from '@/app/strikk/_lib/recipes'
import { WISH_BUCKET } from '@/app/strikk/_lib/folders'
import { beregnGrense, markedTitle, type MarkedKind, type StrikkKind, type TrashEntry, type TrashKind, isStrikkKind } from './soppelkurv'
import { hentAllePaginert } from './supabasePaginering'

type Row = Record<string, unknown>
interface FileRef { bucket: string; path: string }
// admin: the service key, for strikk and the soppelkurv table. app: the anon key, for the
// sewing, technique and embroidery tables, which the service key has no grant on (see
// migration 010); the sewing pages already write them with the anon key from the browser.
export interface TrashDb { admin: SupabaseClient; app: SupabaseClient }
export class TrashError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

// What hangs on each strikk row («on delete cascade»), in the order it is put back.
// strikk_project_counter_note hangs on the counters and is read through them.
const CHILDREN: Record<StrikkKind, { table: string; key: string }[]> = {
  strikk_oppskrift: [
    { table: 'strikk_size', key: 'oppskrift_id' },
    { table: 'strikk_yarn_line', key: 'oppskrift_id' },
    { table: 'strikk_yarn_amount', key: 'oppskrift_id' },
    { table: 'strikk_yarn_alternative', key: 'oppskrift_id' },
    { table: 'strikk_accessory', key: 'oppskrift_id' },
    { table: 'strikk_extraction_correction', key: 'oppskrift_id' },
    { table: 'strikk_folder_recipe', key: 'oppskrift_id' },
    { table: 'strikk_wish', key: 'oppskrift_id' },
    { table: 'strikk_chart', key: 'oppskrift_id' },
  ],
  strikk_project: [
    { table: 'strikk_project_yarn', key: 'project_id' },
    { table: 'strikk_project_photo', key: 'project_id' },
    { table: 'strikk_project_counter', key: 'project_id' },
    { table: 'strikk_yarn_stash_project', key: 'project_id' },
  ],
  strikk_yarn_stash: [
    { table: 'strikk_yarn_stash_project', key: 'stash_id' },
  ],
}
// Generated columns («generated always as … stored») cannot be inserted; Postgres computes
// them again. Every one in the strikk tables (migration 015).
const GENERATED: Record<string, string[]> = { strikk_yarn_amount: ['amount_calc'] }
const insertable = (table: string, list: Row[]): Row[] =>
  GENERATED[table] ? list.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !GENERATED[table].includes(k)))) : list

// Projects that pointed at a deleted recipe («on delete set null») are linked again on restore.
const RELINK = 'relink:strikk_project'
// The order the child tables go back in. jsonb does not keep key order, so it cannot come
// from the stored object.
export function restoreOrder(kind: StrikkKind): string[] {
  return CHILDREN[kind].flatMap(c => (c.table === 'strikk_project_counter' ? [c.table, 'strikk_project_counter_note'] : [c.table]))
}

async function rows(db: SupabaseClient, table: string, column: string, values: string[]): Promise<Row[]> {
  if (!values.length) return []
  const { data, error } = await db.from(table).select('*').in(column, values)
  // A table from a migration that is not run (e.g. an old database) has nothing to keep.
  if (error && /does not exist|Could not find the table/i.test(error.message)) return []
  if (error) throw new Error(`${table}: ${error.message}`)
  return (data ?? []) as Row[]
}

async function strikkSnapshot(db: SupabaseClient, kind: StrikkKind, id: string) {
  const [row] = await rows(db, kind, 'id', [id])
  if (!row) throw new TrashError('Fant ikke det som skulle slettes', 404)
  const rader: Record<string, Row[]> = { [kind]: [row] }
  for (const { table, key } of CHILDREN[kind]) {
    rader[table] = await rows(db, table, key, [id])
    if (table === 'strikk_project_counter') {
      rader.strikk_project_counter_note = await rows(db, 'strikk_project_counter_note', 'counter_id', rader[table].map(c => String(c.id)))
    }
  }
  const filer: FileRef[] = []
  let title = ''
  if (kind === 'strikk_oppskrift') {
    title = String(row.title ?? '')
    const projects = await rows(db, 'strikk_project', 'oppskrift_id', [id])
    const active = projects.filter(p => p.status === 'planned' || p.status === 'in_progress')
    if (active.length) {
      throw new TrashError(`«${title}» brukes i ${active.map(p => `«${p.name}»`).join(', ')}. Slett prosjektet eller bytt oppskrift i det først.`, 409)
    }
    rader[RELINK] = projects.map(p => ({ id: p.id }))
    if (row.thumbnail_path) filer.push({ bucket: THUMBNAIL_BUCKET, path: String(row.thumbnail_path) })
    for (const w of rader.strikk_wish) if (w.image_path) filer.push({ bucket: WISH_BUCKET, path: String(w.image_path) })
  } else if (kind === 'strikk_project') {
    title = String(row.name ?? '')
    if (row.cover_path) filer.push({ bucket: COVER_BUCKET, path: String(row.cover_path) })
    for (const p of rader.strikk_project_photo) filer.push({ bucket: COVER_BUCKET, path: String(p.path) })
  } else {
    const [yarn] = row.yarn_id ? await rows(db, 'strikk_yarn', 'id', [String(row.yarn_id)]) : []
    title = [yarn ? `${yarn.brand ?? ''} ${yarn.name ?? ''}`.trim() : 'Garn', row.color_number, row.color_name].filter(Boolean).join(' · ')
    if (row.thumbnail_path) filer.push({ bucket: THUMBNAIL_BUCKET, path: String(row.thumbnail_path) })
  }
  return { rader, filer, title: title || '(uten navn)' }
}

// Moves one thing to the trash. Embroidery sets take their motifs with them.
export async function moveToTrash({ admin: db, app }: TrashDb, kind: TrashKind, id: string): Promise<{ gruppe: string; title: string }> {
  const gruppe = crypto.randomUUID()
  if (isStrikkKind(kind)) {
    const snap = await strikkSnapshot(db, kind, id)
    const { error: insErr } = await db.from('soppelkurv').insert({ gruppe, kind, row_id: id, title: snap.title, rader: snap.rader, filer: snap.filer })
    if (insErr) throw new Error(`Klarte ikke legge i søppelkurven: ${insErr.message}`)
    const { error } = await db.from(kind).delete().eq('id', id)
    if (error) {
      await db.from('soppelkurv').delete().eq('gruppe', gruppe)
      throw new Error(`Klarte ikke slette: ${error.message}`)
    }
    return { gruppe, title: snap.title }
  }
  const mark = { slettet_tid: new Date().toISOString(), slettet_gruppe: gruppe }
  const { data, error } = await app.from(kind).update(mark).eq('id', id).is('slettet_tid', null).select('data').maybeSingle()
  if (error) throw new Error(`Klarte ikke slette: ${error.message}`)
  if (!data) throw new TrashError('Fant ikke det som skulle slettes', 404)
  if (kind === 'embroidery_bundles') {
    // The motifs of the set: bundleId inside their data.
    const { error: mErr } = await app.from('embroidery').update(mark).eq('data->>bundleId', id).is('slettet_tid', null)
    if (mErr) throw new Error(`Klarte ikke slette motivene i settet: ${mErr.message}`)
  }
  return { gruppe, title: markedTitle(kind, (data as { data: Record<string, unknown> }).data) }
}

// Puts a group back. Rows that can no longer go back (what they pointed to is gone) are
// skipped and named, rather than stopping the rest.
export async function restoreGroup({ admin: db, app }: TrashDb, gruppe: string): Promise<{ restored: number; skipped: string[] }> {
  const skipped: string[] = []
  let restored = 0
  const { data: entries, error } = await db.from('soppelkurv').select('*').eq('gruppe', gruppe)
  if (error) throw new Error(error.message)
  for (const e of entries ?? []) {
    const rader = e.rader as Record<string, Row[]>
    const [parent] = rader[e.kind] ?? []
    const { error: pErr } = await db.from(e.kind).insert(parent)
    if (pErr) throw new TrashError(/duplicate key/i.test(pErr.message)
      ? `«${e.title}» finnes allerede i appen og kan ikke gjenopprettes en gang til.`
      : `Klarte ikke gjenopprette «${e.title}»: ${pErr.message}`, 409)
    for (const table of restoreOrder(e.kind as StrikkKind)) {
      const list = rader[table] ?? []
      if (!list.length) continue
      const rowsIn = insertable(table, list)
      const { error: cErr } = await db.from(table).insert(rowsIn)
      if (!cErr) continue
      // One at a time, to keep what can be kept.
      for (const r of rowsIn) {
        const { error: rErr } = await db.from(table).insert(r)
        if (rErr) skipped.push(`${table}: ${rErr.message}`)
      }
    }
    const relink = (rader[RELINK] ?? []).map(p => String(p.id))
    if (relink.length) await db.from('strikk_project').update({ oppskrift_id: e.row_id }).in('id', relink).is('oppskrift_id', null)
    await db.from('soppelkurv').delete().eq('id', e.id)
    restored++
  }
  for (const kind of ['embroidery_bundles', 'embroidery', 'recipes', 'projects', 'inventory', 'techniques'] as MarkedKind[]) {
    // Counted by Postgres: a returned list stops at 1000 rows.
    const { count, error: uErr } = await app.from(kind).update({ slettet_tid: null, slettet_gruppe: null }, { count: 'exact' }).eq('slettet_gruppe', gruppe)
    if (uErr) throw new Error(`${kind}: ${uErr.message}`)
    restored += count ?? 0
  }
  return { restored, skipped }
}

// Moves everything one embroidery upload made (data.importId, see UploadModal) to the trash
// as one group: «Angre importen». Sets, their motifs and loose motifs alike.
export async function moveImportToTrash({ app }: TrashDb, importId: string): Promise<{ gruppe: string; title: string; rows: number }> {
  const gruppe = crypto.randomUUID()
  const mark = { slettet_tid: new Date().toISOString(), slettet_gruppe: gruppe }
  let rows = 0
  for (const kind of ['embroidery_bundles', 'embroidery'] as const) {
    const { count, error } = await app.from(kind).update(mark, { count: 'exact' }).eq('data->>importId', importId).is('slettet_tid', null)
    if (error) throw new Error(`Klarte ikke angre importen (${kind}): ${error.message}`)
    rows += count ?? 0
  }
  if (!rows) throw new TrashError('Fant ingenting fra denne importen', 404)
  const [sets, motifs] = await Promise.all([
    markedEmbroidery(app, 'embroidery_bundles', gruppe),
    markedEmbroidery(app, 'embroidery', gruppe),
  ])
  const [entry] = embroideryEntries(sets, motifs)
  return { gruppe, title: entry?.title ?? '(uten navn)', rows }
}

// Object name in embroidery-files from a public URL. getPublicUrl encodes the URL with
// encodeURI, while Storage keeps the name raw: removing by the encoded name hits nothing and
// still answers «ok», so names with spaces or æøå were never removed.
const EMBROIDERY_PUBLIC = '/object/public/embroidery-files/'
export function embroideryObjectName(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null
  const i = url.indexOf(EMBROIDERY_PUBLIC)
  const raw = i === -1 ? url.split('/').pop() : url.slice(i + EMBROIDERY_PUBLIC.length)
  if (!raw) return null
  try { return decodeURIComponent(raw) } catch { return raw }
}

// The files of an embroidery motif in embroidery-files, the same as the old delete removed.
function embroideryFiles(data: Record<string, unknown>): FileRef[] {
  const names: string[] = []
  for (const s of (data.sizes as { pesUrl?: string }[] | undefined) ?? []) { const f = embroideryObjectName(s.pesUrl); if (f) names.push(f) }
  for (const k of ['coverImage', 'customImage']) { const f = embroideryObjectName(data[k]); if (f) names.push(f) }
  return names.map(path => ({ bucket: 'embroidery-files', path }))
}

// Storage takes at most this many paths per remove().
export const REMOVE_BATCH = 1000

// Empties a group for good: rows and files. Sewing files in project-images are left to the
// orphan clean-up (/api/opprydding), as the old delete did.
export async function purgeGroup({ admin: db, app }: TrashDb, gruppe: string): Promise<{ rows: number; files: FileRef[] }> {
  const byBucket = new Map<string, Set<string>>()
  const add = (f: FileRef) => byBucket.set(f.bucket, (byBucket.get(f.bucket) ?? new Set()).add(f.path))
  let count = 0
  const { data: entries, error } = await db.from('soppelkurv').select('id, filer').eq('gruppe', gruppe)
  if (error) throw new Error(error.message)
  for (const e of entries ?? []) for (const f of (e.filer as FileRef[]) ?? []) add(f)
  for (const m of await markedEmbroidery(app, 'embroidery', gruppe)) for (const f of embroideryFiles(m.data ?? {})) add(f)
  for (const kind of ['embroidery', 'embroidery_bundles', 'recipes', 'projects', 'inventory', 'techniques'] as MarkedKind[]) {
    const { count: n, error: dErr } = await app.from(kind).delete({ count: 'exact' }).eq('slettet_gruppe', gruppe).not('slettet_tid', 'is', null)
    if (dErr) throw new Error(`${kind}: ${dErr.message}`)
    count += n ?? 0
  }
  if (entries?.length) {
    const { count: n, error: sErr } = await db.from('soppelkurv').delete({ count: 'exact' }).eq('gruppe', gruppe)
    if (sErr) throw new Error(sErr.message)
    count += n ?? 0
  }
  const files: FileRef[] = []
  let removed = 0
  for (const [bucket, set] of byBucket) {
    const paths = [...set]
    for (const path of paths) files.push({ bucket, path })
    for (let i = 0; i < paths.length; i += REMOVE_BATCH) {
      // embroidery-files was always emptied from the browser, with the anon key.
      const { data, error: fErr } = await (bucket === 'embroidery-files' ? app : db).storage.from(bucket).remove(paths.slice(i, i + REMOVE_BATCH))
      if (fErr) console.error('[soppelkurv] filer', bucket, fErr.message)
      removed += data?.length ?? 0
    }
  }
  // remove() answers «ok» also for names it did not find, so what it removed is the measure.
  console.log('[soppelkurv] tømt', gruppe, { rader: count, filer: files.length, fjernet: removed })
  if (removed < files.length) console.warn(`[soppelkurv] ${gruppe}: remove() fjernet ${removed} av ${files.length} filer`)
  return { rows: count, files }
}

interface MarkedRow { id: string; data: Record<string, unknown> | null; slettet_tid: string; slettet_gruppe: string; created_at?: string }

// Embroidery rows in the trash, paged: a font upload alone can be over 1000 motifs, and
// PostgREST answers at most 1000 rows per request. Oldest first, so «første» is the first made.
async function markedEmbroidery(app: SupabaseClient, kind: 'embroidery' | 'embroidery_bundles', gruppe?: string, before?: string): Promise<MarkedRow[]> {
  const { data, error } = await hentAllePaginert<MarkedRow>((fra, til) => {
    let q = app.from(kind).select('id, data, slettet_tid, slettet_gruppe, created_at').not('slettet_tid', 'is', null)
    if (gruppe) q = q.eq('slettet_gruppe', gruppe)
    if (before) q = q.lt('slettet_tid', before)
    return q.order('created_at', { ascending: true }).order('id', { ascending: true }).range(fra, til)
  }, ['created_at', 'id'])
  if (error) throw new Error(`${kind}: ${error.message}`)
  return data
}

// «Hare», «Hare og 1 annet motiv», «Hare og 4 andre motiver».
export function groupTitle(names: string[], noun: 'motiv' | 'sett'): string {
  if (names.length <= 1) return names[0] ?? '(uten navn)'
  const n = names.length - 1
  const rest = n === 1 ? `annet ${noun}` : `andre ${noun === 'motiv' ? 'motiver' : 'sett'}`
  return `${names[0]} og ${n} ${rest}`
}

// One trash entry per group. A group with sets shows as the set(s) with their motifs; a
// group of loose motifs (an undone import) as one entry, not one per motif.
export function embroideryEntries(sets: MarkedRow[], motifs: MarkedRow[]): TrashEntry[] {
  const byGroup = (list: MarkedRow[]) => {
    const m = new Map<string, MarkedRow[]>()
    for (const r of list) m.set(String(r.slettet_gruppe), [...(m.get(String(r.slettet_gruppe)) ?? []), r])
    return m
  }
  const setGroups = byGroup(sets)
  const motifGroups = byGroup(motifs)
  const out: TrashEntry[] = []
  for (const [gruppe, list] of setGroups) {
    out.push({ gruppe, kind: 'embroidery_bundles', title: groupTitle(list.map(s => markedTitle('embroidery_bundles', s.data)), 'sett'), extra: motifGroups.get(gruppe)?.length ?? 0, slettet_tid: list[0].slettet_tid })
  }
  for (const [gruppe, list] of motifGroups) {
    if (setGroups.has(gruppe)) continue
    out.push({ gruppe, kind: 'embroidery', title: groupTitle(list.map(m => markedTitle('embroidery', m.data)), 'motiv'), extra: 0, slettet_tid: list[0].slettet_tid })
  }
  return out
}

// Every group older than 30 days. Only what is in the trash is ever chosen.
export async function expiredGroups({ admin: db, app }: TrashDb, now: Date): Promise<string[]> {
  const limit = beregnGrense(now).toISOString()
  const groups = new Set<string>()
  const { data, error } = await db.from('soppelkurv').select('gruppe').lt('slettet_tid', limit)
  if (error) throw new Error(error.message)
  for (const r of data ?? []) groups.add(String(r.gruppe))
  for (const kind of ['recipes', 'projects', 'inventory', 'techniques'] as MarkedKind[]) {
    const { data: m, error: mErr } = await app.from(kind).select('slettet_gruppe').lt('slettet_tid', limit).not('slettet_gruppe', 'is', null)
    if (mErr) throw new Error(`${kind}: ${mErr.message}`)
    for (const r of m ?? []) groups.add(String(r.slettet_gruppe))
  }
  for (const kind of ['embroidery', 'embroidery_bundles'] as const) {
    for (const r of await markedEmbroidery(app, kind, undefined, limit)) if (r.slettet_gruppe) groups.add(String(r.slettet_gruppe))
  }
  return [...groups]
}

export async function listTrash({ admin: db, app }: TrashDb): Promise<TrashEntry[]> {
  const out: TrashEntry[] = []
  const { data, error } = await db.from('soppelkurv').select('gruppe, kind, title, slettet_tid')
  if (error) throw new Error(error.message)
  for (const r of data ?? []) out.push({ gruppe: r.gruppe, kind: r.kind, title: r.title, extra: 0, slettet_tid: r.slettet_tid })
  const [sets, motifs] = await Promise.all([markedEmbroidery(app, 'embroidery_bundles'), markedEmbroidery(app, 'embroidery')])
  out.push(...embroideryEntries(sets, motifs))
  for (const kind of ['recipes', 'projects', 'inventory', 'techniques'] as MarkedKind[]) {
    const { data: m, error: mErr } = await app.from(kind).select('id, data, slettet_tid, slettet_gruppe').not('slettet_tid', 'is', null)
    if (mErr) throw new Error(`${kind}: ${mErr.message}`)
    for (const r of m ?? []) out.push({ gruppe: String(r.slettet_gruppe), kind, title: markedTitle(kind, r.data), extra: 0, slettet_tid: r.slettet_tid })
  }
  return out.sort((a, b) => Date.parse(b.slettet_tid) - Date.parse(a.slettet_tid))
}
