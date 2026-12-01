'use client'

import { useRef, useState } from 'react'

async function patchYarn(id: string, body: { favorite?: boolean | null; price_per_skein?: number | null }) {
  const res = await fetch(`/api/strikk/yarn/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Lagring feilet (${res.status})`)
}

// Stjerne for favoritt og prisen per nøste, brukt overalt et garn vises: i garnlageret, i
// alternativene, i garnvelgeren i prosjektet og i garnfilteret i oppskriftene. Prisen står
// som tekst: Marias egen pris, ellers prisen hentet fra en butikk (migrasjon 033) med
// butikken under. Et trykk på den gir feltet for egen pris; den hentede prisen fyller det aldri.
export default function YarnFavoriteStar({ yarnId, favorite, pricePerSkein, fetchedPrice, fetchedSource, onChange }: {
  yarnId: string
  favorite: boolean | null
  pricePerSkein: number | null
  fetchedPrice?: number | null
  fetchedSource?: string | null
  onChange: (next: { favorite?: boolean | null; price_per_skein?: number | null }) => void
}) {
  const [price, setPrice] = useState(pricePerSkein?.toString() ?? '')
  const [editing, setEditing] = useState(false)
  // Escape closes the field, and closing it blurs it: this stops that blur from saving.
  const cancelled = useRef(false)

  async function toggleFavorite(e: React.MouseEvent) {
    e.stopPropagation()
    const next = !favorite
    onChange({ favorite: next })
    try { await patchYarn(yarnId, { favorite: next }) } catch { onChange({ favorite: favorite ?? null }) }
  }

  async function commitPrice() {
    setEditing(false)
    if (cancelled.current) { cancelled.current = false; setPrice(pricePerSkein?.toString() ?? ''); return }
    const n = price.trim() === '' ? null : Number(price.replace(',', '.'))
    const value = n !== null && Number.isFinite(n) && n >= 0 ? n : null
    setPrice(value?.toString() ?? '')
    if (value === pricePerSkein) return
    onChange({ price_per_skein: value })
    try { await patchYarn(yarnId, { price_per_skein: value }) } catch { /* left as entered locally */ }
  }

  const fetchedKr = fetchedPrice === null || fetchedPrice === undefined ? null : Number(fetchedPrice)
  const kr = (v: number) => v.toLocaleString('nb-NO', { maximumFractionDigits: 2 })
  const notFound = fetchedKr === null && !!fetchedSource
  const shown = pricePerSkein !== null
    ? { main: `${kr(pricePerSkein)} kr`, sub: 'egen pris', spoken: `${kr(pricePerSkein)} kr, egen pris` }
    : fetchedKr !== null
      ? { main: `ca. ${kr(fetchedKr)} kr`, sub: fetchedSource ?? null, spoken: `ca. ${kr(fetchedKr)} kr${fetchedSource ? ` fra ${fetchedSource}` : ''}` }
      : notFound
        ? { main: 'Pris ikke funnet', sub: null, spoken: 'ikke funnet' }
        : { main: 'kr/nøste', sub: null, spoken: 'ingen' }

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
      <button type="button" onClick={toggleFavorite} aria-pressed={!!favorite}
        aria-label={favorite ? 'Fjern som favoritt' : 'Merk som favoritt'}
        className={`w-7 h-7 flex items-center justify-center rounded-full ${favorite ? 'text-amber-500' : 'text-stone-300'}`}>
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill={favorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round"
            d="M12 3.5l2.6 5.5 6 .7-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.2 6-.7z" />
        </svg>
      </button>
      {editing ? (
        <input
          autoFocus inputMode="decimal" value={price} aria-label="Egen pris per nøste i kroner"
          placeholder={fetchedKr !== null ? `ca. ${kr(fetchedKr)}` : 'kr/nøste'}
          onChange={e => setPrice(e.target.value)}
          onBlur={() => void commitPrice()}
          onKeyDown={e => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') { cancelled.current = true; (e.target as HTMLInputElement).blur() }
          }}
          className="w-20 h-7 px-1.5 rounded-md border border-stone-300 bg-white text-base sm:text-xs text-stone-700"
        />
      ) : (
        <button type="button" onClick={() => setEditing(true)} title={shown.sub ?? undefined}
          aria-label={`Pris per nøste: ${shown.spoken}. Trykk for å skrive egen pris`}
          className="flex flex-col items-start leading-tight min-w-0 max-w-[8rem] text-left rounded px-0.5">
          <span className={`text-xs whitespace-nowrap ${shown.main === 'kr/nøste' || notFound && pricePerSkein === null ? 'text-stone-400' : 'text-stone-600'}`}>{shown.main}</span>
          {shown.sub && <span className="text-[10px] text-stone-400 truncate max-w-full">{shown.sub}</span>}
        </button>
      )}
    </span>
  )
}
