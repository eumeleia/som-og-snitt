'use client'

// Folders in Strikk › Oppskrifter: the row of folders above the list, the sheet with every
// folder, and the folder choices for one recipe (with «Ønskeliste»). The wish list itself is
// its own page, /dashboard/onskeliste; its form and calls are shared from here.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { chip } from '@/lib/chip'
import {
  MIGRATION_031, WISH_SELECT, autoFolders, folderLabel, isRecipeWish, membership,
  type AutoFolder, type Folder, type FolderKey, type FolderLink, type FolderRecipe, type Wish,
} from '../_lib/folders'
import { isMissingTable } from '../_lib/project-photos'
import { compressCover } from '../_lib/cover'

export type FolderData =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error'; text: string }
  | { kind: 'ready'; folders: Folder[]; links: FolderLink[]; wishes: Wish[] }

export function useFolderData(reload: number): [FolderData, (fn: (d: Extract<FolderData, { kind: 'ready' }>) => Extract<FolderData, { kind: 'ready' }>) => void] {
  const [data, setData] = useState<FolderData>({ kind: 'loading' })
  useEffect(() => {
    let alive = true
    void Promise.all([
      supabase.from('strikk_folder').select('id, name, created_at').order('name'),
      supabase.from('strikk_folder_recipe').select('folder_id, oppskrift_id'),
      // Only Strikk's own recipe wishes: the folder choices tick «Ønskeliste» from these.
      supabase.from('strikk_wish').select(WISH_SELECT).eq('modus', 'strikk').order('created_at', { ascending: false }),
    ]).then(([f, l, w]) => {
      if (!alive) return
      const err = f.error ?? l.error ?? w.error
      if (err) { setData(isMissingTable(err) ? { kind: 'missing' } : { kind: 'error', text: err.message }); return }
      setData({ kind: 'ready', folders: (f.data ?? []) as Folder[], links: (l.data ?? []) as FolderLink[], wishes: (w.data ?? []) as Wish[] })
    })
    return () => { alive = false }
  }, [reload])
  const update = useCallback((fn: (d: Extract<FolderData, { kind: 'ready' }>) => Extract<FolderData, { kind: 'ready' }>) => {
    setData(d => (d.kind === 'ready' ? fn(d) : d))
  }, [])
  return [data, update]
}

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `Lagring feilet (${res.status})`)
  return json as T
}

export const createFolder = (name: string) => call<Folder>('/api/strikk/folders', 'POST', { name })
const renameFolder = (id: string, name: string) => call<Folder>(`/api/strikk/folders/${id}`, 'PATCH', { name })
const deleteFolder = (id: string) => call<{ ok: true }>(`/api/strikk/folders/${id}`, 'DELETE')
const setMember = (folderId: string, recipeId: string, member: boolean) =>
  call<{ ok: true }>(`/api/strikk/folders/${folderId}/recipes`, 'PUT', { oppskrift_id: recipeId, member })
export const addWish = (body: Record<string, unknown>) => call<Wish>('/api/strikk/wishes', 'POST', body)
export const patchWish = (id: string, body: Record<string, unknown>) => call<Wish>(`/api/strikk/wishes/${id}`, 'PATCH', body)
export const removeWish = (id: string) => call<{ ok: true }>(`/api/strikk/wishes/${id}`, 'DELETE')
export async function uploadWishImage(id: string, file: File): Promise<Pick<Wish, 'image_path' | 'image_at'>> {
  const blob = await compressCover(file)
  const res = await fetch(`/api/strikk/wishes/${id}/image`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `Bildet ble ikke lagret (${res.status})`)
  return json
}

// The row above the list: Alle, Favoritter, Maria's own folders, and «Mapper»
// for the rest (garment types and audiences), which shows the chosen one as a chip.
export function FolderBar({ current, onChange, recipes, data, onOpenSheet }: {
  current: FolderKey
  onChange: (k: FolderKey) => void
  recipes: FolderRecipe[]
  data: FolderData
  onOpenSheet: () => void
}) {
  const auto = autoFolders(recipes)
  const folders = data.kind === 'ready' ? data.folders : []
  const members = data.kind === 'ready' ? membership(data.links) : new Map<string, Set<string>>()
  const fixed: { key: FolderKey; label: string; count?: number }[] = [
    { key: 'all', label: 'Alle' },
    { key: 'fav', label: 'Favoritter', count: auto.favorites },
    ...folders.map(f => ({ key: `f:${f.id}`, label: f.name, count: members.get(f.id)?.size ?? 0 })),
  ]
  const autoChosen = current.startsWith('g:') || current.startsWith('a:')
  return (
    <div className="flex gap-1.5 overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0 pb-0.5" data-folder-bar>
      {fixed.map(f => (
        <button key={f.key} onClick={() => onChange(f.key)} aria-pressed={current === f.key} className={chip(current === f.key)}>
          {f.label}{f.count !== undefined && <span className={current === f.key ? 'text-white/60' : 'text-stone-400'}> {f.count}</span>}
        </button>
      ))}
      {autoChosen && (
        <button onClick={() => onChange('all')} aria-label={`Fjern mappa ${folderLabel(current, folders)}`} className={chip(true)}>
          {folderLabel(current, folders)} <span aria-hidden className="text-white/70">×</span>
        </button>
      )}
      <button onClick={onOpenSheet} className={`${chip(false)} text-stone-600`}>Mapper …</button>
    </div>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const keys = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className="w-full sm:max-w-md bg-[#FAF7F4] rounded-t-2xl sm:rounded-2xl flex flex-col max-h-[90dvh]">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <div className="font-serif text-xl text-stone-800">{title}</div>
          <button onClick={onClose} aria-label="Lukk" className="w-11 h-11 -mr-2 text-2xl text-stone-500">×</button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 flex flex-col gap-4" style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 16px)' }}>
          {children}
        </div>
      </div>
    </div>
  )
}

// Every folder: Maria's own (make, rename, delete), then one per garment type and audience.
export function FolderSheet({ current, onChange, recipes, data, update, onClose }: {
  current: FolderKey
  onChange: (k: FolderKey) => void
  recipes: FolderRecipe[]
  data: FolderData
  update: ReturnType<typeof useFolderData>[1]
  onClose: () => void
}) {
  const auto = autoFolders(recipes)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = (k: FolderKey) => { onChange(k); onClose() }

  async function run(fn: () => Promise<void>) {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Klarte ikke lagre') } finally { setBusy(false) }
  }

  const group = (title: string, list: AutoFolder[]) => list.length > 0 && (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1.5">{title}</h3>
      <div className="flex flex-wrap gap-1.5">
        {list.map(f => (
          <button key={f.key} onClick={() => pick(f.key)} className={chip(current === f.key)}>
            {f.label} <span className={current === f.key ? 'text-white/60' : 'text-stone-400'}>{f.count}</span>
          </button>
        ))}
      </div>
    </section>
  )

  const members = data.kind === 'ready' ? membership(data.links) : new Map<string, Set<string>>()
  return (
    <Sheet title="Mapper" onClose={onClose}>
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1.5">Mine mapper</h3>
        {data.kind === 'missing' && <p className="text-sm text-amber-800">{MIGRATION_031}</p>}
        {data.kind === 'error' && <p className="text-sm text-red-700 break-words">{data.text}</p>}
        {data.kind === 'ready' && (
          <>
            <ul className="flex flex-col divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white mb-2">
              {data.folders.map(f => (
                <li key={f.id} className="flex items-center gap-2 px-3 py-1.5">
                  {editing === f.id ? (
                    <form className="flex-1 flex items-center gap-2" onSubmit={e => {
                      e.preventDefault()
                      void run(async () => {
                        const saved = await renameFolder(f.id, editName)
                        update(d => ({ ...d, folders: d.folders.map(x => (x.id === f.id ? saved : x)) }))
                        setEditing(null)
                      })
                    }}>
                      <input value={editName} onChange={e => setEditName(e.target.value)} autoFocus aria-label="Nytt navn"
                        className="flex-1 min-w-0 h-9 px-2 rounded-lg border border-stone-300 bg-white text-base" />
                      <button type="submit" disabled={busy} className="text-sm text-[#2E5339] font-medium">Lagre</button>
                      <button type="button" disabled={busy} className="text-sm text-red-700"
                        onClick={() => void run(async () => {
                          if (!window.confirm(`Slette mappa «${f.name}»? Oppskriftene blir liggende i biblioteket.`)) return
                          await deleteFolder(f.id)
                          update(d => ({ ...d, folders: d.folders.filter(x => x.id !== f.id), links: d.links.filter(l => l.folder_id !== f.id) }))
                          if (current === `f:${f.id}`) onChange('all')
                          setEditing(null)
                        })}>Slett</button>
                    </form>
                  ) : (
                    <>
                      <button onClick={() => pick(`f:${f.id}`)} className={`flex-1 min-w-0 text-left text-sm py-1.5 truncate ${current === `f:${f.id}` ? 'font-medium text-stone-900' : 'text-stone-800'}`}>
                        {f.name} <span className="text-stone-400">{members.get(f.id)?.size ?? 0}</span>
                      </button>
                      <button onClick={() => { setEditing(f.id); setEditName(f.name) }} className="text-xs text-stone-500 underline">Endre</button>
                    </>
                  )}
                </li>
              ))}
              {data.folders.length === 0 && <li className="px-3 py-2 text-sm text-stone-500">Ingen egne mapper ennå.</li>}
            </ul>
            <form className="flex gap-2" onSubmit={e => {
              e.preventDefault()
              void run(async () => {
                const f = await createFolder(name)
                update(d => ({ ...d, folders: [...d.folders, f].sort((a, b) => a.name.localeCompare(b.name, 'nb')) }))
                setName('')
              })
            }}>
              <input value={name} onChange={e => setName(e.target.value)} placeholder="Ny mappe, f.eks. Til Ellinor"
                className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-stone-300 bg-white text-base" />
              <button type="submit" disabled={busy || !name.trim()} className="h-10 px-3 rounded-lg bg-[#2E5339] text-white text-sm disabled:opacity-40">Lag</button>
            </form>
          </>
        )}
        {err && <p className="text-sm text-red-700 mt-1 break-words">{err}</p>}
      </section>
      {group('Plaggtype', auto.garments)}
      {group('Målgruppe', auto.audiences)}
    </Sheet>
  )
}

// In «Rediger oppskrift»: which of Maria's folders the recipe is in, and the wish list.
export function RecipeFolderPicker({ recipeId, data, update }: {
  recipeId: string
  data: FolderData
  update: ReturnType<typeof useFolderData>[1]
}) {
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (data.kind === 'missing') return <p className="text-xs text-amber-800">{MIGRATION_031}</p>
  if (data.kind !== 'ready') return null
  const inFolders = new Set(data.links.filter(l => l.oppskrift_id === recipeId).map(l => l.folder_id))
  const wish = data.wishes.find(w => w.oppskrift_id === recipeId && isRecipeWish(w))

  async function run(fn: () => Promise<void>) {
    setErr(null); setBusy(true)
    try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : 'Klarte ikke lagre') } finally { setBusy(false) }
  }
  const toggle = (folderId: string, on: boolean) => run(async () => {
    await setMember(folderId, recipeId, on)
    update(d => ({ ...d, links: on ? [...d.links, { folder_id: folderId, oppskrift_id: recipeId }] : d.links.filter(l => !(l.folder_id === folderId && l.oppskrift_id === recipeId)) }))
  })

  return (
    <fieldset className="flex flex-col gap-1.5" data-recipe-folders>
      <legend className="text-sm text-stone-600 mb-1">Mapper <span className="text-xs text-stone-400">(lagres med en gang)</span></legend>
      <label className="flex items-center gap-2 text-sm text-stone-800">
        <input type="checkbox" checked={!!wish} disabled={busy} onChange={e => void run(async () => {
          if (e.target.checked) { const w = await addWish({ oppskrift_id: recipeId }); update(d => ({ ...d, wishes: [w, ...d.wishes] })) }
          else if (wish) { await removeWish(wish.id); update(d => ({ ...d, wishes: d.wishes.filter(x => x.id !== wish.id) })) }
        })} />
        Ønskeliste
      </label>
      {data.folders.map(f => (
        <label key={f.id} className="flex items-center gap-2 text-sm text-stone-800">
          <input type="checkbox" checked={inFolders.has(f.id)} disabled={busy} onChange={e => void toggle(f.id, e.target.checked)} />
          {f.name}
        </label>
      ))}
      <div className="flex gap-2 mt-1">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Ny mappe"
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
          className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-stone-300 bg-white text-base" />
        <button type="button" disabled={busy || !name.trim()} className="h-10 px-3 rounded-lg border border-stone-300 bg-white text-sm disabled:opacity-40"
          onClick={() => void run(async () => {
            const f = await createFolder(name)
            await setMember(f.id, recipeId, true)
            update(d => ({ ...d, folders: [...d.folders, f].sort((a, b) => a.name.localeCompare(b.name, 'nb')), links: [...d.links, { folder_id: f.id, oppskrift_id: recipeId }] }))
            setName('')
          })}>Lag og legg i</button>
      </div>
      {err && <p className="text-xs text-red-700 break-words">{err}</p>}
    </fieldset>
  )
}
