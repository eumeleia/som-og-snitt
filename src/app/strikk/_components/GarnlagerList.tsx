'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { LAGER_STATUS_LABEL, LAGER_STATUSES, activeAllocations, allocationSkeins, dyeLotOf, freeSkeins, skeinsText, stashStatuses, stashThumbnailUrl, type LagerStatus, type StashRow } from '../_lib/stash'
import { fetchStash } from '../_lib/stash-client'
import { EXTRACTION_SELECT, storedToExtraction, type StoredRecipe } from '../_lib/extraction'
import { STATUS_LABEL, type ProjectStatus } from '../_lib/projects'
import { matchRecipes, sizeRangeText, type MatchRecipe, type RecipeMatch } from '../_lib/stash-match'
import { ADULT_GROUPS, CHILD_GROUPS, OTHER, groupOrder, sizeGroups } from '../_lib/size-groups'
import { thumbnailUrl } from '../_lib/recipes'
import { mainFibre, type YarnRow } from '../_lib/yarns'
import YarnFavoriteStar from './YarnFavoriteStar'
import YarnAlternatives from './YarnAlternatives'
import { readQuery, writeQuery } from '../_lib/url-query'
import { announceTrash } from '@/lib/soppelkurv-client'
import AddStashForm from './AddStashForm'
import StashRowEditor from './StashRowEditor'

const TABS = ['lager', 'strikke', 'alternativ'] as const
type Tab = typeof TABS[number]
const TAB_LABEL: Record<Tab, string> = { lager: 'Lager', strikke: 'Hva vil du strikke nå', alternativ: 'Alternativ' }

const SORTS = ['navn', 'mengde', 'nylig'] as const
type Sort = typeof SORTS[number]
const SORT_LABEL: Record<Sort, string> = { navn: 'Navn', mengde: 'Mengde', nylig: 'Sist lagt til' }

const FIELD_LABEL: Record<string, string> = {
  brand: 'Merke', name: 'Garn', color_number: 'Fargenr.', color_name: 'Fargenavn', skein_count: 'Antall',
}


async function patchRow(id: string, body: Record<string, unknown>): Promise<StashRow> {
  const res = await fetch(`/api/strikk/garnlager/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error ?? `Lagring feilet (${res.status})`)
  return j as StashRow
}

const THUMBNAIL_MAX_BYTES = 4.5 * 1024 * 1024 // Vercels grense for en API-rute uten streaming.

async function uploadThumbnail(id: string, file: File): Promise<string> {
  if (file.size > THUMBNAIL_MAX_BYTES) throw new Error(`Bildet er for stort (maks ${(THUMBNAIL_MAX_BYTES / 1024 / 1024).toFixed(1)} MB) — velg et mindre bilde.`)
  const res = await fetch(`/api/strikk/garnlager/${id}/thumbnail`, {
    method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error ?? `Opplasting feilet (${res.status})`)
  return j.thumbnail_path as string
}

function yarnLabel(y: StashRow['strikk_yarn']): string {
  if (!y) return 'Ukjent garn'
  return [y.brand, y.name].filter(Boolean).join(' ') + (y.discontinued ? ' (utgått)' : '')
}

const groupsOf = (m: RecipeMatch, s: number) => sizeGroups(m.sizeLabels[s], m.garmentType)

// Garnlageret: raden som venter på gjennomgang øverst (bilde, rettbare felt, usikre merker),
// godkjent garn gruppert produsent > garn > farge under, og «Hva vil du strikke?» i hjørnet —
// oppskrifter som er godkjent og bruker garn Maria allerede har liggende.
export default function GarnlagerList() {
  const router = useRouter()
  const [rows, setRows] = useState<StashRow[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const [library, setLibrary] = useState<{ recipes: MatchRecipe[] } | { error: string } | null>(null)
  const [yarns, setYarns] = useState<YarnRow[]>([])
  const [recipeThumbs, setRecipeThumbs] = useState<Map<string, { thumbnail_path: string | null; thumbnail_at: string | null }>>(new Map())
  // The row whose ✱ is open, showing which project the yarn is set aside for.
  const [assignedOpen, setAssignedOpen] = useState<string | null>(null)

  const [tab, setTab] = useState<Tab>('lager')
  const [search, setSearch] = useState('')
  const [gaugeMin, setGaugeMin] = useState('')
  const [gaugeMax, setGaugeMax] = useState('')
  const [fiberFilter, setFiberFilter] = useState('')
  const [onlyLeftover, setOnlyLeftover] = useState(false)
  const [onlyFavorite, setOnlyFavorite] = useState(false)
  const [statusFilter, setStatusFilter] = useState<Set<LagerStatus>>(new Set(LAGER_STATUSES))
  const [sort, setSort] = useState<Sort>('navn')
  const [sizeFilter, setSizeFilter] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)

  const [addOpen, setAddOpen] = useState(false)
  const [addNotice, setAddNotice] = useState<string | null>(null)
  // The tab and the size filter live in the address too (url-query.ts), so «back» from a
  // recipe lands where it was opened. A link from a recipe opens «Alternativ» on a pair
  // (?tab=alternativ&pair=…); YarnAlternatives reads its own part of the address.
  useEffect(() => {
    const q = readQuery()
    const t = q.get('tab')
    // The address can only be read after the first render.
    if (t && (TABS as readonly string[]).includes(t)) setTab(t as Tab)
    if (q.get('str')) setSizeFilter(q.get('str')!)
  }, [])
  function chooseTab(t: Tab) {
    setTab(t)
    writeQuery({ tab: t === 'lager' ? null : t })
  }

  const loadAll = useCallback(async () => {
    const { data, error } = await fetchStash()
    if (error) setLoadError(error)
    else setRows(data ?? [])
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchStash().then(({ data, error }) => {
      if (cancelled) return
      if (error) setLoadError(error)
      else setRows(data ?? [])
    })
    return () => { cancelled = true }
  }, [])

  // Alt godkjent garn, uansett status (ledig/planlagt/brukes) — Lager-fanen filtrerer selv.
  // En rad som bare har andeler i ferdige prosjekter og ingenting igjen, er brukt opp og vises aldri.
  const approved = useMemo(() => (rows ?? []).filter(r => r.status === 'godkjent' && stashStatuses(r).length > 0), [rows])
  const pending = useMemo(() => (rows ?? []).filter(r => r.status === 'til_gjennomgang'), [rows])
  const yarnById = useMemo(() => new Map(yarns.map(y => [y.id, y])), [yarns])

  // «Hva vil du strikke?»: every approved recipe and the catalogue, loaded once; which of
  // them the stash can knit is worked out again whenever the stash changes.
  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('strikk_oppskrift').select(`${EXTRACTION_SELECT}, mentions_leftover, thumbnail_path, thumbnail_at`).eq('extraction_status', 'approved'),
      supabase.from('strikk_yarn').select('*'),
    ]).then(([r, y]) => {
      if (cancelled) return
      const error = r.error ?? y.error
      if (error) { setLibrary({ error: error.message }); return }
      const thumbs = new Map<string, { thumbnail_path: string | null; thumbnail_at: string | null }>()
      const recipes = (r.data ?? []).map(raw => {
        const stored = raw as unknown as StoredRecipe & { mentions_leftover: boolean | null; thumbnail_path: string | null; thumbnail_at: string | null }
        thumbs.set(stored.id, { thumbnail_path: stored.thumbnail_path, thumbnail_at: stored.thumbnail_at })
        return { id: stored.id, title: stored.title, designer: stored.designer, garment_type: stored.garment_type, mentions_leftover: stored.mentions_leftover, data: storedToExtraction(stored) }
      })
      setLibrary({ recipes })
      setRecipeThumbs(thumbs)
      setYarns((y.data ?? []) as YarnRow[])
    })
    return () => { cancelled = true }
  }, [])

  const matches = useMemo<RecipeMatch[] | null>(() => {
    if (!library || 'error' in library || !rows) return null
    return matchRecipes(library.recipes, rows, yarns)
  }, [library, rows, yarns])

  // The size groups (size-groups.ts) of every size that can be knitted in at least one recipe,
  // youngest first, then XS–XXL, then «Annet». A size is in every group it overlaps.
  const sizeOptions = useMemo(() => {
    const seen = new Set<string>()
    for (const m of matches ?? []) {
      for (const g of m.groups) for (const s of g.sizes) for (const grp of groupsOf(m, s)) seen.add(grp)
    }
    return [...seen].sort((a, b) => groupOrder(a) - groupOrder(b))
  }, [matches])

  const filteredMatches = useMemo(() => {
    if (!sizeFilter) return matches
    return matches?.filter(m => m.groups.some(g => g.sizes.some(s => groupsOf(m, s).includes(sizeFilter)))) ?? null
  }, [matches, sizeFilter])
  const fromLeftovers = useMemo(() => filteredMatches?.filter(m => m.fromLeftovers) ?? [], [filteredMatches])

  async function withBusy(id: string, fn: () => Promise<void>) {
    setBusy(b => new Set(b).add(id))
    setErrors(e => { const n = { ...e }; delete n[id]; return n })
    try { await fn() } catch (err) { setErrors(e => ({ ...e, [id]: err instanceof Error ? err.message : 'Noe gikk galt' })) }
    finally { setBusy(b => { const n = new Set(b); n.delete(id); return n }) }
  }

  function updateLocal(id: string, patch: Partial<StashRow>) {
    setRows(rs => rs?.map(r => (r.id === id ? { ...r, ...patch } : r)) ?? rs)
  }

  async function saveField(row: StashRow, field: keyof StashRow, value: unknown) {
    await withBusy(row.id, async () => {
      const clear = row.uncertain_fields.includes(field as string) ? [field as string] : undefined
      const updated = await patchRow(row.id, { [field]: value, ...(clear ? { clear_uncertain: clear } : {}) })
      updateLocal(row.id, updated)
    })
  }

  async function approve(row: StashRow) {
    await withBusy(row.id, async () => updateLocal(row.id, await patchRow(row.id, { status: 'godkjent' })))
  }

  async function unapprove(row: StashRow) {
    await withBusy(row.id, async () => updateLocal(row.id, await patchRow(row.id, { status: 'til_gjennomgang' })))
  }

  async function remove(row: StashRow) {
    setConfirmingDelete(null)
    await withBusy(row.id, async () => {
      const res = await fetch(`/api/strikk/garnlager/${row.id}`, { method: 'DELETE' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? 'Sletting feilet')
      announceTrash(body)
      setRows(rs => rs?.filter(r => r.id !== row.id) ?? rs)
    })
  }

  // Fjerner raden fra alle planlagte og pågående prosjekter; ferdige er historikk.
  async function clearShares(row: StashRow) {
    await withBusy(row.id, async () => updateLocal(row.id, await patchRow(row.id, { allocations: [] })))
  }

  async function changeThumbnail(row: StashRow, file: File) {
    await withBusy(row.id, async () => {
      const thumbnail_path = await uploadThumbnail(row.id, file)
      updateLocal(row.id, { thumbnail_path })
    })
  }

  function onYarnUpdated(yarnId: string, patch: { favorite?: boolean | null; price_per_skein?: number | null }) {
    setYarns(ys => ys.map(y => (y.id === yarnId ? { ...y, ...patch } : y)))
  }

  function onYarnAdded(yarn: YarnRow) {
    setYarns(ys => [...ys, yarn])
  }

  // Lager et prosjekt fra oppskriften og tildeler garnet som ga treffet med én gang: de ledige
  // nøstene, eller hele raden når ingen andre prosjekter har en del av den.
  async function planProject(match: RecipeMatch) {
    await withBusy(match.id, async () => {
      const res = await fetch('/api/strikk/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ oppskriftId: match.id }),
      })
      const project = await res.json()
      if (!res.ok) throw new Error(project.error ?? 'Klarte ikke lage prosjektet')
      // The rows of the first combination: the pattern's own yarn, in the most sizes.
      const ids = new Set(match.groups[0]?.rowIds ?? [])
      const toAssign = approved.filter(r => ids.has(r.id) && (activeAllocations(r).length === 0 || freeSkeins(r) > 0))
      await Promise.all(toAssign.map(r => {
        const others = activeAllocations(r).map(a => ({ project_id: a.project_id, skeins: a.skeins }))
        return patchRow(r.id, { allocations: [...others, { project_id: project.id, skeins: others.length ? freeSkeins(r) : null }] })
      }))
      router.push(`/strikk/prosjekt/${project.id}`)
    })
  }

  function toggleSelect(id: string) {
    setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }

  async function mergeSelected() {
    const [keep_id, remove_id] = [...selected]
    if (!keep_id || !remove_id) return
    await withBusy(keep_id, async () => {
      const res = await fetch('/api/strikk/garnlager/merge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keep_id, remove_id }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'Sammenslåing feilet')
      setRows(rs => rs ? [j as StashRow, ...rs.filter(r => r.id !== keep_id && r.id !== remove_id)] : rs)
      setSelected(new Set())
    })
  }

  if (loadError) return <p className="max-w-5xl mx-auto px-4 sm:px-8 py-6 text-sm text-red-700">Klarte ikke hente garnlageret: {loadError}</p>
  if (!rows) return <p className="max-w-5xl mx-auto px-4 sm:px-8 py-6 text-sm text-stone-500">Henter garnlageret …</p>

  const fiberOptions = [...new Set(yarns.map(y => mainFibre(y.fibers)).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, 'nb'))
  const gMin = gaugeMin.trim() ? Number(gaugeMin.replace(',', '.')) : null
  const gMax = gaugeMax.trim() ? Number(gaugeMax.replace(',', '.')) : null
  // Every word in the query must be somewhere in the text, in any order — so a search like
  // «Sandnes Sunday» still finds «Sandnes Garn Sunday».
  const qWords = search.trim().toLowerCase().split(' ').filter(Boolean)
  const visibleApproved = approved.filter(row => {
    const y = row.yarn_id ? yarnById.get(row.yarn_id) : undefined
    if (!stashStatuses(row).some(st => statusFilter.has(st))) return false
    if (onlyLeftover && !(row.leftover_g && row.leftover_g > 0)) return false
    if (onlyFavorite && !y?.favorite) return false
    if (fiberFilter && mainFibre(y?.fibers ?? []) !== fiberFilter) return false
    if (gMin !== null || gMax !== null) {
      if (!y || y.gauge_stitches_min === null) return false
      const hi = y.gauge_stitches_max ?? y.gauge_stitches_min
      if (gMin !== null && hi < gMin) return false
      if (gMax !== null && y.gauge_stitches_min > gMax) return false
    }
    if (qWords.length > 0) {
      const hay = [y?.brand, y?.name, row.color_number, row.color_name].filter(Boolean).join(' ').toLowerCase()
      if (!qWords.every(w => hay.includes(w))) return false
    }
    return true
  })
  const metersOf = (row: StashRow) => {
    const y = row.yarn_id ? yarnById.get(row.yarn_id) : undefined
    if (!y?.meterage_m) return row.skein_count
    const leftover = row.leftover_g && y.skein_weight_g ? (row.leftover_g / y.skein_weight_g) * y.meterage_m : 0
    return row.skein_count * y.meterage_m + leftover
  }
  // What the filter button counts: status when not all three are on, and each of the rest.
  const activeFilters = [statusFilter.size < LAGER_STATUSES.length, fiberFilter, gaugeMin || gaugeMax, onlyLeftover, onlyFavorite].filter(Boolean).length
  const sorted = sort !== 'navn'
  const filterName = ['Filter', activeFilters > 0 && `${activeFilters} aktive`, sorted && `sortert på ${SORT_LABEL[sort].toLowerCase()}`].filter(Boolean).join(', ')
  const approvedGrouped = sort === 'navn' ? groupApproved(visibleApproved) : null
  const approvedFlat = sort === 'navn' ? null : [...visibleApproved].sort((a, b) =>
    sort === 'nylig' ? b.created_at.localeCompare(a.created_at) : metersOf(b) - metersOf(a))

  const rowProps = (row: StashRow) => ({
    row, busy: busy.has(row.id), error: errors[row.id], assignedOpen: assignedOpen === row.id,
    confirmingDelete: confirmingDelete === row.id, yarn: row.yarn_id ? yarnById.get(row.yarn_id) : undefined,
    onToggleAssigned: () => setAssignedOpen(o => (o === row.id ? null : row.id)),
    onUnassign: () => void clearShares(row).then(() => setAssignedOpen(null)),
    onUnapprove: () => void unapprove(row), onRequestDelete: () => setConfirmingDelete(row.id),
    onCancelDelete: () => setConfirmingDelete(null), onDelete: () => void remove(row),
    onThumbnail: (f: File) => void changeThumbnail(row, f), onYarnUpdated,
    onSaved: (saved: StashRow) => { setRows(rs => (rs ?? []).map(r => (r.id === saved.id ? saved : r))); setAssignedOpen(null) },
  })

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-8 pt-1.5 pb-4 sm:py-6 flex flex-col gap-3 sm:gap-6">
      <nav className="flex gap-1 overflow-x-auto border-b border-stone-200" aria-label="Garnlager">
        {TABS.map(t => (
          <button key={t} onClick={() => chooseTab(t)} aria-current={tab === t ? 'page' : undefined}
            className={`shrink-0 px-2 sm:px-3 py-2.5 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${
              tab === t ? 'border-[#8B6340] text-stone-800 font-medium' : 'border-transparent text-stone-500 hover:text-stone-700'
            }`}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>

      {tab === 'lager' && (
        <div className="flex flex-col gap-3 sm:gap-6">
          {selected.size === 2 && (
            <div className="sticky top-2 z-10 flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5">
              <span className="text-sm text-amber-900">2 rader valgt — slå dem sammen til én?</span>
              <button onClick={() => void mergeSelected()} className="text-sm px-3 py-1 rounded-lg bg-stone-800 text-white">Slå sammen</button>
              <button onClick={() => setSelected(new Set())} className="text-sm text-stone-500">Avbryt</button>
            </div>
          )}

          {pending.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="font-serif text-lg text-stone-700">Til gjennomgang ({pending.length})</h2>
              {pending.map(row => (
                <PendingCard key={row.id} row={row} busy={busy.has(row.id)} selected={selected.has(row.id)}
                  error={errors[row.id]} confirmingDelete={confirmingDelete === row.id}
                  onSelect={() => toggleSelect(row.id)} onField={(f, v) => void saveField(row, f, v)}
                  onApprove={() => void approve(row)}
                  onRequestDelete={() => setConfirmingDelete(row.id)} onCancelDelete={() => setConfirmingDelete(null)}
                  onDelete={() => void remove(row)} onThumbnail={f => void changeThumbnail(row, f)} />
              ))}
            </section>
          )}

          {/* Tight on a phone, so the first yarn is on screen under the search row. */}
          <section className="flex flex-col gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Søk på garn, produsent eller farge"
                aria-label="Søk i garnlageret"
                className="flex-1 min-w-0 px-3 py-1.5 sm:py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" />
              <button type="button" onClick={() => setFiltersOpen(o => !o)} aria-expanded={filtersOpen} aria-controls="garnlager-filtre"
                aria-label={filterName}
                className={`shrink-0 h-[38px] sm:h-10 px-3 rounded-lg border text-sm flex items-center gap-1.5 ${
                  activeFilters > 0 || sorted ? 'border-stone-800 bg-stone-800 text-white' : 'border-stone-200 bg-white text-stone-700'
                }`}>
                Filter
                {activeFilters > 0 && <span aria-hidden className="min-w-5 h-5 px-1 rounded-full bg-white text-stone-800 text-xs font-medium flex items-center justify-center">{activeFilters}</span>}
                {sorted && <span aria-hidden className="text-xs opacity-80">sortert</span>}
              </button>
            </div>
            {/* Everything that narrows or orders the list, behind the one button. Same state as before. */}
            {filtersOpen && (
              <div id="garnlager-filtre" className="rounded-xl border border-stone-200 bg-white p-3 flex flex-col gap-3 text-sm">
                <label className="flex items-center gap-2 text-stone-600">
                  <span className="w-16 shrink-0 text-xs">Sortering</span>
                  <select value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sortering" className="flex-1 px-2 py-1.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm">
                    {SORTS.map(s => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
                  </select>
                </label>
                <div role="group" aria-label="Status" className="flex items-center gap-2">
                  <span aria-hidden className="w-16 shrink-0 text-xs text-stone-600">Status</span>
                  <div className="flex flex-wrap gap-1.5">
                    {LAGER_STATUSES.map(s => (
                      <button key={s} type="button" aria-pressed={statusFilter.has(s)}
                        onClick={() => setStatusFilter(f => { const n = new Set(f); if (n.has(s)) n.delete(s); else n.add(s); return n })}
                        className={`px-2.5 py-1 rounded-full border text-xs ${statusFilter.has(s) ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-600 border-stone-200'}`}>
                        {LAGER_STATUS_LABEL[s]}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-stone-600">
                  <span className="w-16 shrink-0 text-xs">Fiber</span>
                  <select value={fiberFilter} onChange={e => setFiberFilter(e.target.value)} aria-label="Fiber" className="flex-1 px-2 py-1.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm">
                    <option value="">Alle fiber</option>
                    {fiberOptions.map(f => <option key={f} value={f}>{f}</option>)}
                  </select>
                </label>
                <div role="group" aria-label="Strikkefasthet, masker per 10 cm" className="flex items-center gap-2 text-stone-600">
                  <span aria-hidden className="w-16 shrink-0 text-xs">Fasthet</span>
                  <input value={gaugeMin} onChange={e => setGaugeMin(e.target.value)} placeholder="fra" inputMode="decimal" aria-label="Fasthet fra"
                    className="w-20 px-2 py-1.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" />
                  <span aria-hidden className="text-xs">–</span>
                  <input value={gaugeMax} onChange={e => setGaugeMax(e.target.value)} placeholder="til" inputMode="decimal" aria-label="Fasthet til"
                    className="w-20 px-2 py-1.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <label className="flex items-center gap-1.5 text-xs text-stone-600">
                    <input type="checkbox" checked={onlyLeftover} onChange={e => setOnlyLeftover(e.target.checked)} aria-label="Bare rester" /> Bare rester
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-stone-600">
                    <input type="checkbox" checked={onlyFavorite} onChange={e => setOnlyFavorite(e.target.checked)} aria-label="Bare favoritter" /> Bare favoritter
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-base sm:text-lg text-stone-700">Godkjent garn ({visibleApproved.length} av {approved.length})</h2>
              {!addOpen && (
                <button onClick={() => { setAddOpen(true); setAddNotice(null) }}
                  className="shrink-0 px-3 py-1 sm:py-2 rounded-lg border border-stone-300 bg-white text-sm text-stone-800">+ Legg til garn</button>
              )}
            </div>
            {addOpen && (
              <AddStashForm yarns={yarns} onClose={() => setAddOpen(false)}
                onAdded={(row, yarn, warning) => {
                  setRows(rs => [...(rs ?? []), row])
                  if (yarn) onYarnAdded(yarn)
                  setAddOpen(false)
                  setAddNotice(`La til ${yarnLabel(row.strikk_yarn)}${row.color_name || row.color_number ? ` (${[row.color_number, row.color_name].filter(Boolean).join(' · ')})` : ''}.${warning ? ` ${warning}` : ''}`)
                }} />
            )}
            {addNotice && <p role="status" className="text-sm text-emerald-700">{addNotice}</p>}
            {visibleApproved.length === 0 && <p className="text-sm text-stone-400">Ingen garn matcher.</p>}

            {approvedGrouped && approvedGrouped.map(([brand, byName]) => (
              <div key={brand} className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold uppercase tracking-wide text-stone-500">{brand}</h3>
                {byName.map(([name, colorRows]) => {
                  // Favourite and price belong to the yarn, so they stand once, by its name.
                  const y = colorRows[0].yarn_id ? yarnById.get(colorRows[0].yarn_id) : undefined
                  const oneYarn = !!y && colorRows.every(r => r.yarn_id === y.id)
                  return (
                    <div key={name} className="rounded-xl border border-stone-200 bg-white px-3 sm:px-4 pt-2 pb-2.5 sm:py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0 text-base text-stone-800 truncate">{name}</div>
                        {oneYarn && (
                          <YarnFavoriteStar yarnId={y.id} favorite={y.favorite} pricePerSkein={y.price_per_skein} fetchedPrice={y.pris_per_noste} fetchedSource={y.pris_kilde}
                            onChange={patch => onYarnUpdated(y.id, patch)} />
                        )}
                      </div>
                      <ul className="mt-1 flex flex-col gap-1">
                        {colorRows.map(row => <StashListRow key={row.id} {...rowProps(row)} hideYarnControls={oneYarn} />)}
                      </ul>
                    </div>
                  )
                })}
              </div>
            ))}

            {approvedFlat && (
              <div className="rounded-xl border border-stone-200 bg-white px-3 sm:px-4 py-2.5 sm:py-3">
                <ul className="flex flex-col gap-1">
                  {approvedFlat.map(row => <StashListRow key={row.id} {...rowProps(row)} showYarn />)}
                </ul>
              </div>
            )}
          </section>

          <button onClick={() => void loadAll()} className="self-start text-sm text-stone-500 underline">Oppdater listen</button>
        </div>
      )}

      {tab === 'strikke' && (
        <div className="sm:rounded-2xl sm:border sm:border-[#D4A574] sm:bg-[#F5EFE6] sm:px-4 sm:py-4 max-w-2xl">
          {library && 'error' in library && <p className="text-sm text-red-700 mt-2 break-words">Kunne ikke hente oppskriftene: {library.error}</p>}
          {matches === null && !(library && 'error' in library) && <p className="text-sm text-stone-500 mt-2">Ser gjennom oppskriftene …</p>}
          {matches && matches.length > 0 && sizeOptions.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-stone-600 mb-2">
              Størrelse
              <select value={sizeFilter} onChange={e => { setSizeFilter(e.target.value); writeQuery({ str: e.target.value || null }) }} className="px-2 py-1.5 rounded-lg border border-stone-200 bg-white text-sm">
                <option value="">Alle størrelser</option>
                {([['Barn', CHILD_GROUPS], ['Voksne', ADULT_GROUPS], ['', [OTHER]]] as [string, readonly string[]][]).map(([label, list]) => {
                  const opts = sizeOptions.filter(o => list.includes(o))
                  if (!opts.length) return null
                  return label
                    ? <optgroup key={label} label={label}>{opts.map(l => <option key={l} value={l}>{l}</option>)}</optgroup>
                    : opts.map(l => <option key={l} value={l}>{l}</option>)
                })}
              </select>
            </label>
          )}
          {filteredMatches?.length === 0 && (
            <p className="text-sm text-stone-500 mt-2">
              {sizeFilter ? `Ingen oppskrifter i størrelse «${sizeFilter}» ennå.` : 'Ingen oppskrifter kan strikkes med garnet i lageret ennå.'}
            </p>
          )}
          {filteredMatches && filteredMatches.length > 0 && (
            <p className="text-xs text-stone-500 mt-1">{filteredMatches.length} oppskrifter du har garn til, i minst én størrelse.</p>
          )}
          <ul className="mt-2 flex flex-col gap-2">
            {filteredMatches?.map(m => (
              <MatchCard key={m.id} match={m} thumb={recipeThumbs.get(m.id)} busy={busy.has(m.id)} error={errors[m.id]} onPlan={() => void planProject(m)} />
            ))}
          </ul>
          {fromLeftovers.length > 0 && (
            <section className="mt-5">
              <h3 className="font-serif text-base text-stone-800">Kan strikkes av rester</h3>
              <p className="text-xs text-stone-500">Oppskrifter som selv nevner restegarn, og små prosjekter som trenger høyst ett nøste av hvert garn.</p>
              <ul className="mt-2 flex flex-col gap-2">
                {fromLeftovers.map(m => (
                  <MatchCard key={m.id} match={m} thumb={recipeThumbs.get(m.id)} busy={busy.has(m.id)} error={errors[m.id]} onPlan={() => void planProject(m)} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {tab === 'alternativ' && (
        <YarnAlternatives yarns={yarns} stash={rows} onYarnUpdated={onYarnUpdated} onYarnAdded={onYarnAdded} />
      )}
    </div>
  )
}

// En rad i «Godkjent garn»: bildet, tildelings-stjernen (åpner hvilket prosjekt og lar
// Maria fjerne tildelingen), mengde, favoritt/pris på garnet, og angre/slett.
function StashListRow({ row, busy, error, assignedOpen, confirmingDelete, yarn, showYarn, hideYarnControls, onToggleAssigned, onUnassign, onUnapprove, onRequestDelete, onCancelDelete, onDelete, onThumbnail, onYarnUpdated, onSaved }: {
  row: StashRow
  busy: boolean
  error?: string
  assignedOpen: boolean
  confirmingDelete: boolean
  yarn?: YarnRow
  showYarn?: boolean
  // The yarn's favourite and price are shown once by its name instead.
  hideYarnControls?: boolean
  onToggleAssigned: () => void
  onUnassign: () => void
  onUnapprove: () => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
  onThumbnail: (file: File) => void
  onYarnUpdated: (yarnId: string, patch: { favorite?: boolean | null; price_per_skein?: number | null }) => void
  onSaved: (row: StashRow) => void
}) {
  const [editing, setEditing] = useState(false)
  const lot = dyeLotOf(row)
  const colourText = ([row.color_number, row.color_name].filter(Boolean).join(' · ') || 'Ukjent farge') + (lot ? ` · parti ${lot}` : '')
  const text = showYarn ? `${yarnLabel(row.strikk_yarn)} — ${colourText}` : colourText
  const notLookedUp = (yarn?.status ?? row.strikk_yarn?.status) === 'draft'
  const shares = activeAllocations(row)
  const assigned = shares.length > 0
  const sharesLabel = shares.map(a => a.strikk_project?.name ?? 'et prosjekt').join(', ')
  return (
    <li className="flex flex-col gap-1 py-1">
      <div className="flex items-center gap-2 text-sm text-stone-600">
        <ThumbnailPicker img={stashThumbnailUrl(row.thumbnail_path)} size="w-9 h-9" busy={busy} onUpload={onThumbnail} />
        {/* The whole colour label is the tap target, not just the ✱: a phone can hit it, and
            a miss does not land on the thumbnail beside it. It opens the project and editing. */}
        <button onClick={() => { onToggleAssigned(); setEditing(false) }} aria-expanded={assignedOpen}
          aria-label={assigned ? `${colourText}, tildelt ${sharesLabel}. Vis` : `${colourText}. Endre`}
          className={`flex-1 min-w-0 min-h-11 -my-2 py-2 text-left truncate rounded-md ${assigned ? 'hover:bg-amber-50' : 'hover:bg-stone-50'}`}>
          {assigned && <span className="text-amber-600 mr-1 font-medium">✱</span>}
          {text}
        </button>
        {notLookedUp && (
          <span title="Fiber, løpelengde og strikkefasthet er ikke slått opp ennå" className="shrink-0 text-[11px] rounded-full bg-stone-100 text-stone-600 px-2 py-0.5">Ikke slått opp</span>
        )}
        <span className="font-medium text-stone-800 whitespace-nowrap">
          {row.skein_count > 0 && `${row.skein_count} nøste${row.skein_count === 1 ? '' : 'r'}`}
          {row.skein_count > 0 && row.leftover_g ? ' + ' : ''}
          {row.leftover_g ? `rest ~${row.leftover_g} g` : ''}
        </span>
        {yarn && !hideYarnControls && (
          <YarnFavoriteStar yarnId={yarn.id} favorite={yarn.favorite} pricePerSkein={yarn.price_per_skein} fetchedPrice={yarn.pris_per_noste} fetchedSource={yarn.pris_kilde}
            onChange={patch => onYarnUpdated(yarn.id, patch)} />
        )}
        <button onClick={onUnapprove} title="Tilbake til gjennomgang" className="text-xs text-stone-400 hover:text-stone-600">↩</button>
        {confirmingDelete ? (
          <span className="flex items-center gap-1 text-xs shrink-0">
            <span className="text-stone-500">Slette?</span>
            <button onClick={onDelete} className="text-red-600 font-medium">Ja</button>
            <button onClick={onCancelDelete} className="text-stone-400">Nei</button>
          </span>
        ) : (
          <button onClick={onRequestDelete} title="Slett" className="text-xs text-stone-300 hover:text-red-500">✕</button>
        )}
      </div>
      {assignedOpen && assigned && !editing && (
        <div data-assigned-panel className="ml-11 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-stone-700 flex flex-col gap-1">
          <ul className="flex flex-col gap-0.5">
            {shares.map(a => (
              <li key={a.project_id}>
                {a.skeins === null ? 'Hele raden' : skeinsText(allocationSkeins(row, a))} til{' '}
                <a href={`/strikk/prosjekt/${a.project_id}`} className="font-medium text-[#2E5339] underline">{a.strikk_project?.name || 'et prosjekt'}</a>
                {a.strikk_project && STATUS_LABEL[a.strikk_project.status as ProjectStatus] && ` (${STATUS_LABEL[a.strikk_project.status as ProjectStatus].toLowerCase()})`}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {shares.every(a => a.skeins !== null) && <span>{skeinsText(freeSkeins(row))} {freeSkeins(row) === 1 ? 'ledig' : 'ledige'}</span>}
            <button onClick={() => setEditing(true)} className="text-stone-600 underline">Endre</button>
            <button disabled={busy} onClick={onUnassign} className="text-stone-600 underline disabled:opacity-50">
              {shares.length > 1 ? 'Fjern alle tildelinger' : 'Fjern tildeling'}
            </button>
          </div>
        </div>
      )}
      {((assignedOpen && !assigned) || editing) && (
        <div className="ml-11">
          <StashRowEditor row={row} onClose={() => { setEditing(false); if (!assigned) onToggleAssigned() }}
            onSaved={saved => { setEditing(false); onSaved(saved) }} />
        </div>
      )}
      {error && <p className="text-xs text-red-600 pl-11">{error}</p>}
    </li>
  )
}

// One recipe in «Hva vil du strikke?»: which yarn in the stash knits which sizes, the pattern's
// own yarn first and alternatives after, and what the other sizes lack.
// One line per yarn (not one sentence per combination): «Merino Extra Fine 37: 1/3 mnd til
// 3/4 år», each slot's each colour choice on its own row, in the sizes that exact group covers.
function yarnSizeLines(m: RecipeMatch): { label: string; sizes: string; alternative: boolean; fibres: string }[] {
  const out: { label: string; sizes: string; alternative: boolean; fibres: string }[] = []
  for (const g of m.groups) {
    for (const slot of g.slots) {
      slot.choices.forEach((choice, i) => {
        out.push({ label: choice, sizes: sizeRangeText(g.sizes, m.sizeLabels), alternative: g.alternative, fibres: slot.fibres[i] ?? '' })
      })
    }
  }
  return out
}

// Collapsed: picture, title and designer, like a card in the recipe list. Open: one line per
// yarn with the sizes it covers, what is still missing, and «Planlegg prosjekt».
function MatchCard({ match: m, thumb, busy, error, onPlan }: {
  match: RecipeMatch
  thumb?: { thumbnail_path: string | null; thumbnail_at: string | null }
  busy: boolean
  error?: string
  onPlan: () => void
}) {
  const [open, setOpen] = useState(false)
  const img = thumb ? thumbnailUrl(thumb) : null
  const lines = useMemo(() => yarnSizeLines(m), [m])

  return (
    <li className="rounded-lg bg-white/70 overflow-hidden">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} className="w-full flex items-center gap-3 px-2.5 py-2 text-left">
        <div className="w-11 h-11 rounded-md bg-stone-100 overflow-hidden shrink-0">
          {img && <img src={img} alt="" className="w-full h-full object-cover" />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm text-stone-800 truncate">{m.title}</div>
          {m.designer && <div className="text-xs text-stone-500 truncate">{m.designer}</div>}
        </div>
        <svg className={`w-4 h-4 text-stone-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div className="px-2.5 pb-2.5 pt-1">
          <a href={`/strikk/oppskrifter/${m.id}`} className="text-xs text-stone-500 underline">Åpne oppskriften</a>
          <ul className="mt-1.5 flex flex-col gap-1">
            {lines.map((l, i) => (
              <li key={i} className="text-xs text-stone-700">
                {l.alternative && <span className="mr-1 px-1.5 py-0.5 rounded bg-stone-100 text-stone-700">Alternativ</span>}
                <span className="font-medium">{l.label}:</span> {l.sizes}
                {l.alternative && l.fibres && <span className="block text-stone-500">{l.fibres}</span>}
              </li>
            ))}
          </ul>
          {m.missing.length > 0 && (
            <details className="mt-1.5 text-xs text-stone-500">
              <summary className="cursor-pointer">Går ikke i {m.missing.length === 1 ? '1 størrelse' : `${m.missing.length} størrelser`}</summary>
              <ul className="mt-1 flex flex-col gap-0.5">
                {m.missing.map(x => <li key={x.size}><span className="text-stone-700">{x.size}:</span> {x.lines.join('; ')}</li>)}
              </ul>
            </details>
          )}
          <button disabled={busy} onClick={onPlan}
            className="mt-1.5 text-xs px-2.5 py-1 rounded-lg bg-[#2E5339] text-white disabled:opacity-40">
            Planlegg prosjekt →
          </button>
          {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
        </div>
      )}
    </li>
  )
}

function groupApproved(rows: StashRow[]): [string, [string, StashRow[]][]][] {
  const byBrand = new Map<string, Map<string, StashRow[]>>()
  for (const r of rows) {
    const brand = r.strikk_yarn?.brand || 'Ukjent merke'
    const name = r.strikk_yarn?.name || 'Ukjent garn'
    if (!byBrand.has(brand)) byBrand.set(brand, new Map())
    const byName = byBrand.get(brand)!
    if (!byName.has(name)) byName.set(name, [])
    byName.get(name)!.push(r)
  }
  return [...byBrand.entries()].sort(([a], [b]) => a.localeCompare(b, 'nb'))
    .map(([brand, byName]) => [brand, [...byName.entries()].sort(([a], [b]) => a.localeCompare(b, 'nb'))])
}

// Bildet og et lite kamera-ikon over det, til å velge en ny fil med. Native <input type=file>
// brukes rett fra en knapp i stedet for window.confirm/alert — de kan være slått av eller
// bli hoppet over i enkelte nettlesere/apper, uten noen synlig feilmelding.
function ThumbnailPicker({ img, size, busy, onUpload }: {
  img: string | null
  size: string
  busy: boolean
  onUpload: (file: File) => void
}) {
  return (
    <label className={`relative ${size} rounded-lg bg-stone-50 overflow-hidden shrink-0 cursor-pointer group`} title="Bytt bilde">
      {img ? <img src={img} alt="" className="w-full h-full object-cover" /> : null}
      <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 transition-colors">
        <svg className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      </span>
      <input type="file" accept="image/*,.heic,.heif" disabled={busy} className="sr-only"
        onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = '' }} />
    </label>
  )
}

function PendingCard({ row, busy, selected, error, confirmingDelete, onSelect, onField, onApprove, onRequestDelete, onCancelDelete, onDelete, onThumbnail }: {
  row: StashRow
  busy: boolean
  selected: boolean
  error?: string
  confirmingDelete: boolean
  onSelect: () => void
  onField: (field: keyof StashRow, value: unknown) => void
  onApprove: () => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
  onThumbnail: (file: File) => void
}) {
  const [colorNumber, setColorNumber] = useState(row.color_number ?? '')
  const [colorName, setColorName] = useState(row.color_name ?? '')
  const [skeinCount, setSkeinCount] = useState(String(row.skein_count))
  const [leftoverG, setLeftoverG] = useState(row.leftover_g?.toString() ?? '')
  const img = stashThumbnailUrl(row.thumbnail_path)
  const uncertain = new Set(row.uncertain_fields)

  const inputCls = (field: string) =>
    `w-full px-2 py-1.5 rounded-lg border text-sm bg-white ${uncertain.has(field) ? 'border-amber-400 bg-amber-50' : 'border-stone-200'}`

  return (
    <div className={`rounded-2xl border bg-white p-3 flex gap-3 ${selected ? 'border-stone-500 ring-2 ring-stone-300' : 'border-stone-200'}`}>
      <button onClick={onSelect} aria-pressed={selected} title="Velg for sammenslåing"
        className={`w-5 h-5 mt-1 rounded border-2 shrink-0 ${selected ? 'bg-stone-800 border-stone-800' : 'border-stone-300'}`} />
      <ThumbnailPicker img={img} size="w-20 h-20" busy={busy} onUpload={onThumbnail} />
      <div className="flex-1 min-w-0 grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="col-span-2 sm:col-span-4 text-sm font-medium text-stone-800">{yarnLabel(row.strikk_yarn)}</div>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-stone-400">Fargenr.</span>
          <input className={inputCls('color_number')} value={colorNumber} onChange={e => setColorNumber(e.target.value)}
            onBlur={() => onField('color_number', colorNumber.trim() || null)} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-stone-400">Fargenavn</span>
          <input className={inputCls('color_name')} value={colorName} onChange={e => setColorName(e.target.value)}
            onBlur={() => onField('color_name', colorName.trim() || null)} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-stone-400">Antall nøster</span>
          <input className={inputCls('skein_count')} inputMode="decimal" value={skeinCount} onChange={e => setSkeinCount(e.target.value)}
            onBlur={() => onField('skein_count', Number(skeinCount.replace(',', '.')) || 0)} />
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="text-xs text-stone-400">Rest (g)</span>
          <input className={inputCls('leftover_g')} inputMode="decimal" value={leftoverG} onChange={e => setLeftoverG(e.target.value)}
            onBlur={() => onField('leftover_g', leftoverG.trim() ? Number(leftoverG.replace(',', '.')) : null)} />
        </label>
        {row.uncertain_fields.length > 0 && (
          <div className="col-span-2 sm:col-span-4 flex flex-wrap gap-1.5">
            {row.uncertain_fields.map(f => (
              <span key={f} className="text-xs rounded-full bg-amber-100 text-amber-900 px-2 py-0.5">
                {FIELD_LABEL[f] ?? f}: {row.uncertain_reasons[f] || 'usikker'}
              </span>
            ))}
          </div>
        )}
        <div className="col-span-2 sm:col-span-4 flex items-center gap-2 mt-1">
          <button disabled={busy} onClick={onApprove} className="text-sm px-3 py-1.5 rounded-lg bg-[#2E5339] text-white disabled:opacity-40">Godkjenn</button>
          {confirmingDelete ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">Slette denne raden?</span>
              <button onClick={onDelete} className="text-red-600 font-medium">Ja, slett</button>
              <button onClick={onCancelDelete} className="text-stone-400">Avbryt</button>
            </span>
          ) : (
            <button disabled={busy} onClick={onRequestDelete} className="text-sm px-3 py-1.5 rounded-lg border border-stone-200 text-stone-500">Slett</button>
          )}
          {row.note && <span className="text-xs text-stone-400 self-center truncate">{row.note}</span>}
        </div>
        {error && <p className="col-span-2 sm:col-span-4 text-xs text-red-600">{error}</p>}
      </div>
    </div>
  )
}
