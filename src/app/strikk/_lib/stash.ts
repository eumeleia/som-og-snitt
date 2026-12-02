// Garnlageret i Strikk (strikk_yarn_stash, migration 024): hva Maria faktisk har liggende,
// én rad per garn og farge. Registrert fra bilder, se docs/garnlager-registrering.md. Pure,
// with no imports, so the app, the tests and scripts/strikk can all load it.

export const STASH_STATUSES = ['til_gjennomgang', 'godkjent'] as const
export type StashStatus = typeof STASH_STATUSES[number]

// status: 'draft' is «Ikke slått opp» (strikk_yarn, migration 017).
export interface StashYarnRef { id: string; brand: string; name: string; discontinued: boolean; status?: string }
// Status er en av strikk_project sine ('planned', 'in_progress', 'done') — holdt som ren
// tekst her (ikke importert fra _lib/projects) for å beholde denne fila uten avhengigheter.
export interface StashProjectRef { id: string; name: string; status: string }

export interface StashData {
  color_number: string | null
  color_name: string | null
  skein_count: number
  leftover_g: number | null
  // Parti; migration 028. Missing from rows read before it was run.
  dye_lot?: string | null
  note: string | null
  uncertain_fields: string[]
  uncertain_reasons: Record<string, string>
}

// One project's share of a row (strikk_yarn_stash_project, migration 035). skeins null is
// the whole row, a leftover in grams included; such a row has no other active project. A
// share in a done project is history: its skeins left skein_count when the project was done.
export interface StashAllocation {
  project_id: string
  skeins: number | null
  strikk_project: StashProjectRef | null
}

export interface StashRow extends StashData {
  id: string
  yarn_id: string | null
  thumbnail_path: string | null
  source_images: string[]
  status: StashStatus
  approved_at: string | null
  created_at: string
  updated_at: string
  strikk_yarn: StashYarnRef | null
  allocations: StashAllocation[]
}

export const STASH_SELECT =
  'id, yarn_id, color_number, color_name, skein_count, leftover_g, thumbnail_path, source_images, note, ' +
  'uncertain_fields, uncertain_reasons, status, approved_at, created_at, updated_at, ' +
  'strikk_yarn(id, brand, name, discontinued, status), ' +
  'allocations:strikk_yarn_stash_project(project_id, skeins, strikk_project(id, name, status))'

// The same with the dye lot (parti), once migration 028 has added the column.
export const STASH_SELECT_WITH_LOT = STASH_SELECT.replace('note, ', 'note, dye_lot, ')
// Tried in turn until one works, so the stash still loads before migration 028 is run.
export const STASH_SELECTS = [STASH_SELECT_WITH_LOT, STASH_SELECT]

// The least of a share the helpers below need, so «Hva vil du strikke?» can use them too.
interface ShareLike { skeins: number | null; strikk_project: { status: string } | null }
type AllocRow = Pick<StashRow, 'skein_count'> & { allocations?: ShareLike[] | null }

export const isActiveProject = (p: { status: string } | null | undefined): boolean =>
  p?.status === 'planned' || p?.status === 'in_progress'

// Shares in planned and in-progress projects; done ones are history.
export function activeAllocations<A extends ShareLike>(row: { allocations?: A[] | null }): A[] {
  return (row.allocations ?? []).filter(a => isActiveProject(a.strikk_project))
}

// Skeins a share stands for: its own count, or the whole row.
export function allocationSkeins(row: Pick<StashRow, 'skein_count'>, a: Pick<StashAllocation, 'skeins'>): number {
  return a.skeins ?? row.skein_count
}

// Skeins not set aside for any active project.
export function freeSkeins(row: AllocRow): number {
  const active = activeAllocations(row)
  if (active.some(a => a.skeins === null)) return 0
  return Math.max(0, row.skein_count - active.reduce((n, a) => n + (a.skeins ?? 0), 0))
}

// «3 nøster er tilknyttet …» for the ✱ panel and the project.
export function skeinsText(n: number): string {
  const v = String(n).replace('.', ',')
  return `${v} nøste${n === 1 ? '' : 'r'}`
}

// Active shares as sent to PATCH /api/strikk/garnlager/[id]: the whole list replaces the
// row's active shares; done ones are kept.
export interface AllocationInput { project_id: string; skeins: number | null }

export function parseAllocations(v: unknown): AllocationInput[] | { error: string } {
  if (!Array.isArray(v)) return { error: 'allocations må være en liste' }
  const out: AllocationInput[] = []
  for (const item of v) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (typeof r.project_id !== 'string' || !r.project_id) return { error: 'Hver tildeling må ha et prosjekt' }
    if (r.skeins !== null && (typeof r.skeins !== 'number' || !Number.isFinite(r.skeins))) return { error: 'Nøster må være tall eller null' }
    out.push({ project_id: r.project_id, skeins: r.skeins as number | null })
  }
  return out
}

// What is wrong with a row's active shares, or null. A single share of every skein is the
// whole row (null), so it follows the row when skeins are added, as before migration 035.
export function checkAllocations(total: number, allocs: AllocationInput[]): { allocs: AllocationInput[] } | { error: string } {
  const ids = new Set<string>()
  for (const a of allocs) {
    if (ids.has(a.project_id)) return { error: 'Samme prosjekt står to ganger' }
    ids.add(a.project_id)
    if (a.skeins !== null && a.skeins <= 0) return { error: 'Antall nøster til et prosjekt må være mer enn 0' }
  }
  if (allocs.length > 1 && allocs.some(a => a.skeins === null)) return { error: 'Hele raden kan bare tildeles ett prosjekt' }
  const sum = allocs.reduce((n, a) => n + (a.skeins ?? 0), 0)
  if (sum > total) return { error: `Prosjektene får ${String(sum).replace('.', ',')} nøster, men raden har ${String(total).replace('.', ',')}` }
  if (allocs.length === 1 && allocs[0].skeins !== null && allocs[0].skeins >= total) return { allocs: [{ ...allocs[0], skeins: null }] }
  return { allocs }
}

// PostgREST's code for a column that does not exist (yet).
export const MISSING_COLUMN = '42703'

export const AMOUNT_UNITS = ['skeins', 'grams'] as const
export type AmountUnit = typeof AMOUNT_UNITS[number]

export interface NewStashInput {
  yarn_id: string | null
  brand: string
  name: string
  color_name: string | null
  color_number: string | null
  dye_lot: string | null
  amount: number
  unit: AmountUnit
}

// A yarn Maria adds herself in Lager: from the catalogue (yarn_id) or a new yarn by
// brand and name. Amount in skeins or grams; grams go in leftover_g.
export function parseNewStash(body: unknown): NewStashInput | { error: string } {
  const r = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const text = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() || null : null)
  const yarn_id = text('yarn_id')
  const brand = text('brand') ?? ''
  const name = text('name') ?? ''
  if (!yarn_id && !name) return { error: 'Velg et garn fra katalogen, eller skriv inn navnet på et nytt garn' }
  const amount = typeof r.amount === 'number' ? r.amount : Number(String(r.amount ?? '').replace(',', '.'))
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Skriv inn hvor mange nøster eller gram' }
  const unit = r.unit === 'grams' ? 'grams' : r.unit === 'skeins' ? 'skeins' : null
  if (!unit) return { error: 'Velg nøster eller gram' }
  return { yarn_id, brand, name, color_name: text('color_name'), color_number: text('color_number'), dye_lot: text('dye_lot'), amount, unit }
}

// The parti, from its own column or, before migration 028, from the note it was put in.
export function dyeLotOf(row: Pick<StashData, 'dye_lot' | 'note'>): string | null {
  if (row.dye_lot) return row.dye_lot
  return row.note?.match(/(?:^|\n)Parti: (.+)/)?.[1]?.trim() ?? null
}

export const LAGER_STATUSES = ['ledig', 'planlagt', 'brukes'] as const
export type LagerStatus = typeof LAGER_STATUSES[number]
export const LAGER_STATUS_LABEL: Record<LagerStatus, string> = { ledig: 'Ledig', planlagt: 'Planlagt', brukes: 'Brukes' }

// The Lager status filter (ledig/planlagt/brukes): every part the row has. Free skeins are
// ledig, a planned project's share planlagt, an in-progress one's brukes. A row with nothing
// left (no skeins, no leftover) and no active share is used up and shown nowhere (an empty
// list), also when the done project it went to has been deleted and its share with it.
export function stashStatuses(row: AllocRow & Pick<StashRow, 'leftover_g'>): LagerStatus[] {
  const active = activeAllocations(row)
  if (active.length === 0) {
    const usedUp = row.skein_count <= 0 && !(row.leftover_g && row.leftover_g > 0)
    return usedUp ? [] : ['ledig']
  }
  const out: LagerStatus[] = []
  if (freeSkeins(row) > 0) out.push('ledig')
  if (active.some(a => a.strikk_project?.status === 'planned')) out.push('planlagt')
  if (active.some(a => a.strikk_project?.status === 'in_progress')) out.push('brukes')
  return out
}

export const THUMBNAIL_PREFIX = 'garnlager/'
export const THUMBNAIL_MAX_BYTES = 50 * 1024

export function stashThumbnailUrl(path: string | null, base = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  if (!path || !base) return null
  return `${base}/storage/v1/object/public/strikk-thumbnails/${encodeURIComponent(path)}`
}

// ── Parsing a funn.json entry (scripts/strikk/stash.mjs) ────────────────────────────

const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.trim() : ''
  return t || null
}
const nonNegative = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}

function marks(list: unknown, reasons: unknown): Map<string, string> {
  const out = new Map<string, string>()
  for (const item of asArr(list)) {
    const field = typeof item === 'string' ? text(item) : text(asObj(item).field)
    if (field && !out.has(field)) out.set(field, (typeof item === 'string' ? null : text(asObj(item).reason)) ?? '')
  }
  for (const [f, r] of Object.entries(asObj(reasons))) if (out.has(f) && !out.get(f) && typeof r === 'string') out.set(f, r)
  return out
}

const str = { type: 'string' }
const obj = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})

// One find in a review round's funn.json: a garn + farge seen in one or more photos.
export const FINDING_SCHEMA = obj({
  brand: str,
  name: str,
  color_number: str,
  color_name: str,
  skein_count: { type: 'number', description: '0 when only a started skein (leftover_g) was found' },
  leftover_g: { type: 'number', description: '0 when nothing is left over' },
  images: { type: 'array', items: str },
  thumbnail_image: str,
  note: str,
  uncertain: { type: 'array', items: obj({ field: str, reason: str }) },
})

export interface Finding {
  brand: string
  name: string
  color_number: string | null
  color_name: string | null
  skein_count: number
  leftover_g: number | null
  images: string[]
  thumbnail_image: string | null
  note: string | null
  uncertain_fields: string[]
  uncertain_reasons: Record<string, string>
}

export function normalizeFinding(input: unknown): Finding {
  const r = asObj(input)
  const images = asArr(r.images).map(text).filter((x): x is string => x !== null)
  const m = marks(r.uncertain, {})
  return {
    brand: text(r.brand) ?? '',
    name: text(r.name) ?? '',
    color_number: text(r.color_number),
    color_name: text(r.color_name),
    skein_count: nonNegative(r.skein_count) ?? 0,
    leftover_g: nonNegative(r.leftover_g),
    images,
    thumbnail_image: text(r.thumbnail_image),
    note: text(r.note),
    uncertain_fields: [...m.keys()],
    uncertain_reasons: Object.fromEntries([...m].filter(([, why]) => why)),
  }
}

// ── Merging two rows: their project shares ──────────────────────────────────────────

export interface MergeShare { project_id: string; skeins: number | null }

// The shares of two rows that become one. A whole-row share turns into the skeins of its
// own row, so it keeps meaning the same yarn; two shares in one project are added up. Only
// a leftover-only row (0 skeins) has nothing to turn into and stays whole, which is refused
// next to another project by checkAllocations.
export function mergeAllocations(a: { skein_count: number; shares: MergeShare[] }, b: { skein_count: number; shares: MergeShare[] }): MergeShare[] | { error: string } {
  const out = new Map<string, MergeShare>()
  for (const side of [a, b]) {
    for (const s of side.shares) {
      const skeins = s.skeins ?? (side.skein_count > 0 ? side.skein_count : null)
      const prev = out.get(s.project_id)
      if (!prev) { out.set(s.project_id, { project_id: s.project_id, skeins }); continue }
      if (prev.skeins === null || skeins === null) return { error: 'Begge radene er tildelt samme prosjekt som rest; fjern den ene tildelingen først' }
      prev.skeins += skeins
    }
  }
  return [...out.values()]
}

// ── Merging two rows in the review queue (Maria confirms they are the same garn + farge) ──

export function mergeStashData(a: StashData & { source_images: string[] }, b: StashData & { source_images: string[] }): StashData & { source_images: string[] } {
  const skeinSum = a.skein_count + b.skein_count
  const leftoverSum = a.leftover_g === null && b.leftover_g === null ? null : (a.leftover_g ?? 0) + (b.leftover_g ?? 0)
  const uncertainReasons = { ...a.uncertain_reasons, ...b.uncertain_reasons }
  return {
    color_number: a.color_number ?? b.color_number,
    color_name: a.color_name ?? b.color_name,
    skein_count: skeinSum,
    leftover_g: leftoverSum,
    note: [a.note, b.note].filter(Boolean).join(' / ') || null,
    uncertain_fields: [...new Set([...a.uncertain_fields, ...b.uncertain_fields])],
    uncertain_reasons: uncertainReasons,
    source_images: [...new Set([...a.source_images, ...b.source_images])],
  }
}
