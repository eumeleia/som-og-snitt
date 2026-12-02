'use client'

export const dynamic = 'force-dynamic'

import { Suspense, useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useHistoryVisning } from '../_shared/useHistoryVisning'
import { RecipePicker, type PickerRecipe } from '../_shared/RecipePicker'
import { ProjectPicker, type PickerProject } from '../_shared/ProjectPicker'
import { supabase, erSupabaseStorageUrl } from '@/lib/supabase'
import { moveToTrash } from '@/lib/soppelkurv-client'
import { deepClone } from '@/lib/deep-clone'
import {
  unikeProduktnumre, formaterMengdeAntall, byggProduktFraLagerVare, enhetsfeltFraKategori, type Kandidat,
} from '@/lib/vareoppslag'
import {
  byggKvitteringsfilnavn, beregnMaalstorrelse, velgKvitteringsstrategi, VERCEL_PAYLOAD_GRENSE_MB,
  grupperImporterteKvitteringer, type ImportertKvitteringGruppe,
} from '@/lib/kvittering'

// ── Types ─────────────────────────────────────────────────────────────────────

type Kategori   = 'Stoff' | 'Tilbehør' | 'Utstyr'
type StoffType  = 'Hovedstoff' | 'Fôr' | 'Mellomlegg' | 'Annet'
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
type SortOrder  = 'newest' | 'oldest' | 'name'

interface InventoryItemData {
  kategori:      Kategori
  navn:          string
  bilde:         string
  // Galleri — flere bilder ENN hovedbildet, samme mønster som ProjectData.images i
  // projects/page.tsx. Bevisst et EGET felt, ikke images[0]===hovedbilde slik prosjekter
  // gjør det: bilde er allerede en etablert streng brukt i hele appen (kortvisning,
  // søk osv.), og å bytte den ut med en avledet verdi ville krevd å migrere/lese
  // annerledes overalt. bilder er derfor rene TILLEGGSBILDER, uavhengig av hovedbildet.
  bilder?:       string[]
  notater:       string
  tenktTil:      string
  plassering:    string
  kjopsdato:     string
  kilde:         string
  // Kvitteringsimport — satt når varen kommer fra /api/les-kvittering + /api/slaa-opp-vare.
  // produktnummer er nummeret fra KVITTERINGEN, ikke fra produktsidens URL: kvitteringens
  // nummer kan være et variantnummer siden ikke viser riktig (se vareoppslag.ts).
  produktUrl?:     string
  produktnummer?:  string
  betaltPris?:     string
  bilagsnummer?:   string
  // Stoff
  materiale?:    string
  bredde?:       string
  vekt?:         string
  vask?:         string
  krymp?:        string
  sertifisering?: string
  type?:         StoffType
  mengde?:       string
  forbrukStoff?: string
  // Fritekst — beholdt som fallback for rader lagret FØR koblingen under fantes, og for
  // et prosjekt/en oppskrift som ikke (ennå) finnes i biblioteket. Når en ekte kobling er
  // satt, vises DEN i UI-en; fritekstfeltet vises bare når ingen av id-feltene er satt.
  tiltenktProsjekt?: string
  tiltenktProsjektId?: string
  tiltenktProsjektNavn?: string
  tiltenktOppskriftId?: string
  tiltenktOppskriftNavn?: string
  // Tilbehør
  underkategori?: string
  antall?:        string
  farge?:         string
  lengde?:        string   // for Glidelås
  forbruksniva?:  'ubrukt' | 'lite-brukt' | 'mye-brukt' | 'oppbrukt'
  // Broderitråd/Broderigarn — trådpalett brukt av broderi-arrangøren (KomposisjonEditor)
  // for å vise EKTE trådfarge i stedet for Brothers generiske PEC-farge, se
  // arranger/minTraadpalett.ts. hex er brukerens egen, redigerbare visningsfarge — IKKE
  // hentet fra en fasit noe sted, siden ekte tråd varierer fra skjerm/lys uansett.
  hex?:           string
  merke?:         string
  tradkode?:      string
  iBroderipalett?: boolean
  // Utstyr
  utstyrstype?:  string
  detaljer?:     string
  brukesTil?:    string   // hva utstyret kan brukes til
  arkivert?:     boolean
}

interface InventoryItem {
  id: string
  created_at: string
  data: InventoryItemData
}

// ── Constants ─────────────────────────────────────────────────────────────────

const KATEGORIER: Kategori[]  = ['Stoff', 'Tilbehør', 'Utstyr']
const STOFF_TYPES: StoffType[] = ['Hovedstoff', 'Fôr', 'Mellomlegg', 'Annet']
const TILBEHOR_CHIPS = ['Sytråd', 'Overlocktråd', 'Broderigarn', 'Broderitråd', 'Glidelås', 'Vliselin', 'Knapper', 'Elastikk', 'Skråbånd']
const UTSTYR_CHIPS   = ['Nål', 'Symaskinfot', 'Nålebord', 'Saks', 'Rull', 'Måleband', 'Annet']

const THREAD_UNDERKATEGORIER = new Set(['Sytråd', 'Overlocktråd', 'Broderigarn', 'Broderitråd'])

// Underkategoriene broderi-arrangørens trådpalett faktisk bruker — snevrere enn
// THREAD_UNDERKATEGORIER (som også dekker vanlig sy-/overlocktråd, uten mening for en
// broderimaskins fargevalg).
const BRODERITRAD_UNDERKATEGORIER = new Set(['Broderitråd', 'Broderigarn'])

const FORBRUKSNIVA_OPTIONS: { value: InventoryItemData['forbruksniva']; label: string; cls: string }[] = [
  { value: 'ubrukt',    label: 'Ubrukt',    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { value: 'lite-brukt', label: 'Lite brukt', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  { value: 'mye-brukt', label: 'Mye brukt', cls: 'bg-orange-50 text-orange-700 border-orange-200' },
  { value: 'oppbrukt',  label: 'Oppbrukt',  cls: 'bg-red-50 text-red-400 border-red-200' },
]

const KATEGORI_STYLE: Record<Kategori, string> = {
  Stoff:    'bg-[#F5EFE6] text-[#8B6340] border-[#D4A574]',
  Tilbehør: 'bg-teal-50 text-teal-700 border-teal-200',
  Utstyr:   'bg-sky-50 text-sky-700 border-sky-200',
}

function emptyData(kategori: Kategori): InventoryItemData {
  return {
    kategori, navn: '', bilde: '', notater: '', tenktTil: '', plassering: '', kjopsdato: '', kilde: '',
    ...(kategori === 'Stoff' ? { mengde: '1 m' } : {}),
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function apiImportFabric(url: string) {
  const r = await fetch('/api/import-fabric', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  const j = await r.json()
  if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`)
  return j.fabric as {
    navn: string; materiale: string; bredde: string
    vekt: string; vask: string; bilde: string
    krymp: string; sertifisering: string
  }
}

// Laster ned et eksternt produktbilde og lagrer det permanent i Supabase Storage, i
// stedet for å la lagerraden peke videre til selgerens server — den kan fjerne bildet
// når som helst («Twill, navy» og «Blank sateng petrol» viser alt-tekst i lageret i dag,
// nettopp av den grunn). Kaster ALDRI: feiler henting eller opplasting, faller den
// tilbake til den opprinnelige URL-en og sier fra via lagretPermanent, slik at en
// bilde-feil aldri kan stoppe en import.
async function lagreProduktbildePermanent(bildeUrl: string): Promise<{ url: string; lagretPermanent: boolean }> {
  if (!bildeUrl || erSupabaseStorageUrl(bildeUrl)) return { url: bildeUrl, lagretPermanent: true }
  try {
    const res = await fetch('/api/lagre-produktbilde', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: bildeUrl }),
    })
    const j = await res.json()
    if (j.ok && j.url) return { url: j.url, lagretPermanent: true }
    return { url: bildeUrl, lagretPermanent: false }
  } catch {
    return { url: bildeUrl, lagretPermanent: false }
  }
}

// ── Shared UI ─────────────────────────────────────────────────────────────────

const inputCls = 'w-full px-3 py-2 border border-stone-200 rounded-lg text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-stone-300 transition'
const labelCls = 'block text-xs font-semibold tracking-widest uppercase text-stone-400 mb-1.5'

function chipCls(active: boolean) {
  return `px-2.5 py-1 rounded-full text-xs border transition-colors ${
    active
      ? 'bg-stone-800 text-white border-stone-800'
      : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
  }`
}

function Spinner() {
  return <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-70" />
}

function SectionHeading({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return (
    <div className={`flex items-center gap-4 mb-5 ${first ? '' : 'mt-12'}`}>
      <h2 className="font-serif text-xl text-stone-600 whitespace-nowrap">{children}</h2>
      <div className="flex-1 border-t border-stone-200" />
    </div>
  )
}

function Badge({ label, cls }: { label: string; cls: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium ${cls}`}>
      {label}
    </span>
  )
}

// ── InventoryCard ─────────────────────────────────────────────────────────────

function InventoryCard({ item, onEdit, onDelete, onArchive, selectable, selected, onSelect }: {
  item: InventoryItem
  onEdit: () => void
  onDelete: () => void
  onArchive?: () => void
  selectable?: boolean
  selected?: boolean
  onSelect?: () => void
}) {
  const d = item.data
  const erArkivert = Boolean(d.arkivert)

  const subtitleBase = d.kategori === 'Stoff' ? (d.materiale ?? '')
    : d.kategori === 'Tilbehør' ? (d.underkategori ?? '')
    : (d.utstyrstype ?? '')

  const subtitle = d.kategori === 'Tilbehør' && d.farge && d.farge !== d.navn
    ? `${subtitleBase}${subtitleBase ? ' · ' : ''}${d.farge}`
    : subtitleBase

  const badge = d.kategori === 'Stoff' ? d.mengde
    : d.kategori === 'Tilbehør' ? d.antall
    : null

  const forbruksInfo = d.kategori === 'Tilbehør' && d.underkategori && THREAD_UNDERKATEGORIER.has(d.underkategori)
    ? FORBRUKSNIVA_OPTIONS.find(o => o.value === d.forbruksniva)
    : null

  function handleClick() {
    if (selectable && onSelect) { onSelect(); return }
    onEdit()
  }

  return (
    <article
      onClick={handleClick}
      className={`group bg-white rounded-xl border shadow-sm hover:shadow-md transition-all cursor-pointer overflow-hidden flex flex-col h-full relative min-w-0 ${
        selected ? 'border-stone-500 ring-2 ring-stone-400' : 'border-stone-200'
      } ${erArkivert ? 'opacity-60' : ''}`}
    >
      {selectable && (
        <div className={`absolute top-2 left-2 z-10 w-5 h-5 rounded border-2 flex items-center justify-center ${
          selected ? 'bg-stone-800 border-stone-800' : 'bg-white/80 border-stone-300'
        }`}>
          {selected && (
            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          )}
        </div>
      )}
      <div className="w-full aspect-[5/4] bg-stone-50 overflow-hidden relative">
        {d.bilde ? (
          <img src={d.bilde} alt={d.navn}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <svg className="w-10 h-10 text-stone-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
          </div>
        )}
        <div
          className="absolute bottom-0 left-0 right-0 px-3 pt-2 pb-1.5 flex flex-col"
          style={{ backgroundColor: 'rgba(250,247,244,0.78)' }}
        >
          <h3 className="font-serif text-base font-semibold text-stone-800 line-clamp-3 mt-0">
            {d.navn || <span className="text-stone-300 italic font-light">Uten navn</span>}
          </h3>
          <p className="text-xs text-stone-500 truncate">{subtitle || ' '}</p>
        </div>
      </div>

      {/* Room at the ends for the archive and delete buttons in the corners, so they do not
          lie on the amount and the category. */}
      <div className={`py-2 flex items-center justify-between border-t border-stone-100 min-w-0 ${
        selectable ? 'px-3' : `${onArchive ? 'pl-9' : 'pl-3'} pr-9`
      }`}>
        <div className="text-xs text-stone-500 truncate min-w-0 mr-1 flex-1 flex items-center gap-1.5">
          {d.hex && (
            <span
              className="w-3.5 h-3.5 rounded-full border border-stone-300 flex-shrink-0"
              style={{ backgroundColor: d.hex }}
              title={d.hex}
            />
          )}
          {badge && <span className="font-medium">{badge}</span>}
          {forbruksInfo && (
            <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-xs font-medium ${forbruksInfo.cls}`}>
              {forbruksInfo.label}
            </span>
          )}
          {erArkivert && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded border text-xs font-medium bg-stone-100 text-stone-500 border-stone-200">
              Arkivert
            </span>
          )}
        </div>
        <Badge label={d.kategori} cls={KATEGORI_STYLE[d.kategori]} />
      </div>

      {!selectable && (
        <>
          {onArchive && (
            <button
              onClick={e => { e.stopPropagation(); onArchive() }}
              className="absolute bottom-1 left-1.5 z-10 p-1.5 rounded-lg hover:bg-amber-50 text-stone-200 hover:text-amber-500 transition-colors"
              title={erArkivert ? 'Gjenopprett' : 'Arkiver'}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
              </svg>
            </button>
          )}
          <button
            onClick={e => { e.stopPropagation(); onDelete() }}
            aria-label={`Slett ${d.navn || 'varen'}`}
            className="absolute bottom-1 right-1.5 z-10 p-1.5 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </>
      )}
    </article>
  )
}

// ── NewInventoryModal ─────────────────────────────────────────────────────────

function NewInventoryModal({ onCreate, onClose, initialKategori = 'Stoff' }: {
  onCreate: (data: InventoryItemData) => Promise<void>
  onClose: () => void
  initialKategori?: Kategori
}) {
  const [kategori, setKategori]       = useState<Kategori>(initialKategori)
  const [mode, setMode]               = useState<'choose' | 'url-import' | 'form'>('choose')
  const [importing, setImporting]     = useState(false)
  const [importUrl, setImportUrl]     = useState('')
  const [navn, setNavn]               = useState('')
  const [underkategori, setUnderkategori] = useState('')
  const [utstyrstype, setUtstyrstype] = useState('')
  const [creating, setCreating]       = useState(false)
  const [error, setError]             = useState('')

  function selectKategori(k: Kategori) {
    setKategori(k); setMode('choose'); setError('')
  }

  async function handleImport() {
    if (!importUrl.trim()) return
    setImporting(true)
    setError('')
    try {
      const result = await apiImportFabric(importUrl.trim())
      const bilde = result.bilde ? (await lagreProduktbildePermanent(result.bilde)).url : ''
      let data: InventoryItemData
      if (kategori === 'Stoff') {
        data = {
          ...emptyData('Stoff'),
          type:      'Hovedstoff',
          navn:      result.navn      || 'Nytt stoff',
          materiale: result.materiale || '',
          bredde:    result.bredde    || '',
          vekt:      result.vekt      || '',
          vask:      result.vask      || '',
          krymp:         result.krymp         || '',
          sertifisering: result.sertifisering || '',
          bilde,
          kilde:     importUrl.trim(),
        }
      } else if (kategori === 'Tilbehør') {
        data = {
          ...emptyData('Tilbehør'),
          navn:          result.navn  || 'Nytt tilbehør',
          farge:         result.materiale || '',
          bilde,
          underkategori: underkategori.trim(),
          kilde:         importUrl.trim(),
        }
      } else {
        data = {
          ...emptyData('Utstyr'),
          navn:       result.navn  || 'Nytt utstyr',
          detaljer:   result.materiale || '',
          bilde,
          utstyrstype: utstyrstype.trim(),
          kilde:      importUrl.trim(),
        }
      }
      await onCreate(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Noe gikk galt')
      setImporting(false)
    }
  }

  async function handleCreate() {
    if (!navn.trim()) return
    setCreating(true)
    setError('')
    try {
      const data: InventoryItemData = {
        ...emptyData(kategori),
        navn: navn.trim(),
        ...(kategori === 'Stoff'    && { type: 'Hovedstoff' as StoffType }),
        ...(kategori === 'Tilbehør' && { underkategori: underkategori.trim() }),
        ...(kategori === 'Utstyr'   && { utstyrstype:   utstyrstype.trim() }),
      }
      await onCreate(data)
    } catch {
      setError('Noe gikk galt. Prøv igjen.')
      setCreating(false)
    }
  }

  const showForm = mode === 'form'
  const busy     = importing || creating

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={!busy ? onClose : undefined} />
      <div className="relative bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">

        {importing ? (
          <div className="px-6 py-14 text-center">
            <div className="w-10 h-10 border-2 border-stone-200 border-t-stone-600 rounded-full animate-spin mx-auto mb-5" />
            <p className="font-serif text-lg text-stone-700">Importerer…</p>
          </div>
        ) : (
          <>
            <div className="px-6 pt-6 pb-0">
              <h3 className="font-serif text-2xl text-stone-800 mb-4">Legg til i lager</h3>
              <div className="flex gap-1 p-1 bg-stone-100 rounded-xl mb-5">
                {KATEGORIER.map(k => (
                  <button key={k} onClick={() => selectKategori(k)}
                    className={`flex-1 py-1.5 text-sm rounded-lg font-medium transition-colors ${
                      kategori === k ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'
                    }`}>
                    {k}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-6 pb-6 space-y-3">

              {/* Velg metode (alle kategorier) */}
              {mode === 'choose' && (
                <>
                  <button
                    onClick={() => setMode('url-import')}
                    className="w-full border-2 border-dashed border-stone-200 rounded-2xl p-6 text-center hover:border-[#C9A57A] hover:bg-amber-50/30 transition-colors cursor-pointer group">
                    <svg className="w-8 h-8 text-stone-300 group-hover:text-[#C9A57A] mx-auto mb-2 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                    </svg>
                    <p className="font-medium text-stone-700 mb-0.5">Importer fra URL</p>
                    <p className="text-xs text-stone-400">
                      {kategori === 'Stoff' ? 'Selfmade, Stoff & Stil o.l. — Claude henter detaljer automatisk'
                       : 'Finn produktside — Claude henter navn og bilde'}
                    </p>
                  </button>
                  <button onClick={() => setMode('form')}
                    className="w-full py-2.5 text-sm text-stone-500 hover:text-stone-700 transition-colors">
                    Legg til manuelt
                  </button>
                </>
              )}

              {/* URL import */}
              {mode === 'url-import' && (
                <>
                  <div>
                    <label className={labelCls}>URL</label>
                    <input className={inputCls} value={importUrl} autoFocus
                      onChange={e => setImportUrl(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleImport()}
                      placeholder="https://…" />
                  </div>
                  {kategori === 'Tilbehør' && (
                    <div>
                      <label className={labelCls}>Underkategori (valgfritt)</label>
                      <div className="flex flex-wrap gap-1.5">
                        {TILBEHOR_CHIPS.map(c => (
                          <button key={c} onClick={() => setUnderkategori(c)} className={chipCls(underkategori === c)}>
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {kategori === 'Utstyr' && (
                    <div>
                      <label className={labelCls}>Utstyrstype (valgfritt)</label>
                      <div className="flex flex-wrap gap-1.5">
                        {UTSTYR_CHIPS.map(c => (
                          <button key={c} onClick={() => setUtstyrstype(c)} className={chipCls(utstyrstype === c)}>
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {error && <p className="text-xs text-red-500">{error}</p>}
                  <button onClick={handleImport} disabled={!importUrl.trim()}
                    className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                    Importer
                  </button>
                  <button onClick={() => { setMode('choose'); setError('') }}
                    className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
                    Tilbake
                  </button>
                </>
              )}

              {/* Manuelt skjema */}
              {showForm && (
                <>
                  <div>
                    <label className={labelCls}>Navn *</label>
                    <input className={inputCls} value={navn} autoFocus
                      onChange={e => setNavn(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleCreate()}
                      placeholder={
                        kategori === 'Stoff'    ? 'F.eks. Linjersey i marineblå'
                        : kategori === 'Tilbehør' ? 'F.eks. Hvit sytråd'
                        : 'F.eks. Universalnål str. 80'
                      } />
                  </div>

                  {kategori === 'Tilbehør' && (
                    <div>
                      <label className={labelCls}>Underkategori</label>
                      <input className={inputCls} value={underkategori}
                        onChange={e => setUnderkategori(e.target.value)}
                        placeholder="F.eks. Sytråd" />
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {TILBEHOR_CHIPS.map(c => (
                          <button key={c} onClick={() => setUnderkategori(c)} className={chipCls(underkategori === c)}>
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {kategori === 'Utstyr' && (
                    <div>
                      <label className={labelCls}>Utstyrstype</label>
                      <input className={inputCls} value={utstyrstype}
                        onChange={e => setUtstyrstype(e.target.value)}
                        placeholder="F.eks. Symaskinfot" />
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {UTSTYR_CHIPS.map(c => (
                          <button key={c} onClick={() => setUtstyrstype(c)} className={chipCls(utstyrstype === c)}>
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {error && <p className="text-xs text-red-500">{error}</p>}
                  <button onClick={handleCreate} disabled={!navn.trim() || creating}
                    className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                    {creating && <Spinner />}
                    {creating ? 'Oppretter…' : 'Legg til'}
                  </button>
                  <button onClick={() => { setMode('choose'); setError('') }}
                    className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
                    Tilbake
                  </button>
                </>
              )}

              {mode !== 'url-import' && (
                <button onClick={onClose}
                  className="w-full py-1.5 text-sm text-stone-300 hover:text-stone-500 transition-colors">
                  Avbryt
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ── ImageUploadModal ──────────────────────────────────────────────────────────

function ImageUploadModal({ onAdd, onClose }: {
  onAdd: (url: string) => void; onClose: () => void
}) {
  const [tab, setTab]           = useState<'file' | 'url'>('file')
  const [url, setUrl]           = useState('')
  const [file, setFile]         = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError]       = useState('')
  const fileInputRef            = useRef<HTMLInputElement>(null)

  async function handleUpload() {
    if (!file) return
    setUploading(true); setError('')
    try {
      const ext      = file.name.split('.').pop() ?? 'jpg'
      const filename = `inventory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('project-images').upload(filename, file, { contentType: file.type })
      if (upErr) throw upErr
      const { data } = supabase.storage.from('project-images').getPublicUrl(filename)
      onAdd(data.publicUrl); onClose()
    } catch {
      setError('Opplasting feilet. Prøv igjen.')
    } finally {
      setUploading(false)
    }
  }

  function handleUrl() {
    if (!url.trim()) return
    onAdd(url.trim()); onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
        <div className="flex border-b border-stone-100">
          {(['file', 'url'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`flex-1 py-3.5 text-sm font-medium transition-colors border-b-2 ${
                tab === t ? 'text-stone-800 border-stone-800' : 'text-stone-400 border-transparent hover:text-stone-600'
              }`}>
              {t === 'file' ? 'Last opp fil' : 'Lim inn URL'}
            </button>
          ))}
        </div>
        <div className="p-5 space-y-4">
          {tab === 'file' ? (
            <>
              <div onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-stone-200 rounded-xl p-8 text-center cursor-pointer hover:border-stone-300 hover:bg-stone-50 transition-colors">
                {file ? (
                  <p className="text-sm text-stone-700 font-medium truncate">{file.name}</p>
                ) : (
                  <>
                    <svg className="w-10 h-10 text-stone-300 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <p className="text-sm text-stone-400">Trykk for å velge bilde</p>
                    <p className="text-xs text-stone-300 mt-1">JPG, PNG, WEBP</p>
                  </>
                )}
              </div>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp"
                className="hidden" onChange={e => { setFile(e.target.files?.[0] ?? null); setError('') }} />
              {error && <p className="text-xs text-red-500">{error}</p>}
              <button onClick={handleUpload} disabled={!file || uploading}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {uploading && <Spinner />}
                {uploading ? 'Laster opp…' : 'Last opp'}
              </button>
            </>
          ) : (
            <>
              <div>
                <label className={labelCls}>Bilde-URL</label>
                <input className={inputCls} value={url} autoFocus
                  onChange={e => setUrl(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleUrl()}
                  placeholder="https://…" />
              </div>
              <button onClick={handleUrl} disabled={!url.trim()}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                Legg til
              </button>
            </>
          )}
          <button onClick={onClose}
            className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
            Avbryt
          </button>
        </div>
      </div>
    </div>
  )
}

// ── KvitteringImportModal ───────────────────────────────────────────────────────
// Del 1: leser bildet og viser resultatet (skriver ingenting).
// Del 2: slår varene opp mot selfmade.com og importerer de valgte til lageret.

interface KvitteringLinjeVisning {
  produktnummer: string
  navn:          string
  antall:        number
  enhetspris:    number
  linjesum:      number
}

interface KvitteringRabattVisning {
  tekst: string
  belop: number
}

interface KvitteringSvar {
  bilagsnummer: string
  dato:         string
  butikk:       string
  sum:          number
  linjer:       KvitteringLinjeVisning[]
  rabatter:     KvitteringRabattVisning[]
  summeringssjekk: { ok: boolean; differanse: number }
}

interface ProduktTreff {
  url:            string
  navn:           string
  kategori:       Kategori
  underkategori?: string
  utstyrstype?:   string
  materiale?:     string
  bredde?:        string
  vekt?:          string
  vask?:          string
  krymp?:         string
  sertifisering?: string
  bilde?:         string
  enhetsfelt:     'mengde' | 'antall'
  sidenummer:     string
  variantHale:    string | null
}

// kilde skiller UI-visningen av HVOR et treff kom fra — 'lager' (fantes fra før, ingen
// nettkall gjort) og 'kvittering' (lagt inn med det kvitteringen selv oppgir, heller
// ingen nettkall) skal begge merkes tydelig, i motsetning til et ekte selfmade.com-treff.
// Tilstanden en rad hadde FØR «legg inn fra kvitteringen» ble trykt — tatt vare på slik at
// «Angre» kan gå tilbake dit, kandidatliste og alt, i stedet for at raden bare forsvinner.
type ForrigeTilstand = { fase: 'ikkeFunnet' } | { fase: 'flereTreff'; kandidater: Kandidat[] }

type RadTilstand =
  | { fase: 'venter' }
  | { fase: 'slaarOpp' }
  | { fase: 'funnet';      produkt: ProduktTreff; kilde: 'selfmade' | 'lager' }
  | { fase: 'funnet';      produkt: ProduktTreff; kilde: 'kvittering'; forrigeTilstand: ForrigeTilstand }
  | { fase: 'flereTreff';  kandidater: Kandidat[] }
  | { fase: 'ikkeFunnet' }
  | { fase: 'feil';        melding: string }

// Leser et fetch-svar trygt: sjekker content-type FØR parsing, i stedet for å anta JSON og
// kræsje på f.eks. Vercels rene tekst-413 («Request Entity Too Large») når kroppen er for
// stor. Det var akkurat DEN feilen som viste seg som et uleselig JSON-parse-utdrag.
async function parseJsonEllerFeil(res: Response, standardfeil: string) {
  const erJson = (res.headers.get('content-type') ?? '').includes('application/json')
  if (!erJson) {
    const tekst = await res.text()
    console.error(`[${standardfeil}] Ikke-JSON-svar (HTTP ${res.status}):`, tekst.slice(0, 500))
    if (res.status === 413) {
      throw new Error(`Filen er for stor til å sendes (maks ${VERCEL_PAYLOAD_GRENSE_MB} MB).`)
    }
    throw new Error(`${standardfeil} (uventet svar fra serveren, HTTP ${res.status})`)
  }
  const json = await res.json()
  if (!res.ok) throw new Error(json.error ?? standardfeil)
  return json
}

// Skalerer kvitteringsbildet ned FØR sending, av samme grunn som sharp gjør det server-side
// i lib/heic.ts — men her for å unngå Vercels 4,5 MB grense i utgangspunktet, ikke bare for
// å spare Claude-tokens. `file`-state i modalen røres aldri: denne lager en egen, midlertidig
// kopi bare til lese-requesten, og originalen forblir det som arkiveres i Drive etterpå.
async function forberedKvitteringsbilde(file: File): Promise<File> {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    bitmap = null
  }

  const strategi = velgKvitteringsstrategi(bitmap !== null, file.size)

  if (strategi === 'avvis') {
    throw new Error(
      `Bildet kunne ikke leses i nettleseren og er for stort til å sendes ` +
      `(${(file.size / 1024 / 1024).toFixed(1)} MB, maks ${VERCEL_PAYLOAD_GRENSE_MB} MB). ` +
      `Åpne det og lagre som JPEG først.`,
    )
  }
  if (strategi === 'send-original' || !bitmap) return file

  const { bredde, hoyde } = beregnMaalstorrelse(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = bredde
  canvas.height = hoyde
  const ctx = canvas.getContext('2d')
  if (!ctx) { bitmap.close(); return file } // urealistisk, men ikke sperr importen for det

  ctx.drawImage(bitmap, 0, 0, bredde, hoyde)
  bitmap.close()

  const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
  if (!blob) return file
  return new File([blob], file.name, { type: 'image/jpeg' })
}

async function slaOppVare(produktnummer: string, kvitteringsnavn: string, valgtUrl?: string): Promise<RadTilstand> {
  try {
    const res = await fetch('/api/slaa-opp-vare', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ produktnummer, kvitteringsnavn, valgtUrl }),
    })
    const j = await parseJsonEllerFeil(res, 'Oppslag feilet')
    if (j.tilstand === 'funnet')     return { fase: 'funnet', produkt: j.produkt, kilde: 'selfmade' }
    if (j.tilstand === 'flereTreff') return { fase: 'flereTreff', kandidater: j.kandidater }
    if (j.tilstand === 'ikkeFunnet') return { fase: 'ikkeFunnet' }
    return { fase: 'feil', melding: j.melding ?? 'Oppslag feilet' }
  } catch (err) {
    return { fase: 'feil', melding: err instanceof Error ? err.message : 'Oppslag feilet' }
  }
}

// Finner den nyeste lagerraden med samme produktnummer og bygger et treff av DEN, uten
// nettkall — ca. 90 % av API-kostnaden på en kvittering er oppslag mot selfmade.com, og
// de fleste linjene er varer som allerede finnes i lageret. Returnerer null bare når
// INGEN rad i lageret har dette produktnummeret — da går raden til vanlig nettoppslag.
function finnProduktFraLager(produktnummer: string, eksisterendeVarer: InventoryItem[]): ProduktTreff | null {
  const treff = eksisterendeVarer
    .filter(v => v.data.produktnummer === produktnummer)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]
  if (!treff) return null
  return byggProduktFraLagerVare(treff.data, produktnummer)
}

function byggInventoryDataFraKvittering(
  linje: KvitteringLinjeVisning, produkt: ProduktTreff, resultat: KvitteringSvar,
): InventoryItemData {
  const mengdeAntall = formaterMengdeAntall(linje.antall, produkt.enhetsfelt)
  const base: InventoryItemData = {
    kategori: produkt.kategori,
    navn:     produkt.navn || linje.navn,
    bilde:    produkt.bilde || '',
    notater: '', tenktTil: '', plassering: '',
    kjopsdato: resultat.dato,
    kilde:     'Selfmade Kristiansand',
    produktUrl:    produkt.url,
    produktnummer: linje.produktnummer,
    betaltPris:    `${linje.linjesum.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`,
    bilagsnummer:  resultat.bilagsnummer,
    ...(produkt.enhetsfelt === 'mengde' ? { mengde: mengdeAntall } : { antall: mengdeAntall }),
  }
  if (produkt.kategori === 'Stoff') {
    return {
      ...base, type: 'Hovedstoff',
      materiale: produkt.materiale || '', bredde: produkt.bredde || '', vekt: produkt.vekt || '',
      vask: produkt.vask || '', krymp: produkt.krymp || '', sertifisering: produkt.sertifisering || '',
    }
  }
  if (produkt.kategori === 'Tilbehør') {
    return {
      ...base,
      underkategori: produkt.underkategori || '',
      ...(produkt.variantHale ? { lengde: `${produkt.variantHale} cm` } : {}),
    }
  }
  return { ...base, utstyrstype: produkt.utstyrstype || '', detaljer: produkt.materiale || '' }
}

// Delt av ikkeFunnet- og flereTreff-radene — begge trenger samme «legg inn uten oppslag»-vei.
function LeggInnFraKvitteringKnapp({ kategori, onKategoriChange, onLeggInn }: {
  kategori: Kategori | undefined
  onKategoriChange: (k: Kategori) => void
  onLeggInn: () => void
}) {
  return (
    <div className="flex gap-1.5 items-center">
      <select
        className="text-xs border border-stone-200 rounded-lg px-1.5 py-1"
        value={kategori ?? ''}
        onChange={e => onKategoriChange(e.target.value as Kategori)}
      >
        <option value="" disabled>Kategori…</option>
        {KATEGORIER.map(k => <option key={k} value={k}>{k}</option>)}
      </select>
      <button
        onClick={onLeggInn}
        disabled={!kategori}
        className="text-xs px-2.5 py-1 border border-stone-300 text-stone-600 rounded-lg hover:bg-stone-50 disabled:opacity-40 whitespace-nowrap transition-colors">
        Legg inn fra kvitteringen
      </button>
    </div>
  )
}

function KvitteringImportModal({ onClose, eksisterendeVarer, onImporter, onAngreImport }: {
  onClose: () => void
  eksisterendeVarer: InventoryItem[]
  onImporter: (dataListe: InventoryItemData[]) => Promise<string[]>
  onAngreImport: (ider: string[]) => Promise<void>
}) {
  const [file, setFile]       = useState<File | null>(null)
  const [lesing, setLesing]   = useState(false)
  const [error, setError]     = useState('')
  const [resultat, setResultat] = useState<KvitteringSvar | null>(null)
  const fileInputRef          = useRef<HTMLInputElement>(null)

  const [radTilstander, setRadTilstander] = useState<Record<number, RadTilstand>>({})
  const [fremdrift, setFremdrift]         = useState<{ gjort: number; totalt: number } | null>(null)
  const [valgteRader, setValgteRader]     = useState<Set<number>>(new Set())
  const [manuellUrl, setManuellUrl]       = useState<Record<number, string>>({})
  const [manuellLaster, setManuellLaster] = useState<Record<number, boolean>>({})
  const [manuellKategori, setManuellKategori] = useState<Record<number, Kategori>>({})
  const [bilagBekreftet, setBilagBekreftet] = useState(false)
  const [importerer, setImporterer]       = useState(false)
  const [importMelding, setImportMelding] = useState('')
  const [arkiverer, setArkiverer]         = useState(false)
  const [arkivMelding, setArkivMelding]   = useState('')
  const [arkivLenke, setArkivLenke]       = useState('')
  const [arkivStatus, setArkivStatus]     = useState<'ok' | 'feil' | null>(null)
  // Tar vare på hva den siste importen faktisk skrev, slik at «Angre importen» kan slette
  // nøyaktig de radene og sette avkryssingene tilbake. Kvitteringsbildet i Drive røres
  // ALDRI av angring — å slette det er en ekstra feilvei, og en ny import gir fila samme
  // navn uansett (byggKvitteringsfilnavn er deterministisk på dato+bilagsnummer).
  const [sisteImport, setSisteImport]     = useState<{ ider: string[]; valgteRader: Set<number> } | null>(null)
  const [angrerImport, setAngrerImport]   = useState(false)
  // Angre en TIDLIGERE import: gruppa som er åpnet for gjennomgang, hvilke varer i den
  // som fortsatt er avhuket for sletting, og om slettingen pågår.
  const [angreGruppe, setAngreGruppe]     = useState<ImportertKvitteringGruppe | null>(null)
  const [angreValgte, setAngreValgte]     = useState<Set<string>>(new Set())
  const [angrerGruppe, setAngrerGruppe]   = useState(false)

  const bilagsnummerDuplikat = resultat
    ? eksisterendeVarer.some(v => v.data.bilagsnummer && v.data.bilagsnummer === resultat.bilagsnummer)
    : false

  function erProduktnummerDuplikat(produktnummer: string) {
    return eksisterendeVarer.some(v => v.data.produktnummer === produktnummer)
  }

  async function startOppslag(svar: KvitteringSvar) {
    const unike = unikeProduktnumre(svar.linjer)
    setFremdrift({ gjort: 0, totalt: unike.length })

    for (let i = 0; i < unike.length; i++) {
      const produktnummer = unike[i]
      const indekser = svar.linjer.reduce<number[]>((acc, l, idx) => (l.produktnummer === produktnummer ? [...acc, idx] : acc), [])
      const navn = svar.linjer[indekser[0]]?.navn ?? ''

      setRadTilstander(prev => { const neste = { ...prev }; indekser.forEach(idx => { neste[idx] = { fase: 'slaarOpp' } }); return neste })
      const fraLager = finnProduktFraLager(produktnummer, eksisterendeVarer)
      const tilstand: RadTilstand = fraLager
        ? { fase: 'funnet', produkt: fraLager, kilde: 'lager' }
        : await slaOppVare(produktnummer, navn)
      setRadTilstander(prev => { const neste = { ...prev }; indekser.forEach(idx => { neste[idx] = tilstand }); return neste })

      if (tilstand.fase === 'funnet' && !erProduktnummerDuplikat(produktnummer)) {
        setValgteRader(prev => { const neste = new Set(prev); indekser.forEach(idx => neste.add(idx)); return neste })
      }
      setFremdrift({ gjort: i + 1, totalt: unike.length })
    }
  }

  async function handleLes() {
    if (!file) return
    setLesing(true); setError(''); setResultat(null)
    setRadTilstander({}); setFremdrift(null); setValgteRader(new Set()); setBilagBekreftet(false); setImportMelding('')
    try {
      const filTilSending = await forberedKvitteringsbilde(file)
      const form = new FormData()
      form.append('file', filTilSending)
      const res = await fetch('/api/les-kvittering', { method: 'POST', body: form })
      const svar = await parseJsonEllerFeil(res, 'Lesing feilet') as KvitteringSvar
      setResultat(svar)
      setLesing(false)
      await startOppslag(svar)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lesing feilet')
      setLesing(false)
    }
  }

  async function velgKandidatForRad(i: number, produktnummer: string, navn: string, url: string) {
    setRadTilstander(prev => ({ ...prev, [i]: { fase: 'slaarOpp' } }))
    const tilstand = await slaOppVare(produktnummer, navn, url)
    setRadTilstander(prev => ({ ...prev, [i]: tilstand }))
    if (tilstand.fase === 'funnet' && !erProduktnummerDuplikat(produktnummer)) {
      setValgteRader(prev => new Set(prev).add(i))
    }
  }

  async function hentManuelt(i: number, url: string) {
    if (!url.trim()) return
    setManuellLaster(prev => ({ ...prev, [i]: true }))
    try {
      const fabric = await apiImportFabric(url.trim())
      const produkt: ProduktTreff = {
        url: url.trim(), navn: fabric.navn, kategori: 'Stoff',
        materiale: fabric.materiale, bredde: fabric.bredde, vekt: fabric.vekt, vask: fabric.vask,
        krymp: fabric.krymp, sertifisering: fabric.sertifisering, bilde: fabric.bilde,
        enhetsfelt: 'mengde', sidenummer: resultat?.linjer[i]?.produktnummer ?? '', variantHale: null,
      }
      setRadTilstander(prev => ({ ...prev, [i]: { fase: 'funnet', produkt, kilde: 'selfmade' } }))
      setValgteRader(prev => new Set(prev).add(i))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Henting feilet')
    } finally {
      setManuellLaster(prev => ({ ...prev, [i]: false }))
    }
  }

  // Ingen URL å slå opp finnes for et stoff som er tatt av butikken — legg varen inn med
  // det kvitteringen selv oppgir, uten nettkall. Kategorien vet kvitteringen ingenting
  // om (gjettes ALDRI fra navnet), derfor krever den et eksplisitt valg per rad. Kalles
  // på nytt når kategorivelgeren endres ETTER at raden alt er lagt inn — da må
  // forrigeTilstand hentes fra den eksisterende kvittering-tilstanden, ikke settes til
  // seg selv, ellers mister «Angre» det opprinnelige ikkeFunnet/flereTreff-resultatet.
  function leggInnFraKvittering(i: number, kategori: Kategori) {
    const linje = resultat?.linjer[i]
    if (!linje) return
    const gjeldende = radTilstander[i]
    const forrigeTilstand: ForrigeTilstand =
      gjeldende?.fase === 'funnet' && gjeldende.kilde === 'kvittering' ? gjeldende.forrigeTilstand
      : gjeldende?.fase === 'flereTreff' ? gjeldende
      : { fase: 'ikkeFunnet' }
    const produkt: ProduktTreff = {
      url: '', navn: linje.navn, kategori,
      enhetsfelt: enhetsfeltFraKategori(kategori),
      sidenummer: linje.produktnummer, variantHale: null,
    }
    setRadTilstander(prev => ({ ...prev, [i]: { fase: 'funnet', produkt, kilde: 'kvittering', forrigeTilstand } }))
    setValgteRader(prev => new Set(prev).add(i))
  }

  function angreLeggInnFraKvittering(i: number) {
    const tilstand = radTilstander[i]
    if (tilstand?.fase !== 'funnet' || tilstand.kilde !== 'kvittering') return
    setRadTilstander(prev => ({ ...prev, [i]: tilstand.forrigeTilstand }))
    setValgteRader(prev => { const neste = new Set(prev); neste.delete(i); return neste })
  }

  function toggleRad(i: number) {
    setValgteRader(prev => { const neste = new Set(prev); if (neste.has(i)) neste.delete(i); else neste.add(i); return neste })
  }

  // Arkiverer det ORIGINALE kvitteringsbildet (aldri den nedskalerte JPEG-en /api/les-kvittering
  // laget for Claude — den finnes bare server-side der) i Drive-mappa «Kvitteringer». Kjøres
  // kun her, ved bekreftet import — aldri ved hver lesing. Egen try/catch, atskilt fra
  // import-forsøket over: en Drive-feil skal ALDRI kunne se ut som en feilet lagerimport, og
  // skal aldri rulle noe tilbake — varene er allerede skrevet til lageret når denne kjører.
  async function arkiverKvitteringsbilde(originalFil: File, dato: string, bilagsnummer: string) {
    setArkiverer(true)
    try {
      const statusRes = await fetch('/api/drive/status')
      const status = await parseJsonEllerFeil(statusRes, 'Fant ikke Drive-status') as { connected: boolean }
      if (!status.connected) {
        setArkivStatus('feil')
        setArkivMelding('Kvitteringen ble ikke arkivert — Google Drive er ikke tilkoblet.')
        return
      }

      const ensureRes = await fetch('/api/drive/ensure-folder', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderName: 'Kvitteringer' }),
      })
      const ensureJson = await parseJsonEllerFeil(ensureRes, 'Fant ikke Drive-mappen') as { folderId?: string; error?: string }
      if (!ensureJson.folderId) throw new Error(ensureJson.error ?? 'Fant ikke Drive-mappen')

      const filnavn = byggKvitteringsfilnavn(dato, bilagsnummer, originalFil.name)
      const omdopt  = new File([originalFil], filnavn, { type: originalFil.type })
      const form = new FormData()
      form.append('file', omdopt)
      form.append('folderId', ensureJson.folderId)
      const uploadRes = await fetch('/api/drive/upload', { method: 'POST', body: form })
      const uploadJson = await parseJsonEllerFeil(uploadRes, 'Opplasting feilet') as { webViewLink?: string; error?: string }

      setArkivStatus('ok')
      setArkivMelding('Kvitteringen er arkivert i Drive.')
      if (uploadJson.webViewLink) setArkivLenke(uploadJson.webViewLink)
    } catch (err) {
      setArkivStatus('feil')
      setArkivMelding(`Kvitteringen ble ikke arkivert: ${err instanceof Error ? err.message : 'ukjent feil'}`)
    } finally {
      setArkiverer(false)
    }
  }

  async function handleImporter() {
    if (!resultat) return
    const valgteVedImport = new Set(valgteRader)
    setImporterer(true); setError('')
    try {
      const valgte: { linje: KvitteringLinjeVisning; tilstand: RadTilstand & { fase: 'funnet' } }[] = []
      resultat.linjer.forEach((linje, i) => {
        const tilstand = radTilstander[i]
        if (valgteRader.has(i) && tilstand?.fase === 'funnet') valgte.push({ linje, tilstand })
      })

      let bildeFeil = 0
      const dataListe = await Promise.all(valgte.map(async ({ linje, tilstand }) => {
        let produkt = tilstand.produkt
        if (produkt.bilde) {
          const lagret = await lagreProduktbildePermanent(produkt.bilde)
          produkt = { ...produkt, bilde: lagret.url }
          if (!lagret.lagretPermanent) bildeFeil++
        }
        return byggInventoryDataFraKvittering(linje, produkt, resultat)
      }))

      const importerteIder = await onImporter(dataListe)
      setSisteImport({ ider: importerteIder, valgteRader: valgteVedImport })
      setImportMelding(
        `${dataListe.length} ${dataListe.length === 1 ? 'vare' : 'varer'} lagt til i lageret.` +
        (bildeFeil > 0 ? ` ${bildeFeil} ${bildeFeil === 1 ? 'bilde' : 'bilder'} kunne ikke lagres permanent.` : ''),
      )
      setValgteRader(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import feilet')
      setImporterer(false)
      return
    }
    setImporterer(false)
    if (file) await arkiverKvitteringsbilde(file, resultat.dato, resultat.bilagsnummer)
  }

  async function angreSisteImport() {
    if (!sisteImport) return
    setAngrerImport(true)
    await onAngreImport(sisteImport.ider)
    setValgteRader(sisteImport.valgteRader)
    setImportMelding('')
    setSisteImport(null)
    setAngrerImport(false)
  }

  // Angre en TIDLIGERE import (ikke den ferske) — bygget av eksisterendeVarer som
  // allerede ligger i minnet, ingen nye spørringer. Aldri blind sletting på bilagsnummer:
  // brukeren ser navnene og avhuker selv, siden inventory ikke har updated_at og koden
  // derfor ikke kan vite om en rad er redigert etter importen.
  const tidligereGrupper = grupperImporterteKvitteringer(
    eksisterendeVarer.map(v => ({
      id: v.id, createdAt: v.created_at,
      bilagsnummer: v.data.bilagsnummer, navn: v.data.navn, kjopsdato: v.data.kjopsdato,
    })),
  )

  function apneAngreGruppe(gruppe: ImportertKvitteringGruppe) {
    setAngreGruppe(gruppe)
    setAngreValgte(new Set(gruppe.varer.map(v => v.id)))
  }

  function toggleAngreVare(id: string) {
    setAngreValgte(prev => {
      const neste = new Set(prev)
      if (neste.has(id)) neste.delete(id); else neste.add(id)
      return neste
    })
  }

  async function bekreftAngreGruppe() {
    if (angreValgte.size === 0) return
    setAngrerGruppe(true)
    await onAngreImport([...angreValgte])
    setAngrerGruppe(false)
    setAngreGruppe(null)
  }

  function nyLesing() {
    setResultat(null); setFile(null); setError('')
    setRadTilstander({}); setFremdrift(null); setValgteRader(new Set()); setBilagBekreftet(false); setImportMelding('')
    setArkiverer(false); setArkivMelding(''); setArkivLenke(''); setArkivStatus(null); setSisteImport(null)
  }

  const nok = (n: number) => n.toLocaleString('nb-NO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const kanImportere = valgteRader.size > 0 && !importerer && (!bilagsnummerDuplikat || bilagBekreftet) && !importMelding

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="p-5 sm:p-6">
          <h3 className="font-serif text-2xl text-stone-800 mb-1">Importer kvittering</h3>
          <p className="text-xs text-stone-400 mb-5">
            Leser en Selfmade-kvittering og viser det som ble lest. Ingenting lagres ennå.
          </p>

          {!resultat && !angreGruppe && (
            <div className="space-y-4">
              <div onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-stone-200 rounded-xl p-8 text-center cursor-pointer hover:border-stone-300 hover:bg-stone-50 transition-colors">
                {file ? (
                  <p className="text-sm text-stone-700 font-medium truncate">{file.name}</p>
                ) : (
                  <>
                    <svg className="w-10 h-10 text-stone-300 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <p className="text-sm text-stone-400">Trykk for å velge bilde av kvitteringen</p>
                    <p className="text-xs text-stone-300 mt-1">JPG, PNG, HEIC</p>
                  </>
                )}
              </div>
              <p className="text-xs text-stone-400">
                Kvitteringen bør fylle mest mulig av bildet — dekker den under halve rammen,
                blir teksten liten og vanskelig å lese.
              </p>
              <input ref={fileInputRef} type="file" accept="image/*,.heic,.heif"
                className="hidden" onChange={e => { setFile(e.target.files?.[0] ?? null); setError('') }} />
              {error && <p className="text-xs text-red-500">{error}</p>}
              <div className="flex gap-3">
                <button onClick={handleLes} disabled={!file || lesing}
                  className="flex-1 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                  {lesing && <Spinner />}
                  {lesing ? 'Leser…' : 'Les kvittering'}
                </button>
                <button onClick={onClose}
                  className="px-5 py-2.5 text-sm text-stone-400 hover:text-stone-600 transition-colors">
                  Avbryt
                </button>
              </div>

              {tidligereGrupper.length > 0 && (
                <details className="border border-stone-200 rounded-xl px-3 py-2">
                  <summary className="text-sm text-stone-600 cursor-pointer">
                    Tidligere importerte kvitteringer ({tidligereGrupper.length})
                  </summary>
                  <ul className="mt-2 space-y-1.5">
                    {tidligereGrupper.map(g => (
                      <li key={`${g.bilagsnummer} ${g.createdAt}`}
                        className="flex items-center justify-between gap-2 text-xs text-stone-500">
                        <span>
                          {g.kjopsdato || '—'} · bilag {g.bilagsnummer} · {g.varer.length} {g.varer.length === 1 ? 'vare' : 'varer'}
                        </span>
                        <button onClick={() => apneAngreGruppe(g)}
                          className="text-stone-400 hover:text-stone-600 underline underline-offset-2 whitespace-nowrap">
                          Angre
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {angreGruppe && (
            <div className="space-y-4">
              <p className="text-sm text-stone-600">
                {angreGruppe.varer.length} {angreGruppe.varer.length === 1 ? 'vare' : 'varer'} fra
                kvittering {angreGruppe.bilagsnummer}{angreGruppe.kjopsdato ? ` (${angreGruppe.kjopsdato})` : ''}.
                Alle er avhuket — fjern haken på dem du vil beholde.
              </p>
              <ul className="space-y-1.5 max-h-64 overflow-y-auto">
                {angreGruppe.varer.map(v => (
                  <li key={v.id} className="flex items-center gap-2 text-sm text-stone-700">
                    <input type="checkbox" checked={angreValgte.has(v.id)} onChange={() => toggleAngreVare(v.id)} />
                    {v.navn || '(uten navn)'}
                  </li>
                ))}
              </ul>
              <div className="flex gap-3">
                <button onClick={bekreftAngreGruppe} disabled={angreValgte.size === 0 || angrerGruppe}
                  className="flex-1 py-2.5 bg-red-700 text-white text-sm rounded-xl hover:bg-red-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                  {angrerGruppe && <Spinner />}
                  {angrerGruppe ? 'Sletter…' : `Slett valgte (${angreValgte.size})`}
                </button>
                <button onClick={() => setAngreGruppe(null)} disabled={angrerGruppe}
                  className="px-5 py-2.5 text-sm text-stone-400 hover:text-stone-600 transition-colors disabled:opacity-40">
                  Avbryt
                </button>
              </div>
            </div>
          )}

          {resultat && !angreGruppe && (
            <div className="space-y-5">
              <div className={`rounded-xl border p-4 text-sm ${
                resultat.summeringssjekk.ok ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'
              }`}>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-stone-600">
                  <div><span className="text-stone-400">Bilagsnummer</span> {resultat.bilagsnummer}</div>
                  <div><span className="text-stone-400">Dato</span> {resultat.dato}</div>
                  <div className="col-span-2"><span className="text-stone-400">Butikk</span> {resultat.butikk || '—'}</div>
                  <div><span className="text-stone-400">Sum</span> {nok(resultat.sum)} kr</div>
                </div>
                <p className={`mt-2 font-medium ${resultat.summeringssjekk.ok ? 'text-green-700' : 'text-red-700'}`}>
                  {resultat.summeringssjekk.ok
                    ? 'Summeringssjekk gikk opp.'
                    : `Summeringssjekk stemmer IKKE — differanse ${nok(resultat.summeringssjekk.differanse)} kr. Avlesningen er trolig feil.`}
                </p>
              </div>

              {bilagsnummerDuplikat && !importMelding && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
                  <p className="font-medium mb-2">
                    Denne kvitteringen (bilagsnummer {resultat.bilagsnummer}) er importert før.
                  </p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={bilagBekreftet} onChange={e => setBilagBekreftet(e.target.checked)} />
                    Jeg vil importere den likevel
                  </label>
                </div>
              )}

              {fremdrift && fremdrift.gjort < fremdrift.totalt && (
                <div className="text-xs text-stone-400">
                  Slår opp {fremdrift.gjort} av {fremdrift.totalt}…
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-stone-400 border-b border-stone-100">
                      <th className="py-1.5 pr-2 font-normal"></th>
                      <th className="py-1.5 pr-3 font-normal">Produktnr.</th>
                      <th className="py-1.5 pr-3 font-normal">Kvittering</th>
                      <th className="py-1.5 pr-3 font-normal text-right">Antall</th>
                      <th className="py-1.5 pr-3 font-normal text-right">Linjesum</th>
                      <th className="py-1.5 font-normal">Funnet på selfmade.com</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resultat.linjer.map((l, i) => {
                      const usikker  = !l.produktnummer.trim() || !l.navn.trim()
                      const tilstand = radTilstander[i]
                      const duplikat = tilstand?.fase === 'funnet' && erProduktnummerDuplikat(l.produktnummer)
                      return (
                        <tr key={i} className={`border-b border-stone-50 align-top ${usikker ? 'bg-amber-50' : ''}`}>
                          <td className="py-2 pr-2">
                            <input type="checkbox" checked={valgteRader.has(i)} onChange={() => toggleRad(i)}
                              disabled={!tilstand || tilstand.fase !== 'funnet' || !!importMelding} />
                          </td>
                          <td className="py-2 pr-3 text-stone-700 whitespace-nowrap">{l.produktnummer || '?'}</td>
                          <td className="py-2 pr-3 text-stone-700">{l.navn || '?'}</td>
                          <td className="py-2 pr-3 text-right text-stone-600 whitespace-nowrap">{l.antall}</td>
                          <td className="py-2 pr-3 text-right text-stone-700 whitespace-nowrap">{nok(l.linjesum)}</td>
                          <td className="py-2 text-stone-600">
                            {!tilstand || tilstand.fase === 'venter' || tilstand.fase === 'slaarOpp' ? (
                              <span className="inline-flex items-center gap-1.5 text-stone-400"><Spinner /> Slår opp…</span>
                            ) : tilstand.fase === 'funnet' ? (
                              <div>
                                <p className="font-medium text-stone-800">{tilstand.produkt.navn}</p>
                                <p className="text-xs text-stone-400">
                                  {tilstand.produkt.kategori}
                                  {tilstand.produkt.underkategori ? ` · ${tilstand.produkt.underkategori}` : ''}
                                  {tilstand.produkt.utstyrstype ? ` · ${tilstand.produkt.utstyrstype}` : ''}
                                </p>
                                {tilstand.kilde === 'lager' && (
                                  <p className="text-xs text-sky-600 mt-0.5">Fra lageret — ikke slått opp på nett</p>
                                )}
                                {tilstand.kilde === 'kvittering' && (
                                  <>
                                    <p className="text-xs text-sky-600 mt-0.5">Lagt inn fra kvitteringen — ikke slått opp mot Selfmade</p>
                                    <div className="flex items-center gap-2 mt-1">
                                      <select
                                        className="text-xs border border-stone-200 rounded-lg px-1.5 py-1"
                                        value={tilstand.produkt.kategori}
                                        onChange={e => leggInnFraKvittering(i, e.target.value as Kategori)}
                                      >
                                        {KATEGORIER.map(k => <option key={k} value={k}>{k}</option>)}
                                      </select>
                                      <button
                                        onClick={() => angreLeggInnFraKvittering(i)}
                                        className="text-xs text-stone-400 hover:text-stone-600 underline underline-offset-2">
                                        Angre
                                      </button>
                                    </div>
                                  </>
                                )}
                                {duplikat && (
                                  <p className="text-xs text-amber-600 mt-0.5">
                                    Finnes fra før i lageret (nummer {l.produktnummer}) — huk av for å legge til likevel.
                                  </p>
                                )}
                              </div>
                            ) : tilstand.fase === 'flereTreff' ? (
                              <div className="space-y-1.5">
                                <select
                                  className="text-xs border border-stone-200 rounded-lg px-2 py-1 w-full max-w-xs"
                                  defaultValue=""
                                  onChange={e => { if (e.target.value) velgKandidatForRad(i, l.produktnummer, l.navn, e.target.value) }}
                                >
                                  <option value="" disabled>Flere treff — velg riktig vare…</option>
                                  {tilstand.kandidater.map(k => <option key={k.url} value={k.url}>{k.navn}</option>)}
                                </select>
                                <LeggInnFraKvitteringKnapp
                                  kategori={manuellKategori[i]}
                                  onKategoriChange={k => setManuellKategori(prev => ({ ...prev, [i]: k }))}
                                  onLeggInn={() => { const k = manuellKategori[i]; if (k) leggInnFraKvittering(i, k) }}
                                />
                              </div>
                            ) : tilstand.fase === 'ikkeFunnet' ? (
                              <div className="space-y-1.5">
                                <div className="flex gap-1.5">
                                  <input
                                    type="text" placeholder="Lim inn produkt-URL…"
                                    className="text-xs border border-stone-200 rounded-lg px-2 py-1 flex-1 min-w-0"
                                    value={manuellUrl[i] ?? ''}
                                    onChange={e => setManuellUrl(prev => ({ ...prev, [i]: e.target.value }))}
                                  />
                                  <button
                                    onClick={() => hentManuelt(i, manuellUrl[i] ?? '')}
                                    disabled={!manuellUrl[i]?.trim() || manuellLaster[i]}
                                    className="text-xs px-2.5 py-1 bg-stone-700 text-white rounded-lg disabled:opacity-40 whitespace-nowrap">
                                    {manuellLaster[i] ? 'Henter…' : 'Hent'}
                                  </button>
                                </div>
                                <LeggInnFraKvitteringKnapp
                                  kategori={manuellKategori[i]}
                                  onKategoriChange={k => setManuellKategori(prev => ({ ...prev, [i]: k }))}
                                  onLeggInn={() => { const k = manuellKategori[i]; if (k) leggInnFraKvittering(i, k) }}
                                />
                              </div>
                            ) : (
                              <span className="text-xs text-red-600">{tilstand.melding}</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {resultat.rabatter.length > 0 && (
                <div className="text-sm">
                  <p className="text-stone-400 mb-1">Rabatter</p>
                  {resultat.rabatter.map((r, i) => (
                    <div key={i} className="flex justify-between text-stone-600">
                      <span>{r.tekst || '?'}</span>
                      <span>{nok(r.belop)} kr</span>
                    </div>
                  ))}
                </div>
              )}

              {error && <p className="text-xs text-red-500">{error}</p>}
              {importMelding && (
                <p className="text-sm text-green-700 font-medium">
                  {importMelding}
                  {sisteImport && (
                    <>
                      {' '}
                      <button onClick={angreSisteImport} disabled={angrerImport}
                        className="underline underline-offset-2 disabled:opacity-40 font-normal">
                        {angrerImport ? 'Angrer…' : `Angre importen (${sisteImport.ider.length} ${sisteImport.ider.length === 1 ? 'vare' : 'varer'})`}
                      </button>
                    </>
                  )}
                </p>
              )}
              {arkiverer && (
                <p className="text-xs text-stone-400 inline-flex items-center gap-1.5"><Spinner /> Arkiverer kvitteringsbilde…</p>
              )}
              {arkivMelding && !arkiverer && (
                <p className={`text-xs ${arkivStatus === 'ok' ? 'text-stone-500' : 'text-amber-600'}`}>
                  {arkivMelding}
                  {arkivLenke && <> — <a href={arkivLenke} target="_blank" rel="noreferrer" className="underline">Åpne i Drive</a></>}
                </p>
              )}

              <div className="flex gap-3">
                {!importMelding && (
                  <button onClick={handleImporter} disabled={!kanImportere}
                    className="flex-1 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                    {importerer && <Spinner />}
                    {importerer ? 'Importerer…' : `Importer de valgte (${valgteRader.size})`}
                  </button>
                )}
                <button onClick={nyLesing}
                  className={`${importMelding ? 'flex-1' : ''} py-2.5 border border-stone-200 text-stone-600 text-sm rounded-xl hover:bg-stone-50 transition-colors`}>
                  Les et annet bilde
                </button>
                <button onClick={onClose}
                  className="px-5 py-2.5 text-sm text-stone-400 hover:text-stone-600 transition-colors">
                  Lukk
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── DeleteDialog ──────────────────────────────────────────────────────────────

function DeleteDialog({ label, onConfirm, onCancel }: {
  label: string; onConfirm: () => void; onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative bg-white rounded-2xl p-7 max-w-sm w-full shadow-2xl">
        <h3 className="font-serif text-2xl font-light text-stone-800 mb-2">Slett {label}?</h3>
        <p className="text-sm text-stone-500 mb-6">Det ligger i søppelkurven i 30 dager og kan hentes tilbake der.</p>
        <div className="flex gap-3 justify-end">
          <button onClick={onCancel}
            className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg transition-colors">
            Avbryt
          </button>
          <button onClick={onConfirm}
            className="px-5 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors font-medium">
            Slett
          </button>
        </div>
      </div>
    </div>
  )
}

// ── InventoryDetail ───────────────────────────────────────────────────────────

function InventoryDetail({ item, onBack, onSaved, onDelete }: {
  item: InventoryItem
  onBack: () => void
  onSaved: () => void
  onDelete?: () => void
}) {
  const [form, setForm]             = useState<InventoryItemData>(() => deepClone(item.data))
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [showImgModal, setShowImgModal] = useState(false)
  const [showGalleryModal, setShowGalleryModal] = useState(false)
  const [toast, setToast]           = useState('')
  const [importUrl, setImportUrl]   = useState(item.data.kilde ?? '')
  const [importing, setImporting]   = useState(false)
  const [importNote, setImportNote] = useState('')
  const [showProjectPicker, setShowProjectPicker] = useState(false)
  const [showRecipePicker, setShowRecipePicker] = useState(false)
  const router = useRouter()

  const itemIdRef    = useRef<string>(item.id)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef   = useRef<InventoryItemData>(form)
  // The form as it is in the database: as it was read, then as last saved. A save is
  // scheduled only when the form differs from it, so opening a view never saves, however
  // many times the effect runs (twice in development, again on a remount).
  const savedJson    = useRef(JSON.stringify(form))

  function upd(patch: Partial<InventoryItemData>) {
    setForm(f => {
      const next = { ...f, ...patch }
      pendingRef.current = next
      return next
    })
  }

  function showToast(msg: string) { setToast(msg); setTimeout(() => setToast(''), 3500) }

  const [prosjekter, setProsjekter] = useState<PickerProject[]>([])
  const [oppskrifter, setOppskrifter] = useState<PickerRecipe[]>([])

  async function apneProsjektvelger() {
    const { data } = await supabase.from('projects').select('id, data').is('slettet_tid', null).order('created_at', { ascending: false })
    setProsjekter((data as PickerProject[]) ?? [])
    setShowProjectPicker(true)
  }

  async function apneOppskriftvelger() {
    const { data } = await supabase.from('recipes').select('id, data').is('slettet_tid', null).order('created_at', { ascending: false })
    setOppskrifter((data as PickerRecipe[]) ?? [])
    setShowRecipePicker(true)
  }

  function gaTilProsjekt(id: string) {
    sessionStorage.setItem('openProjectId', id)
    router.push('/dashboard/projects')
  }

  function gaTilOppskrift(id: string) {
    sessionStorage.setItem('openRecipeId', id)
    router.push('/dashboard/recipes')
  }

  async function handleImportUrl() {
    const trimmed = importUrl.trim()
    if (!trimmed) return
    setImporting(true); setImportNote('')
    try {
      const result = await apiImportFabric(trimmed)
      const d = form
      let bilde = result.bilde || d.bilde
      let bildeMerknad = ''
      if (result.bilde) {
        const lagret = await lagreProduktbildePermanent(result.bilde)
        bilde = lagret.url
        if (!lagret.lagretPermanent) bildeMerknad = ' Bildet kunne ikke lagres permanent.'
      }
      if (d.kategori === 'Stoff') {
        upd({
          navn:      result.navn      || d.navn,
          materiale: result.materiale || d.materiale,
          bredde:    result.bredde    || d.bredde,
          vekt:      result.vekt      || d.vekt,
          vask:      result.vask      || d.vask,
          bilde,
          kilde:     trimmed,
        })
      } else if (d.kategori === 'Tilbehør') {
        upd({
          navn:  result.navn  || d.navn,
          farge: result.materiale || d.farge,
          bilde,
          kilde: trimmed,
        })
      } else {
        upd({
          navn:    result.navn  || d.navn,
          detaljer: result.materiale || d.detaljer,
          bilde,
          kilde:   trimmed,
        })
      }
      setImportNote('Importert!' + bildeMerknad)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Import feilet.')
    } finally {
      setImporting(false)
    }
  }

  async function doSave(data: InventoryItemData) {
    setSaveStatus('saving')
    try {
      const { error } = await supabase.from('inventory').update({ data }).eq('id', itemIdRef.current)
      if (error) throw error
      savedJson.current = JSON.stringify(data)
      setSaveStatus('saved')
      onSaved()
      setTimeout(() => setSaveStatus(s => s === 'saved' ? 'idle' : s), 2000)
    } catch {
      setSaveStatus('error')
      showToast('Kunne ikke lagre. Prøv igjen.')
    }
  }

  useEffect(() => {
    if (JSON.stringify(form) === savedJson.current) {
      // Changed and changed back before the save: nothing to save, and no «Lagrer…» left.
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        queueMicrotask(() => setSaveStatus(s => (s === 'saving' ? 'idle' : s)))
      }
      return
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setSaveStatus('saving')
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      doSave(pendingRef.current)
    }, 600)
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form])

  async function handleBack() {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      await doSave(pendingRef.current)
    }
    onBack()
  }

  const d         = form
  let produktLenke = d.produktUrl
  if (!produktLenke && d.kilde) {
    try { new URL(d.kilde); produktLenke = d.kilde } catch { /* kilde er ikke en URL */ }
  }
  const isStoff    = d.kategori === 'Stoff'
  const isTilbehor = d.kategori === 'Tilbehør'
  const isUtstyr   = d.kategori === 'Utstyr'
  const isThreadItem = isTilbehor && d.underkategori ? THREAD_UNDERKATEGORIER.has(d.underkategori) : false
  const isBroderiTrad = isTilbehor && d.underkategori ? BRODERITRAD_UNDERKATEGORIER.has(d.underkategori) : false

  const skalForeslåArkivering = !d.arkivert && (
    (isStoff && (d.forbrukStoff === 'alt' || (!d.mengde?.trim() && d.mengde !== undefined))) ||
    (isTilbehor && isThreadItem && d.forbruksniva === 'oppbrukt')
  )

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#FAF7F4' }}>

      {/* Sticky sub-header */}
      <header className="border-b border-stone-200 bg-white/80 backdrop-blur-sm sticky z-10" style={{ top: '88px' }}>
        <div className="max-w-2xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
          <button onClick={handleBack} aria-label="Tilbake"
            className="p-2 -ml-1 rounded-xl hover:bg-stone-100 transition-colors text-stone-500 flex-shrink-0">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="font-serif text-xl sm:text-2xl text-stone-800 flex-1 truncate">
            {d.navn || <span className="text-stone-300 font-light italic">Uten navn</span>}
          </h1>
          <div className="flex items-center gap-3 flex-shrink-0 text-xs">
            {saveStatus === 'saving' && <span className="text-stone-400 flex items-center gap-1.5"><Spinner /> Lagrer…</span>}
            {saveStatus === 'saved'  && <span className="text-emerald-500 font-medium">Lagret ✓</span>}
            {saveStatus === 'error'  && <span className="text-red-400">Feil ved lagring</span>}
          </div>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 pb-24">

        {/* 1. Bilde */}
        <SectionHeading first>Bilde</SectionHeading>
        {d.bilde ? (
          <div className="relative group rounded-2xl overflow-hidden bg-stone-100" style={{ height: '300px' }}>
            <img src={d.bilde} alt="" className="w-full h-full object-cover" />
            <button onClick={() => upd({ bilde: '' })} aria-label="Fjern bildet"
              className="absolute top-3 right-3 p-2 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50">
              <svg className="w-4 h-4 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <button onClick={() => setShowImgModal(true)} aria-label="Bytt bilde"
              className="absolute bottom-3 right-3 p-2 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-stone-50">
              <svg className="w-4 h-4 text-stone-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>
        ) : (
          <button onClick={() => setShowImgModal(true)}
            className="w-full rounded-2xl bg-stone-100 hover:bg-stone-50 transition-colors flex flex-col items-center justify-center gap-3 text-stone-300 hover:text-stone-400"
            style={{ height: '300px' }}>
            <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="text-sm font-medium text-stone-400">Legg til bilde</span>
          </button>
        )}

        {/* 1b. Galleri — flere bilder ENN hovedbildet, se InventoryItemData.bilder */}
        <SectionHeading>Galleri</SectionHeading>
        <div className="grid grid-cols-3 gap-3">
          {(d.bilder ?? []).map((url, i) => (
            <div key={i} className="relative group aspect-square rounded-xl overflow-hidden bg-stone-100">
              <img src={url} alt="" className="w-full h-full object-cover" />
              <button onClick={() => upd({ bilde: url })}
                title="Sett som hovedbilde"
                className="absolute bottom-1.5 left-1.5 p-1.5 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-stone-50">
                <svg className={`w-3.5 h-3.5 ${d.bilde === url ? 'text-amber-500' : 'text-stone-500'}`}
                  fill={d.bilde === url ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                    d="M11.048 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.951.69h4.914c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.539 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.784.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118L2.63 9.101c-.783-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                </svg>
              </button>
              <button onClick={() => upd({ bilder: (d.bilder ?? []).filter((_, j) => j !== i) })}
                title="Slett bilde"
                className="absolute top-1.5 right-1.5 p-1.5 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50">
                <svg className="w-3.5 h-3.5 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
              {d.bilde === url && (
                <span className="absolute bottom-1.5 right-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-white/90 text-stone-500">
                  Hovedbilde
                </span>
              )}
            </div>
          ))}
          <button onClick={() => setShowGalleryModal(true)} aria-label="Legg til bilde i galleriet"
            className="aspect-square rounded-xl border-2 border-dashed border-stone-200 hover:border-stone-300 hover:bg-stone-50 transition-colors flex flex-col items-center justify-center gap-1.5 text-stone-300 hover:text-stone-400">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4v16m8-8H4" />
            </svg>
            <span className="text-xs font-medium">Legg til</span>
          </button>
        </div>

        {/* 2. Grunninfo */}
        <SectionHeading>Grunninfo</SectionHeading>
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Navn</label>
            <input className={inputCls} value={d.navn}
              onChange={e => upd({ navn: e.target.value })}
              placeholder="Gi det et navn…" />
          </div>

          {isStoff && (
            <>
              <div>
                <label className={labelCls}>Materiale</label>
                <input className={inputCls} value={d.materiale ?? ''}
                  onChange={e => upd({ materiale: e.target.value })}
                  placeholder="F.eks. 100% lin" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Bredde</label>
                  <input className={inputCls} value={d.bredde ?? ''}
                    onChange={e => upd({ bredde: e.target.value })}
                    placeholder="F.eks. 140 cm" />
                </div>
                <div>
                  <label className={labelCls}>Vekt</label>
                  <input className={inputCls} value={d.vekt ?? ''}
                    onChange={e => upd({ vekt: e.target.value })}
                    placeholder="F.eks. 160 g/m²" />
                </div>
              </div>
              <div>
                <label className={labelCls}>Type</label>
                <div className="flex gap-2 flex-wrap">
                  {STOFF_TYPES.map(t => (
                    <button key={t} onClick={() => upd({ type: t })}
                      className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                        d.type === t
                          ? 'bg-stone-800 text-white border-stone-800'
                          : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
                      }`}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {isTilbehor && (
            <>
              <div>
                <label className={labelCls}>Underkategori</label>
                <input className={inputCls} value={d.underkategori ?? ''}
                  onChange={e => upd({ underkategori: e.target.value })}
                  placeholder="F.eks. Sytråd" />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {TILBEHOR_CHIPS.map(c => (
                    <button key={c} onClick={() => upd({ underkategori: c })} className={chipCls(d.underkategori === c)}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              {(!d.underkategori || d.underkategori === 'Sytråd' || d.underkategori === 'Glidelås') && (
                <div>
                  <label className={labelCls}>Farge</label>
                  <input className={inputCls} value={d.farge ?? ''}
                    onChange={e => upd({ farge: e.target.value })}
                    placeholder="F.eks. Hvit" />
                </div>
              )}
              {d.underkategori === 'Glidelås' && (
                <div>
                  <label className={labelCls}>Lengde</label>
                  <input className={inputCls} value={d.lengde ?? ''}
                    onChange={e => upd({ lengde: e.target.value })}
                    placeholder="F.eks. 20 cm" />
                </div>
              )}
              {isThreadItem && (
                <div>
                  <label className={labelCls}>Forbruksnivå</label>
                  <div className="flex flex-wrap gap-1.5">
                    {FORBRUKSNIVA_OPTIONS.map(o => (
                      <button key={o.value} onClick={() => upd({ forbruksniva: o.value })}
                        className={chipCls(d.forbruksniva === o.value)}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {isBroderiTrad && (
                <div className="space-y-3 p-3 rounded-xl bg-stone-50 border border-stone-200">
                  <p className="text-xs font-medium text-stone-500">
                    Trådpalett — brukes i broderi-arrangøren for å vise denne ekte fargen
                    i stedet for Brothers generiske PEC-farge.
                  </p>
                  <div>
                    <label className={labelCls}>Farge</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(d.hex ?? '') ? d.hex! : '#cccccc'}
                        onChange={e => upd({ hex: e.target.value })}
                        className="w-10 h-10 rounded-lg border border-stone-200 cursor-pointer bg-white p-0.5"
                        aria-label="Velg farge"
                      />
                      <input className={`${inputCls} flex-1`} value={d.hex ?? ''}
                        onChange={e => upd({ hex: e.target.value })}
                        placeholder="#rrggbb" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className={labelCls}>Merke</label>
                      <input className={inputCls} value={d.merke ?? ''}
                        onChange={e => upd({ merke: e.target.value })}
                        placeholder="F.eks. Brother" />
                    </div>
                    <div>
                      <label className={labelCls}>Trådkode</label>
                      <input className={inputCls} value={d.tradkode ?? ''}
                        onChange={e => upd({ tradkode: e.target.value })}
                        placeholder="F.eks. CYT-122" />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-stone-600 cursor-pointer">
                    <input type="checkbox" checked={d.iBroderipalett ?? true}
                      onChange={e => upd({ iBroderipalett: e.target.checked })}
                      className="rounded border-stone-300" />
                    Vis i trådpaletten i broderi-arrangøren
                  </label>
                </div>
              )}
            </>
          )}

          {isUtstyr && (
            <>
              <div>
                <label className={labelCls}>Utstyrstype</label>
                <input className={inputCls} value={d.utstyrstype ?? ''}
                  onChange={e => upd({ utstyrstype: e.target.value })}
                  placeholder="F.eks. Symaskinfot" />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {UTSTYR_CHIPS.map(c => (
                    <button key={c} onClick={() => upd({ utstyrstype: c })} className={chipCls(d.utstyrstype === c)}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={labelCls}>Detaljer</label>
                <input className={inputCls} value={d.detaljer ?? ''}
                  onChange={e => upd({ detaljer: e.target.value })}
                  placeholder="F.eks. Universalnål str. 80" />
              </div>
              <div>
                <label className={labelCls}>Brukes til</label>
                <textarea className={`${inputCls} resize-y`} style={{ minHeight: 72 }}
                  value={d.brukesTil ?? ''}
                  onChange={e => upd({ brukesTil: e.target.value })}
                  placeholder="F.eks. Strikkstoff, jersey, interlock" />
              </div>
            </>
          )}
        </div>

        {/* 3. Mengde / antall (ikke Utstyr) */}
        {!isUtstyr && (
          <>
            <SectionHeading>{isStoff ? 'Mengde' : 'Antall'}</SectionHeading>
            <input className={inputCls}
              value={isStoff ? (d.mengde ?? '') : (d.antall ?? '')}
              onChange={e => upd(isStoff ? { mengde: e.target.value } : { antall: e.target.value })}
              placeholder={isStoff ? 'F.eks. 2,5 m' : 'F.eks. 3 stk eller 5 m'} />
          </>
        )}

        {/* 3b. Forbruk (Stoff only) */}
        {isStoff && (
          <>
            <SectionHeading>Forbruk</SectionHeading>
            <div className="space-y-3">
              <input className={inputCls}
                value={d.forbrukStoff ?? ''}
                onChange={e => upd({ forbrukStoff: e.target.value })}
                placeholder="f.eks. 0.5 m" />
              <div className="flex gap-1.5">
                {(['alt', 'noe', 'litt'] as const).map(v => (
                  <button key={v} onClick={() => upd({ forbrukStoff: v })}
                    className={chipCls(d.forbrukStoff === v)}>
                    {v}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* 3c. Tiltenkt prosjekt / oppskrift (Stoff only) */}
        {isStoff && (
          <>
            <SectionHeading>Tiltenkt prosjekt / oppskrift</SectionHeading>
            <div className="space-y-2">
              {d.tiltenktProsjektId ? (
                <div className="flex items-center gap-2">
                  <button onClick={() => gaTilProsjekt(d.tiltenktProsjektId!)}
                    className="flex-1 flex items-center justify-between px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 transition-colors text-left min-w-0">
                    <span className="text-sm text-stone-700 truncate">{d.tiltenktProsjektNavn || 'Uten navn'}</span>
                    <span className="text-xs text-[#8B6340] flex-shrink-0 ml-2">Åpne prosjekt →</span>
                  </button>
                  <button onClick={() => upd({ tiltenktProsjektId: undefined, tiltenktProsjektNavn: undefined })}
                    className="p-2 text-stone-300 hover:text-red-400 flex-shrink-0" aria-label="Fjern kobling til prosjekt">✕</button>
                </div>
              ) : (
                <button onClick={apneProsjektvelger}
                  className="w-full py-2 text-sm border border-dashed border-stone-200 rounded-lg text-stone-500 hover:border-stone-400 transition-colors">
                  + Koble til et prosjekt
                </button>
              )}

              {d.tiltenktOppskriftId ? (
                <div className="flex items-center gap-2">
                  <button onClick={() => gaTilOppskrift(d.tiltenktOppskriftId!)}
                    className="flex-1 flex items-center justify-between px-3 py-2 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 transition-colors text-left min-w-0">
                    <span className="text-sm text-stone-700 truncate">{d.tiltenktOppskriftNavn || 'Uten navn'}</span>
                    <span className="text-xs text-[#8B6340] flex-shrink-0 ml-2">Åpne oppskrift →</span>
                  </button>
                  <button onClick={() => upd({ tiltenktOppskriftId: undefined, tiltenktOppskriftNavn: undefined })}
                    className="p-2 text-stone-300 hover:text-red-400 flex-shrink-0" aria-label="Fjern kobling til oppskrift">✕</button>
                </div>
              ) : (
                <button onClick={apneOppskriftvelger}
                  className="w-full py-2 text-sm border border-dashed border-stone-200 rounded-lg text-stone-500 hover:border-stone-400 transition-colors">
                  + Koble til en oppskrift
                </button>
              )}

              {/* Fritekst-fallback — bare synlig når INGEN ekte kobling er satt, se
                 InventoryItemData.tiltenktProsjekt-kommentaren. */}
              {!d.tiltenktProsjektId && !d.tiltenktOppskriftId && (
                <input className={inputCls}
                  value={d.tiltenktProsjekt ?? ''}
                  onChange={e => upd({ tiltenktProsjekt: e.target.value })}
                  placeholder="…eller skriv fritekst hvis det ikke finnes i biblioteket ennå" />
              )}
            </div>
          </>
        )}

        {/* 4. Plassering */}
        <SectionHeading>Plassering</SectionHeading>
        <input className={inputCls} value={d.plassering}
          onChange={e => upd({ plassering: e.target.value })}
          placeholder="F.eks. Blå kasse, hylle 2" />

        {/* 5. Kjøpsdato */}
        <SectionHeading>Kjøpsdato</SectionHeading>
        <div className="flex gap-2">
          <input type="date" aria-label="Kjøpsdato" className={`${inputCls} flex-1`} value={d.kjopsdato}
            onChange={e => upd({ kjopsdato: e.target.value })} />
          <button
            onClick={() => upd({ kjopsdato: new Date().toISOString().split('T')[0] })}
            className="px-4 py-2 text-sm text-stone-600 border border-stone-200 bg-white rounded-lg hover:bg-stone-50 transition-colors whitespace-nowrap">
            I dag
          </button>
        </div>

        {/* 6. Kilde + URL-import */}
        <SectionHeading>Kilde</SectionHeading>
        <div className="space-y-2">
          <div className="flex gap-2">
            <input className={`${inputCls} flex-1`}
              value={importUrl}
              onChange={e => { setImportUrl(e.target.value); upd({ kilde: e.target.value }) }}
              onKeyDown={e => e.key === 'Enter' && handleImportUrl()}
              placeholder="URL eller butikknavn" />
            <button onClick={handleImportUrl} disabled={!importUrl.trim() || importing}
              className="flex items-center gap-1.5 px-3 py-2 bg-stone-800 text-white text-xs rounded-lg hover:bg-stone-700 transition-colors disabled:opacity-40 whitespace-nowrap">
              {importing ? <><span className="inline-block w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" /> Henter…</> : 'Importer'}
            </button>
          </div>
          {importNote && <p className="text-xs text-emerald-600">{importNote}</p>}
          <p className="text-xs text-stone-400">
            {isStoff ? 'Skriv inn URL for å hente stoff-detaljer automatisk' : 'Skriv inn URL for å hente navn og bilde automatisk'}
          </p>
        </div>

        {/* Produkt — fra kvitteringsimport/etterfylling. produktUrl vises kun som lenke
            her; kilde (over) er allerede redigeringsstedet for URL-en, så det finnes ikke
            to felt som kan komme i utakt. */}
        <SectionHeading>Produkt</SectionHeading>
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Produktnummer</label>
            <input className={inputCls} value={d.produktnummer ?? ''}
              onChange={e => upd({ produktnummer: e.target.value })}
              placeholder="F.eks. 502164" />
          </div>
          <div>
            <label className={labelCls}>Betalt pris</label>
            <input className={inputCls} value={d.betaltPris ?? ''}
              onChange={e => upd({ betaltPris: e.target.value })}
              placeholder="F.eks. 142,56 kr" />
          </div>
          {produktLenke && (
            <a href={produktLenke} target="_blank" rel="noopener noreferrer"
              className="text-sm text-stone-500 hover:text-stone-700 underline underline-offset-2 inline-block">
              Åpne produktsiden
            </a>
          )}
          {d.bilagsnummer && (
            <p className="text-xs text-stone-400">Bilagsnummer: {d.bilagsnummer}</p>
          )}
        </div>

        {/* 7. Tenkt til */}
        <SectionHeading>Tenkt til</SectionHeading>
        <textarea className={`${inputCls} resize-y`} style={{ minHeight: 80 }}
          value={d.tenktTil}
          onChange={e => upd({ tenktTil: e.target.value })}
          placeholder="F.eks. Sommerkjole til Oda, eller oppskrift #47…" />

        {/* 8. Vaskeinstruksjoner (kun Stoff) */}
        {isStoff && (
          <>
            <SectionHeading>Vaskeinstruksjoner</SectionHeading>
            <textarea className={`${inputCls} resize-y`} style={{ minHeight: 80 }}
              value={d.vask ?? ''}
              onChange={e => upd({ vask: e.target.value })}
              placeholder="F.eks. 40°C skånsom, ikke tørketrommel…" />
          </>
        )}

        {/* 9. Notater */}
        <SectionHeading>Notater</SectionHeading>
        <textarea className={`${inputCls} resize-y`} style={{ minHeight: 140 }}
          value={d.notater}
          onChange={e => upd({ notater: e.target.value })}
          placeholder="Notater, tips, erfaringer…" />

        {/* 10b. Arkiver */}
        {(isStoff || isTilbehor) && (
          <div className="mt-8 pt-6 border-t border-stone-100">
            {skalForeslåArkivering && !d.arkivert && (
              <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                <p className="text-sm text-amber-800 mb-3">
                  {isStoff
                    ? 'Ser ut som du er ferdig med dette stoffet. Arkiver det?'
                    : 'Tråden ser ut til å være oppbrukt. Arkiver den?'}
                  {' '}Det forsvinner fra oversikten, men dukker alltid opp i søk.
                </p>
                <button
                  onClick={() => upd({ arkivert: true })}
                  className="px-4 py-1.5 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors"
                >
                  Arkiver
                </button>
              </div>
            )}
            <button
              onClick={() => upd({ arkivert: !d.arkivert })}
              className="flex items-center gap-2 px-4 py-2.5 text-sm text-stone-400 hover:text-stone-600 hover:bg-stone-50 rounded-xl transition-colors border border-stone-200"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
              </svg>
              {d.arkivert ? 'Gjenopprett' : `Arkiver ${isStoff ? 'stoff' : 'tilbehør'}`}
            </button>
          </div>
        )}

        {/* 10. Slett */}
        {onDelete && (
          <div className="mt-16 pt-8 border-t border-stone-200">
            <button onClick={onDelete}
              className="flex items-center gap-2 px-4 py-2.5 text-sm text-red-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors border border-red-200 hover:border-red-300">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              Slett {isStoff ? 'stoff' : isTilbehor ? 'tilbehør' : 'utstyr'}
            </button>
          </div>
        )}
      </div>

      {showImgModal && (
        <ImageUploadModal onAdd={url => upd({ bilde: url })} onClose={() => setShowImgModal(false)} />
      )}
      {showGalleryModal && (
        <ImageUploadModal
          onAdd={url => upd({ bilder: [...(d.bilder ?? []), url] })}
          onClose={() => setShowGalleryModal(false)}
        />
      )}
      {showProjectPicker && (
        <ProjectPicker
          projects={prosjekter}
          onSelect={p => { upd({ tiltenktProsjektId: p.id, tiltenktProsjektNavn: p.data.name }); setShowProjectPicker(false) }}
          onClose={() => setShowProjectPicker(false)}
        />
      )}
      {showRecipePicker && (
        <RecipePicker
          recipes={oppskrifter}
          onSelect={r => { upd({ tiltenktOppskriftId: r.id, tiltenktOppskriftNavn: r.data.name }); setShowRecipePicker(false) }}
          onClose={() => setShowRecipePicker(false)}
        />
      )}
      {toast && (
        <div className="fixed bottom-[calc(1.5rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 bg-red-600 text-white text-sm px-4 py-2 rounded-lg shadow-lg whitespace-nowrap z-50">
          {toast}
        </div>
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────

type InvVisning = { v: 'liste' } | { v: 'item'; id: string } | { v: 'ny' }

function kategoriFraSok(value: string | null): Kategori | null {
  return value === 'Stoff' || value === 'Tilbehør' || value === 'Utstyr' ? value : null
}

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <InventoryPageInner />
    </Suspense>
  )
}

// useSearchParams() (kategori-fanen, se under) krever en Suspense-grense ved statisk
// prerendering, ellers feiler "npm run build" med "missing-suspense-with-csr-bailout" —
// `export const dynamic = 'force-dynamic'` over er IKKE nok i en 'use client'-side.
function InventoryPageInner() {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()

  const [items, setItems]           = useState<InventoryItem[]>([])
  const [loading, setLoading]       = useState(true)
  const [tab, setTabState]          = useState<Kategori>(() => kategoriFraSok(searchParams.get('kategori')) ?? 'Stoff')
  const [search, setSearch]                   = useState('')
  const [typeFilter, setTypeFilter]           = useState<string>('Alle')
  const [sort, setSort]                       = useState<SortOrder>('newest')
  const [typeDropdownOpen, setTypeDropdownOpen] = useState(false)
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false)
  const typeDropdownRef = useRef<HTMLDivElement>(null)
  const sortDropdownRef = useRef<HTMLDivElement>(null)
  const [showDetail, setShowDetail]           = useState(false)
  const [currentItem, setCurrentItem]         = useState<InventoryItem | null>(null)
  const [showNewModal, setShowNewModal]       = useState(false)
  const [showKvitteringModal, setShowKvitteringModal] = useState(false)
  const [deleteId, setDeleteId]               = useState<string | null>(null)
  const [utstyrSearch, setUtstyrSearch]       = useState('')
  const [tilbehorExpanded, setTilbehorExpanded] = useState<Record<string, boolean>>({})
  const [moveMode, setMoveMode]               = useState(false)
  const [selectedIds, setSelectedIds]         = useState<Set<string>>(new Set())
  const [moving, setMoving]                   = useState(false)
  const [visArkiverte, setVisArkiverte]       = useState(false)

  // Fanen speiles i URL-en (?kategori=) slik at sidemenyens Lager-undermeny treffer
  // riktig fane ved direkte oppslag — samme mønster som statusFilter i projects/page.tsx.
  useEffect(() => {
    const fraUrl = kategoriFraSok(searchParams.get('kategori'))
    if (fraUrl && fraUrl !== tab) setTabState(fraUrl)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  function setTab(k: Kategori) {
    setTabState(k)
    router.replace(`${pathname}?kategori=${encodeURIComponent(k)}`)
  }

  useEffect(() => {
    if (!typeDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (typeDropdownRef.current && !typeDropdownRef.current.contains(e.target as Node)) {
        setTypeDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [typeDropdownOpen])

  useEffect(() => {
    if (!sortDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (sortDropdownRef.current && !sortDropdownRef.current.contains(e.target as Node)) {
        setSortDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [sortDropdownOpen])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('inventory').select('*').is('slettet_tid', null).order('created_at', { ascending: false })
      if (error) throw error
      setItems((data as InventoryItem[]) || [])
    } catch (err) {
      console.error('inventory load error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  const { push: pushVisning, replace: replaceVisning, closeToBase } = useHistoryVisning<InvVisning>(
    'inv', { v: 'liste' },
    visning => {
      if (visning.v === 'liste') { setShowDetail(false); setCurrentItem(null); setShowNewModal(false); load() }
      else if (visning.v === 'ny') { setShowNewModal(true); setShowDetail(false) }
      else {
        const funnet = items.find(i => i.id === visning.id)
        setCurrentItem(funnet ?? null)
        setShowDetail(!!funnet)
        setShowNewModal(false)
      }
    },
  )

  useEffect(() => { load() }, [load])
  useEffect(() => { setTypeFilter('Alle') }, [tab])
  useEffect(() => {
    if (!moveMode) setSelectedIds(new Set())
  }, [moveMode, tab])

  async function createItem(data: InventoryItemData) {
    const { data: rows, error } = await supabase.from('inventory').insert({ data }).select()
    if (error) throw error
    const item = (rows as InventoryItem[])?.[0]
    if (item) {
      setItems(prev => [item, ...prev])
      setCurrentItem(item)
      setShowNewModal(false)
      setShowDetail(true)
      replaceVisning({ v: 'item', id: item.id })
    }
  }

  // Brukes av kvitteringsimporten — setter inn flere varer i ett kall og blir på
  // listevisningen etterpå, i motsetning til createItem som navigerer til den ene nye
  // varens detaljvisning (riktig for enkeltimport, feil for en haug med varer på én gang).
  async function importerFlereVarer(dataListe: InventoryItemData[]): Promise<string[]> {
    if (dataListe.length === 0) return []
    const { data: rows, error } = await supabase.from('inventory').insert(dataListe.map(data => ({ data }))).select()
    if (error) throw error
    setItems(prev => [...(rows as InventoryItem[]), ...prev])
    return (rows as InventoryItem[]).map(r => r.id)
  }

  // Brukes av kvitteringsimportens «Angre» — både rett etter en fersk import og for en
  // tidligere. Rører ALDRI kvitteringsbildet i Drive, se kommentaren ved sisteImport i
  // KvitteringImportModal.
  async function angreImport(ider: string[]) {
    if (ider.length === 0) return
    await supabase.from('inventory').delete().in('id', ider)
    setItems(prev => prev.filter(item => !ider.includes(item.id)))
  }

  async function deleteItem(id: string) {
    try { await moveToTrash('inventory', id) } catch (err) { window.alert(err instanceof Error ? err.message : 'Klarte ikke slette'); return }
    await load()
    setDeleteId(null)
    setShowDetail(false)
    setCurrentItem(null)
    replaceVisning({ v: 'liste' })
  }

  function openEdit(item: InventoryItem) { setCurrentItem(item); setShowDetail(true); pushVisning({ v: 'item', id: item.id }) }
  function openNew()                     { setShowNewModal(true); pushVisning({ v: 'ny' }) }
  const handleBack = closeToBase

  function toggleSelect(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function handleMove() {
    const destination: Kategori = tab === 'Tilbehør' ? 'Utstyr' : 'Tilbehør'
    setMoving(true)
    try {
      for (const id of selectedIds) {
        const item = items.find(i => i.id === id)
        if (!item) continue
        const updatedData = { ...item.data, kategori: destination }
        await supabase.from('inventory').update({ data: updatedData }).eq('id', id)
      }
      await load()
      setMoveMode(false)
      setSelectedIds(new Set())
    } catch (err) {
      console.error('move error:', err)
    } finally {
      setMoving(false)
    }
  }

  async function setArkivert(id: string, arkivert: boolean) {
    const item = items.find(i => i.id === id)
    if (!item) return
    const updatedData = { ...item.data, arkivert }
    const { error } = await supabase.from('inventory').update({ data: updatedData }).eq('id', id)
    if (!error) setItems(prev => prev.map(i => i.id === id ? { ...i, data: updatedData } : i))
  }

  const tabItems = items.filter(i => i.data.kategori === tab)

  const filterValues = Array.from(new Set(
    tabItems.map(i =>
      tab === 'Stoff'      ? (i.data.type ?? 'Hovedstoff')
      : tab === 'Tilbehør' ? i.data.underkategori
      : i.data.utstyrstype
    ).filter((v): v is string => Boolean(v))
  )).sort()

  const isSearching = Boolean(search.trim())

  const filtered = tabItems
    .filter(i => {
      if (i.data.arkivert && !isSearching && !visArkiverte) return false
      if (!isSearching) return true
      const q = search.toLowerCase()
      const d = i.data
      return (
        d.navn.toLowerCase().includes(q) ||
        (d.materiale     ?? '').toLowerCase().includes(q) ||
        (d.underkategori ?? '').toLowerCase().includes(q) ||
        (d.utstyrstype   ?? '').toLowerCase().includes(q) ||
        (d.tenktTil      ?? '').toLowerCase().includes(q)
      )
    })
    .filter(i => {
      if (typeFilter === 'Alle') return true
      const d = i.data
      const v = tab === 'Stoff'      ? (d.type ?? 'Hovedstoff')
              : tab === 'Tilbehør'   ? d.underkategori
              : d.utstyrstype
      return v === typeFilter
    })
    .sort((a, b) => {
      if (sort === 'name')   return a.data.navn.localeCompare(b.data.navn, 'nb')
      if (sort === 'oldest') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    })

  const emptyLabel = tab === 'Stoff' ? 'stoff' : tab === 'Tilbehør' ? 'tilbehør' : 'utstyr'

  const deleteItem_ = items.find(i => i.id === deleteId)
  const deleteLabel = deleteItem_?.data.kategori === 'Stoff' ? 'stoff'
    : deleteItem_?.data.kategori === 'Tilbehør' ? 'tilbehør'
    : 'utstyr'

  const showMoveButton = tab === 'Tilbehør' || tab === 'Utstyr'
  const moveDestination: Kategori = tab === 'Tilbehør' ? 'Utstyr' : 'Tilbehør'
  const antallArkiverte = tabItems.filter(i => i.data.arkivert).length

  if (showDetail && currentItem) {
    return (
      <>
        <InventoryDetail
          item={currentItem}
          onBack={handleBack}
          onSaved={load}
          onDelete={() => setDeleteId(currentItem.id)}
        />
        {deleteId && (
          <DeleteDialog
            label={currentItem.data.kategori === 'Stoff' ? 'stoff' : currentItem.data.kategori === 'Tilbehør' ? 'tilbehør' : 'utstyr'}
            onConfirm={() => deleteItem(deleteId)}
            onCancel={() => setDeleteId(null)}
          />
        )}
      </>
    )
  }

  return (
    <>
      {/* Tabs */}
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 mb-3">
        <div className="flex gap-1 p-1 bg-stone-100 rounded-xl w-full">
          {KATEGORIER.map(k => (
            <button key={k} onClick={() => { setTab(k); setMoveMode(false) }}
              className={`flex-1 min-w-0 py-2 text-sm rounded-lg font-medium transition-colors truncate ${
                tab === k ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'
              }`}>
              {k}
            </button>
          ))}
        </div>
      </div>

      {/* Search + filters */}
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 mb-4 space-y-3">
        <div className="relative w-full min-w-0">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 pointer-events-none"
            fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={`Søk i ${emptyLabel}…`}
            className="w-full min-w-0 pl-9 pr-4 py-2 border border-stone-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-stone-300 shadow-sm"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Type filter icon */}
          <div className="relative" ref={typeDropdownRef}>
            <button
              onClick={() => setTypeDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                typeFilter !== 'Alle'
                  ? 'bg-stone-100 text-stone-800 border-stone-300'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Filter"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              {typeFilter !== 'Alle' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-[#C9A57A] rounded-full" />
              )}
            </button>
            {typeDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-50 min-w-[160px] py-1">
                <button
                  onClick={() => { setTypeFilter('Alle'); setTypeDropdownOpen(false) }}
                  className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${typeFilter === 'Alle' ? 'text-stone-800 font-medium' : 'text-stone-600'}`}
                >
                  Alle
                </button>
                {filterValues.map(v => (
                  <button
                    key={v}
                    onClick={() => { setTypeFilter(v); setTypeDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${typeFilter === v ? 'text-stone-800 font-medium bg-stone-50' : 'text-stone-600'}`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Sort icon */}
          <div className="relative" ref={sortDropdownRef}>
            <button
              onClick={() => setSortDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                sort !== 'newest'
                  ? 'bg-stone-100 text-stone-800 border-stone-300'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Sortering"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 7h18M6 12h12M9 17h6" />
              </svg>
              {sort !== 'newest' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-stone-600 rounded-full" />
              )}
            </button>
            {sortDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-50 min-w-[160px] py-1">
                {([['newest', 'Nyeste'], ['oldest', 'Eldste'], ['name', 'Navn A-Å']] as [SortOrder, string][]).map(([v, label]) => (
                  <button
                    key={v}
                    onClick={() => { setSort(v); setSortDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${sort === v ? 'text-stone-800 font-medium bg-stone-50' : 'text-stone-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Flytt button (Tilbehør and Utstyr only) */}
          {showMoveButton && (
            <button
              onClick={() => setMoveMode(m => !m)}
              className={`px-3 h-9 text-sm rounded-xl border transition-colors ${
                moveMode
                  ? 'bg-stone-800 text-white border-stone-800'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
            >
              Flytt
            </button>
          )}
          {(tab === 'Stoff' || tab === 'Tilbehør') && antallArkiverte > 0 && (
            <button
              onClick={() => setVisArkiverte(v => !v)}
              className={`px-3 h-9 text-sm rounded-xl border transition-colors ${
                visArkiverte
                  ? 'bg-stone-800 text-white border-stone-800'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
            >
              {visArkiverte ? 'Skjul arkiverte' : `Vis arkiverte (${antallArkiverte})`}
            </button>
          )}
          {/* Was a second round button by the + in the corner; one floating button is enough. */}
          <button
            onClick={() => setShowKvitteringModal(true)}
            className="ml-auto px-3 h-9 text-sm rounded-xl border border-stone-200 bg-white text-stone-600 hover:border-stone-400 transition-colors flex items-center gap-1.5"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            Importer kvittering
          </button>
        </div>
      </div>

      {/* Utstyr smart search */}
      {tab === 'Utstyr' && (
        <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 mb-4">
          <div className="relative w-full min-w-0">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#C9A57A] pointer-events-none"
              fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
            </svg>
            <input
              type="text"
              value={utstyrSearch}
              onChange={e => setUtstyrSearch(e.target.value)}
              placeholder="Anbefal utstyr for… (f.eks. «stretch», «overlokk»)"
              className="w-full min-w-0 pl-9 pr-4 py-2 border border-[#C9A57A]/40 rounded-xl text-sm bg-[#C9A57A]/5 focus:outline-none focus:ring-2 focus:ring-[#C9A57A]/40 shadow-sm"
            />
          </div>
        </div>
      )}

      {/* Grid */}
      <div className="w-full min-w-0 max-w-6xl mx-auto px-4 sm:px-6 pb-24">
        {loading ? (
          <div className="flex justify-center py-32">
            <div className="w-8 h-8 border-2 border-stone-300 border-t-stone-700 rounded-full animate-spin" />
          </div>
        ) : tab === 'Tilbehør' && !search.trim() && typeFilter === 'Alle' ? (
          /* Grouped Tilbehør sections */
          (() => {
            const groups = Array.from(
              filtered.reduce((map, item) => {
                const key = item.data.underkategori ?? 'Annet'
                if (!map.has(key)) map.set(key, [])
                map.get(key)!.push(item)
                return map
              }, new Map<string, InventoryItem[]>())
            )
            if (groups.length === 0) return (
              <div className="text-center py-28">
                <p className="font-serif text-2xl text-stone-400 font-light">Ingen tilbehør i lageret ennå.</p>
                <button onClick={() => openNew()}
                  className="mt-5 px-6 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors font-medium">
                  Legg til tilbehør
                </button>
              </div>
            )
            return (
              <div className="space-y-8">
                {groups.map(([groupName, groupItems]) => {
                  const expanded = tilbehorExpanded[groupName] ?? false
                  const visible = expanded ? groupItems : groupItems.slice(0, 5)
                  const hasMore = groupItems.length > 5
                  return (
                    <section key={groupName}>
                      <h3 className="font-medium text-stone-600 text-sm mb-3 flex items-center gap-2">
                        {groupName}
                        <span className="text-stone-400 font-normal">({groupItems.length})</span>
                      </h3>
                      <div className="w-full min-w-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-3 sm:gap-5 overflow-hidden">
                        {visible.map(item => (
                          <InventoryCard key={item.id} item={item}
                            onEdit={() => openEdit(item)}
                            onDelete={() => setDeleteId(item.id)}
                            onArchive={() => setArkivert(item.id, !item.data.arkivert)}
                            selectable={moveMode}
                            selected={selectedIds.has(item.id)}
                            onSelect={() => toggleSelect(item.id)} />
                        ))}
                      </div>
                      {hasMore && (
                        <button
                          onClick={() => setTilbehorExpanded(p => ({ ...p, [groupName]: !expanded }))}
                          className="mt-3 text-sm text-stone-500 hover:text-stone-700 underline underline-offset-2">
                          {expanded ? 'Vis færre' : `Se mer (${groupItems.length} totalt)`}
                        </button>
                      )}
                    </section>
                  )
                })}
              </div>
            )
          })()
        ) : tab === 'Utstyr' && !search.trim() && typeFilter === 'Alle' && !utstyrSearch.trim() ? (
          /* Grouped Utstyr sections */
          (() => {
            const groups = Array.from(
              filtered.reduce((map, item) => {
                const key = item.data.utstyrstype ?? 'Annet'
                if (!map.has(key)) map.set(key, [])
                map.get(key)!.push(item)
                return map
              }, new Map<string, InventoryItem[]>())
            )
            if (groups.length === 0) return (
              <div className="text-center py-28">
                <p className="font-serif text-2xl text-stone-400 font-light">Ingen utstyr i lageret ennå.</p>
                <button onClick={() => openNew()}
                  className="mt-5 px-6 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors font-medium">
                  Legg til utstyr
                </button>
              </div>
            )
            return (
              <div className="space-y-8">
                {groups.map(([groupName, groupItems]) => (
                  <section key={groupName}>
                    <h3 className="font-medium text-stone-600 text-sm mb-3 flex items-center gap-2">
                      {groupName}
                      <span className="text-stone-400 font-normal">({groupItems.length})</span>
                    </h3>
                    <div className="w-full min-w-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-3 sm:gap-5 overflow-hidden">
                      {groupItems.map(item => (
                        <InventoryCard key={item.id} item={item}
                          onEdit={() => openEdit(item)}
                          onDelete={() => setDeleteId(item.id)}
                          onArchive={() => setArkivert(item.id, !item.data.arkivert)}
                          selectable={moveMode}
                          selected={selectedIds.has(item.id)}
                          onSelect={() => toggleSelect(item.id)} />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )
          })()
        ) : tab === 'Utstyr' && utstyrSearch.trim() ? (
          /* Smart Utstyr search results */
          (() => {
            const q = utstyrSearch.toLowerCase()
            const matches = filtered.filter(i => {
              const d = i.data
              return (
                d.navn.toLowerCase().includes(q) ||
                (d.utstyrstype  ?? '').toLowerCase().includes(q) ||
                (d.materiale    ?? '').toLowerCase().includes(q) ||
                (d.brukesTil    ?? '').toLowerCase().includes(q) ||
                (d.notater      ?? '').toLowerCase().includes(q)
              )
            })
            if (matches.length === 0) return (
              <div className="text-center py-20">
                <p className="font-serif text-2xl text-stone-400 font-light">Ingen treff for «{utstyrSearch}»</p>
              </div>
            )
            return (
              <div>
                {matches.length === 1 && (
                  <div className="mb-4 px-4 py-3 bg-[#C9A57A]/10 border border-[#C9A57A]/30 rounded-xl text-sm text-stone-600 flex items-center gap-2">
                    <svg className="w-4 h-4 text-[#C9A57A] flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                    </svg>
                    Anbefalt: <strong>{matches[0].data.navn}</strong>
                  </div>
                )}
                <div className="w-full min-w-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-3 sm:gap-5 overflow-hidden">
                  {matches.map(item => (
                    <InventoryCard key={item.id} item={item}
                      onEdit={() => openEdit(item)}
                      onDelete={() => setDeleteId(item.id)}
                      onArchive={() => setArkivert(item.id, !item.data.arkivert)} />
                  ))}
                </div>
              </div>
            )
          })()
        ) : filtered.length === 0 ? (
          <div className="text-center py-28">
            <svg className="w-14 h-14 text-stone-200 mx-auto mb-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01" />
            </svg>
            <p className="font-serif text-2xl text-stone-400 font-light">
              {tabItems.length === 0 ? `Ingen ${emptyLabel} i lageret ennå.` : 'Ingen treff'}
            </p>
            {tabItems.length === 0 && (
              <button onClick={() => openNew()}
                className="mt-5 px-6 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors font-medium">
                Legg til {emptyLabel}
              </button>
            )}
          </div>
        ) : (
          <div className="w-full min-w-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-3 sm:gap-5 overflow-hidden">
            {filtered.map(item => (
              <InventoryCard key={item.id} item={item}
                onEdit={() => openEdit(item)}
                onDelete={() => setDeleteId(item.id)}
                onArchive={() => setArkivert(item.id, !item.data.arkivert)}
                selectable={moveMode}
                selected={selectedIds.has(item.id)}
                onSelect={() => toggleSelect(item.id)} />
            ))}
          </div>
        )}
      </div>

      {/* Move action bar */}
      {moveMode && (
        <div className="fixed bottom-[var(--bottombar-space,0px)] left-0 right-0 z-40 bg-white border-t border-stone-200 px-4 py-3 flex items-center justify-between gap-3 shadow-lg">
          <span className="text-sm text-stone-600">
            {selectedIds.size} valgt
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { setMoveMode(false); setSelectedIds(new Set()) }}
              className="px-4 py-2 text-sm text-stone-500 hover:text-stone-700 transition-colors">
              Avbryt
            </button>
            <button
              onClick={handleMove}
              disabled={selectedIds.size === 0 || moving}
              className="px-5 py-2 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2">
              {moving && <Spinner />}
              Flytt til {moveDestination}
            </button>
          </div>
        </div>
      )}

      {showNewModal && (
        <NewInventoryModal onCreate={createItem} onClose={closeToBase} initialKategori={tab} />
      )}

      {showKvitteringModal && (
        <KvitteringImportModal
          onClose={() => setShowKvitteringModal(false)}
          eksisterendeVarer={items}
          onImporter={importerFlereVarer}
          onAngreImport={angreImport}
        />
      )}

      {deleteId && !showDetail && (
        <DeleteDialog
          label={deleteLabel}
          onConfirm={() => deleteItem(deleteId)}
          onCancel={() => setDeleteId(null)}
        />
      )}

      {/* FAB */}
      <button
        onClick={() => openNew()}
        className={`fixed right-6 w-14 h-14 bg-[#C9A57A] text-white rounded-full shadow-lg hover:bg-[#b8925f] transition-all flex items-center justify-center cursor-pointer z-30 ${
          moveMode ? 'bottom-[calc(5rem+var(--bottombar-space,0px))]' : 'bottom-[calc(1.5rem+var(--bottombar-space,0px))]'
        }`}
        aria-label="Legg til"
      >
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
      </button>
    </>
  )
}
