'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { chip } from '@/lib/chip'
import { useMode } from '@/lib/mode'
import type { ProductInfo } from '@/lib/product-page'
import {
  KINDS_BY_MODE, WISH_KIND_LABEL, WISH_SELECT, formatPrice, isRecipeWish, wishImageUrl,
  type Wish, type WishKind, type WishMode,
} from '@/app/strikk/_lib/folders'
import { thumbnailUrl } from '@/app/strikk/_lib/recipes'
import { Sheet, addWish, patchWish, removeWish, uploadWishImage } from '@/app/strikk/_components/RecipeFolders'
import ProjectRecipePicker from '@/app/strikk/_components/ProjectRecipePicker'

// A recipe in one of the libraries, as the list shows it.
interface LibRecipe { id: string; title: string; designer: string | null; image: string | null }
type Fetched = ProductInfo & { url: string; yarn: { id: string; label: string } | null }
type Draft = Partial<Wish> & { fetched?: Fetched }

const field = 'h-11 px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900'
const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '')
const dateText = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('nb-NO') : null)

async function fetchLink(url: string): Promise<Fetched> {
  const res = await fetch('/api/onske/hent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `Klarte ikke hente lenken (${res.status})`)
  return body as Fetched
}

async function loadLibrary(mode: WishMode, ids: string[]): Promise<Map<string, LibRecipe>> {
  const out = new Map<string, LibRecipe>()
  if (!ids.length) return out
  if (mode === 'strikk') {
    const { data } = await supabase.from('strikk_oppskrift').select('id, title, designer, thumbnail_path, thumbnail_at').in('id', ids)
    for (const r of data ?? []) out.set(r.id, { id: r.id, title: r.title, designer: r.designer, image: thumbnailUrl(r) })
  } else {
    const { data } = await supabase.from('recipes').select('id, data').in('id', ids)
    for (const r of data ?? []) {
      const d = (r.data ?? {}) as { name?: string; designer?: string; images?: { url?: string }[] }
      out.set(r.id, { id: r.id, title: d.name ?? 'Syoppskrift', designer: d.designer ?? null, image: d.images?.[0]?.url ?? null })
    }
  }
  return out
}

// The sewing recipes to choose from (the strikk side has ProjectRecipePicker).
function SyRecipePicker({ onSelect, onClose }: { onSelect: (r: LibRecipe) => void; onClose: () => void }) {
  const [list, setList] = useState<LibRecipe[] | null>(null)
  const [query, setQuery] = useState('')
  useEffect(() => {
    supabase.from('recipes').select('id, data').is('slettet_tid', null).order('created_at', { ascending: false }).then(({ data }) => {
      setList((data ?? []).map(r => {
        const d = (r.data ?? {}) as { name?: string; designer?: string; images?: { url?: string }[] }
        return { id: r.id, title: d.name ?? 'Syoppskrift', designer: d.designer ?? null, image: d.images?.[0]?.url ?? null }
      }))
    })
  }, [])
  const q = query.trim().toLowerCase()
  const shown = (list ?? []).filter(r => !q || `${r.title} ${r.designer ?? ''}`.toLowerCase().includes(q))
  return (
    <Sheet title="Velg syoppskrift" onClose={onClose}>
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Søk" className={field} />
      {list === null && <p className="text-sm text-stone-500">Henter …</p>}
      <ul className="flex flex-col divide-y divide-stone-200">
        {shown.map(r => (
          <li key={r.id}><button onClick={() => onSelect(r)} className="w-full text-left py-2.5 text-base text-stone-800">
            {r.title}{r.designer && <span className="text-sm text-stone-500"> · {r.designer}</span>}
          </button></li>
        ))}
      </ul>
    </Sheet>
  )
}

function WishForm({ mode, draft, library, onSaved, onDeleted, onClose }: {
  mode: WishMode
  draft: Draft
  library: Map<string, LibRecipe>
  onSaved: (w: Wish, lib?: LibRecipe) => void
  onDeleted: (id: string) => void
  onClose: () => void
}) {
  const existing = draft.id ? (draft as Wish) : null
  const f = draft.fetched
  const [kind, setKind] = useState<WishKind>(draft.kind ?? 'oppskrift')
  const [title, setTitle] = useState(draft.title ?? '')
  const [designer, setDesigner] = useState(draft.designer ?? '')
  const [url, setUrl] = useState(draft.url ?? '')
  const [price, setPrice] = useState(draft.price_nok?.toString().replace('.', ',') ?? '')
  const [checkedAt, setCheckedAt] = useState<string | null>(draft.price_checked_at ?? null)
  const [imageUrl, setImageUrl] = useState<string | null>(draft.image_url ?? null)
  const [yarn, setYarn] = useState<{ id: string; label: string } | null>(f?.yarn ?? null)
  const [yarnId, setYarnId] = useState<string | null>(draft.yarn_id ?? f?.yarn?.id ?? null)
  const [color, setColor] = useState(draft.color ?? '')
  const [quantity, setQuantity] = useState(draft.quantity ?? '')
  const [note, setNote] = useState(draft.note ?? '')
  const forKey = mode === 'strikk' ? 'oppskrift_id' : 'sy_recipe_id'
  const [forRecipe, setForRecipe] = useState<LibRecipe | null>(() => {
    const id = draft[forKey]
    return id ? library.get(id) ?? { id, title: 'Oppskrift', designer: null, image: null } : null
  })
  const [offer, setOffer] = useState<{ sale: number; regular: number } | null>(
    f?.sale_price_nok != null && f.price_nok != null ? { sale: f.sale_price_nok, regular: f.price_nok } : null)
  const [file, setFile] = useState<File | null>(null)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  // A recipe wish from the library is the recipe itself; only its link, price and note change.
  const recipeFromLibrary = isRecipeWish({ kind }) && !!forRecipe && (!!existing || !!draft[forKey])

  async function refetch() {
    if (!url.trim()) return
    setErr(null); setBusy('Henter …')
    try {
      const p = await fetchLink(url)
      setPrice(String(p.sale_price_nok ?? p.price_nok ?? '').replace('.', ','))
      setOffer(p.sale_price_nok != null && p.price_nok != null ? { sale: p.sale_price_nok, regular: p.price_nok } : null)
      setCheckedAt(new Date().toISOString())
      if (!imageUrl && p.image_url) setImageUrl(p.image_url)
      if (!title.trim() && p.title) setTitle(p.title)
      if (!designer.trim() && p.brand) setDesigner(p.brand)
      if (p.yarn) { setYarn(p.yarn); setYarnId(p.yarn.id) }
    } catch (e) { setErr(e instanceof Error ? e.message : 'Klarte ikke hente lenken') }
    setBusy(null)
  }

  async function save() {
    setErr(null); setBusy('Lagrer …')
    try {
      const body: Record<string, unknown> = {
        modus: mode, kind, title, designer, url, price_nok: price, price_checked_at: checkedAt, image_url: imageUrl,
        color: kind === 'oppskrift' ? null : color, quantity: kind === 'oppskrift' ? null : quantity, note,
        yarn_id: kind === 'garn' ? yarnId : null,
      }
      if (!recipeFromLibrary) body[forKey] = kind === 'oppskrift' ? null : forRecipe?.id ?? null
      let saved = existing ? await patchWish(existing.id, body) : await addWish(body)
      if (file) { setBusy('Gjør bildet mindre …'); saved = { ...saved, ...await uploadWishImage(saved.id, file) } }
      onSaved(saved, forRecipe ?? undefined)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Klarte ikke lagre')
      setBusy(null)
    }
  }

  return (
    <Sheet title={existing ? 'Endre ønske' : 'Nytt ønske'} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void save() }}>
        {recipeFromLibrary ? (
          <p className="text-base text-stone-800">{forRecipe!.title}<span className="block text-xs text-stone-500">Oppskrift i biblioteket</span></p>
        ) : (
          <>
            <div role="radiogroup" aria-label="Type" className="flex gap-1.5">
              {KINDS_BY_MODE[mode].map(k => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={chip(kind === k)}>{WISH_KIND_LABEL[k]}</button>
              ))}
            </div>
            <label className="flex flex-col gap-1 text-sm text-stone-600">Navn<input value={title} onChange={e => setTitle(e.target.value)} className={field} /></label>
            <label className="flex flex-col gap-1 text-sm text-stone-600">{kind === 'oppskrift' ? 'Designer' : 'Merke'}<input value={designer} onChange={e => setDesigner(e.target.value)} className={field} /></label>
          </>
        )}
        <div className="flex flex-col gap-1 text-sm text-stone-600">
          <label htmlFor="wish-url">Lenke</label>
          <div className="flex gap-2">
            <input id="wish-url" value={url} onChange={e => setUrl(e.target.value)} inputMode="url" placeholder="https://" className={`${field} flex-1 min-w-0`} />
            {url.trim() && <button type="button" onClick={() => void refetch()} disabled={busy !== null} className="h-11 px-3 rounded-lg border border-stone-300 bg-white text-sm disabled:opacity-40">Hent pris</button>}
          </div>
        </div>
        <label className="flex flex-col gap-1 text-sm text-stone-600">Pris (kr)
          <input value={price} onChange={e => { setPrice(e.target.value); setOffer(null) }} inputMode="decimal" className={`${field} w-32`} />
        </label>
        {(offer || checkedAt) && (
          <p className="text-xs text-stone-500 -mt-2">
            {offer && <span className="text-emerald-700">På tilbud: {formatPrice(offer.sale)} (ordinær {formatPrice(offer.regular)}). </span>}
            {checkedAt && `Hentet ${dateText(checkedAt)}.`}
          </p>
        )}
        {kind !== 'oppskrift' && (
          <>
            <div className="flex gap-2">
              <label className="flex flex-col gap-1 text-sm text-stone-600 flex-1">Farge<input value={color} onChange={e => setColor(e.target.value)} className={field} /></label>
              <label className="flex flex-col gap-1 text-sm text-stone-600 flex-1">Mengde<input value={quantity} onChange={e => setQuantity(e.target.value)} placeholder={kind === 'stoff' ? 'f.eks. 2 m' : 'f.eks. 5 nøster'} className={field} /></label>
            </div>
            {kind === 'garn' && yarn && yarnId && (
              <p className="text-xs text-stone-600">I garnkatalogen: {yarn.label} <button type="button" onClick={() => setYarnId(null)} className="underline text-stone-500">ikke dette garnet</button></p>
            )}
            <div className="flex flex-col gap-1 text-sm text-stone-600">
              Til oppskrift
              {forRecipe ? (
                <div className="flex items-center gap-2"><span className="text-base text-stone-800 flex-1 min-w-0 truncate">{forRecipe.title}</span>
                  <button type="button" onClick={() => setForRecipe(null)} className="text-sm underline">Fjern</button></div>
              ) : (
                <button type="button" onClick={() => setPicking(true)} className="h-10 px-3 self-start rounded-xl border border-stone-300 bg-white text-sm">Velg oppskrift</button>
              )}
            </div>
          </>
        )}
        <label className="flex flex-col gap-1 text-sm text-stone-600">Notat
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} placeholder={kind === 'oppskrift' ? 'f.eks. garnalternativer' : undefined}
            className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-base text-stone-900" />
        </label>
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own picture, by its address */}
          {imageUrl && !file && <img src={imageUrl} alt="" className="w-12 h-12 rounded-md object-cover border border-stone-200" />}
          <input ref={input} type="file" accept="image/*" className="hidden" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          <button type="button" onClick={() => input.current?.click()} className="h-10 px-3 rounded-xl border border-stone-300 bg-white text-sm">
            {existing?.image_path || file || imageUrl ? 'Bytt bilde' : 'Legg til bilde'}
          </button>
          {file && <span className="text-xs text-stone-500 truncate">{file.name}</span>}
        </div>
        {busy && <p className="text-xs text-stone-500">{busy}</p>}
        {err && <p className="text-sm text-red-700 break-words">{err}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 h-11 rounded-xl border border-stone-300 text-stone-700">Avbryt</button>
          <button type="submit" disabled={busy !== null || (!recipeFromLibrary && !title.trim())} className="flex-1 h-11 rounded-xl bg-[#2E5339] text-white disabled:opacity-40">Lagre</button>
        </div>
        {existing && (
          <button type="button" disabled={busy !== null} className="h-10 text-sm text-red-700"
            onClick={async () => {
              if (!window.confirm('Fjerne fra ønskelista?')) return
              try { await removeWish(existing.id); onDeleted(existing.id) } catch (e) { setErr(e instanceof Error ? e.message : 'Klarte ikke fjerne') }
            }}>Fjern fra ønskelista</button>
        )}
      </form>
      {picking && (mode === 'strikk'
        ? <ProjectRecipePicker onClose={() => setPicking(false)} onSelect={r => { setPicking(false); setForRecipe({ id: r.id, title: r.title, designer: r.designer, image: thumbnailUrl(r) }) }} />
        : <SyRecipePicker onClose={() => setPicking(false)} onSelect={r => { setPicking(false); setForRecipe(r) }} />)}
    </Sheet>
  )
}

// Ønskelista: det Maria ønsker seg i modusen hun er i, med lenke, pris og notat.
export default function OnskelistePage() {
  const mode = useMode()
  const [wishes, setWishes] = useState<Wish[] | null>(null)
  const [library, setLibrary] = useState<Map<string, LibRecipe>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [kindFilter, setKindFilter] = useState<WishKind | 'alle'>('alle')
  const [link, setLink] = useState('')
  const [fetching, setFetching] = useState(false)
  const [form, setForm] = useState<Draft | null>(null)
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    let alive = true
    supabase.from('strikk_wish').select(WISH_SELECT).eq('modus', mode).order('created_at', { ascending: false }).then(async ({ data, error: e }) => {
      if (!alive) return
      if (e) { setError(e.message); return }
      const list = (data ?? []) as Wish[]
      const ids = [...new Set(list.map(w => (mode === 'strikk' ? w.oppskrift_id : w.sy_recipe_id)).filter((x): x is string => !!x))]
      const lib = await loadLibrary(mode, ids)
      if (!alive) return
      setLibrary(lib); setWishes(list); setError(null)
    })
    return () => { alive = false }
  }, [mode])

  const shown = useMemo(() => (wishes ?? []).filter(w => kindFilter === 'alle' || w.kind === kindFilter), [wishes, kindFilter])
  const sum = shown.reduce((n, w) => n + (w.price_nok ?? 0), 0)
  const recipeOf = (w: Wish) => { const id = mode === 'strikk' ? w.oppskrift_id : w.sy_recipe_id; return id ? library.get(id) ?? null : null }

  async function startFromLink() {
    setError(null); setFetching(true)
    try {
      const p = await fetchLink(link)
      setForm({
        kind: p.yarn || mode === 'strikk' ? 'garn' : 'stoff', title: p.title, designer: p.brand, url: p.url,
        price_nok: p.sale_price_nok ?? p.price_nok, price_checked_at: new Date().toISOString(), image_url: p.image_url, fetched: p,
      })
      setLink('')
    } catch (e) {
      // The link is kept in the form, so what the shop did not give can be filled in.
      setError(`${e instanceof Error ? e.message : 'Klarte ikke hente lenken'}. Fyll inn selv.`)
      setForm({ kind: mode === 'strikk' ? 'garn' : 'stoff', url: link })
    }
    setFetching(false)
  }

  async function addFromLibrary(r: LibRecipe) {
    setPicking(false); setError(null)
    try {
      const w = await addWish(mode === 'strikk' ? { modus: 'strikk', oppskrift_id: r.id } : { modus: 'sy', sy_recipe_id: r.id, title: r.title })
      setLibrary(l => new Map(l).set(r.id, r))
      setWishes(ws => [w, ...(ws ?? [])])
    } catch (e) { setError(e instanceof Error ? e.message : 'Klarte ikke lagre') }
  }

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4">
      <div>
        <h1 className="font-serif text-2xl text-stone-800">Ønskeliste</h1>
        <p className="text-sm text-stone-500 mt-1">{mode === 'strikk' ? 'Strikkeoppskrifter, garn og tilbehør.' : 'Syoppskrifter, stoff og tilbehør.'}</p>
      </div>

      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (link.trim()) void startFromLink() }}>
        <input value={link} onChange={e => setLink(e.target.value)} inputMode="url" placeholder="Lim inn lenke fra en nettbutikk" className={`${field} flex-1 min-w-0`} />
        <button type="submit" disabled={!link.trim() || fetching} className="h-11 px-4 rounded-xl bg-[#2E5339] text-white text-sm disabled:opacity-40">{fetching ? 'Henter …' : 'Hent'}</button>
      </form>
      <div className="flex gap-2 flex-wrap">
        <button onClick={() => setForm({ kind: 'oppskrift' })} className="h-10 px-3 rounded-xl border border-stone-300 bg-white text-sm">+ Uten lenke</button>
        <button onClick={() => setPicking(true)} className="h-10 px-3 rounded-xl border border-stone-300 bg-white text-sm">Oppskrift fra biblioteket</button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto -mx-4 px-4">
        {(['alle', ...KINDS_BY_MODE[mode]] as const).map(k => (
          <button key={k} onClick={() => setKindFilter(k)} aria-pressed={kindFilter === k} className={chip(kindFilter === k)}>
            {k === 'alle' ? 'Alle' : WISH_KIND_LABEL[k]}
            <span className={kindFilter === k ? 'text-white/60' : 'text-stone-400'}> {(wishes ?? []).filter(w => k === 'alle' || w.kind === k).length}</span>
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 break-words">{error}</p>}
      {wishes === null && !error && <p className="text-sm text-stone-500">Henter ønskelista …</p>}
      {wishes !== null && shown.length === 0 && <p className="text-sm text-stone-500">Ingenting her ennå.</p>}
      {shown.length > 0 && (
        <ul data-wish-list className="flex flex-col divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white overflow-hidden">
          {shown.map(w => {
            const r = recipeOf(w)
            const self = isRecipeWish(w) ? r : null
            const img = wishImageUrl(w) ?? self?.image ?? null
            const title = self?.title ?? w.title ?? 'Uten navn'
            const recipeHref = r ? (mode === 'strikk' ? `/strikk/oppskrifter/${r.id}` : null) : null
            return (
              <li key={w.id} data-wish={w.kind} className="flex gap-3 px-3 py-2.5">
                <div className="w-12 h-16 shrink-0 rounded-md border border-stone-200 bg-stone-100 overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a small picture, from storage or the shop */}
                  {img && <img src={img} alt="" loading="lazy" className="w-full h-full object-cover object-top" />}
                </div>
                <div className="flex-1 min-w-0">
                  {self && recipeHref
                    ? <Link href={recipeHref} className="block text-base text-stone-800 truncate hover:underline">{title}</Link>
                    : <div className="text-base text-stone-800 truncate">{title}</div>}
                  <div className="text-sm text-stone-500 truncate">
                    {[WISH_KIND_LABEL[w.kind], self?.designer ?? w.designer, w.color, w.quantity, self ? 'i biblioteket' : null, formatPrice(w.price_nok)].filter(Boolean).join(' · ')}
                  </div>
                  {!self && r && <p className="text-xs text-stone-600">Til {recipeHref ? <Link href={recipeHref} className="underline">{r.title}</Link> : r.title}</p>}
                  {w.kind === 'garn' && w.yarn_id && (
                    <Link href={`/strikk/garnlager?tab=alternativ&finn=oppskrifter&t1=${w.yarn_id}`} className="text-xs text-[#8B6340] underline">Hva kan jeg strikke med det?</Link>
                  )}
                  {w.note && <p className="text-xs text-stone-600 mt-0.5 line-clamp-2 whitespace-pre-line">{w.note}</p>}
                  {w.url && <a href={w.url} target="_blank" rel="noreferrer" className="text-xs text-[#8B6340] underline break-all line-clamp-1">{shortUrl(w.url)}</a>}
                  {w.price_checked_at && <p className="text-[11px] text-stone-400">Pris hentet {dateText(w.price_checked_at)}</p>}
                </div>
                <button onClick={() => setForm(w)} aria-label={`Endre ${title}`} className="w-10 h-10 shrink-0 flex items-center justify-center text-stone-500">
                  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {sum > 0 && <p className="text-sm text-stone-600 text-right">Sum: {formatPrice(sum)}</p>}

      {form && (
        <WishForm mode={mode} draft={form} library={library} onClose={() => setForm(null)}
          onSaved={(w, lib) => {
            if (lib) setLibrary(l => new Map(l).set(lib.id, lib))
            setWishes(ws => (ws ?? []).some(x => x.id === w.id) ? (ws ?? []).map(x => (x.id === w.id ? w : x)) : [w, ...(ws ?? [])])
            setForm(null)
          }}
          onDeleted={id => { setWishes(ws => (ws ?? []).filter(x => x.id !== id)); setForm(null) }} />
      )}
      {picking && (mode === 'strikk'
        ? <ProjectRecipePicker onClose={() => setPicking(false)} onSelect={r => void addFromLibrary({ id: r.id, title: r.title, designer: r.designer, image: thumbnailUrl(r) })} />
        : <SyRecipePicker onClose={() => setPicking(false)} onSelect={r => void addFromLibrary(r)} />)}
    </div>
  )
}
