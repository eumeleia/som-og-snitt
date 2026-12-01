'use client'

import { useState, useEffect, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase, erSupabaseStorageUrl } from '@/lib/supabase'

interface DriveStatus { connected: boolean }

function DriveIcon() {
  return (
    <svg viewBox="0 0 87.3 78" className="w-5 h-5" aria-hidden>
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/>
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/>
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 27h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
    </svg>
  )
}

function Spinner() {
  return <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-70" />
}

// ── Etterfyll produktnummer — ENGANGSJOBB ────────────────────────────────────
// Backfiller data.produktnummer/data.produktUrl på gamle lagerrader som ble lagt inn før
// kvitteringsimportens del 2 (se docs/kvitteringsimport-2026-09-11.md), og som derfor har
// produktsiden liggende i data.kilde i stedet. Uten produktnummer blir ikke disse radene
// flagget som «finnes fra før» når samme vare kjøpes på nytt via kvitteringsimporten.
// Fjern hele denne seksjonen (typene, funksjonene og komponentene under, og
// <BackfillProduktnummer /> i SettingsContent) når jobben er kjørt og bekreftet.

interface BackfillItem {
  id: string
  data: {
    navn?: string
    kategori?: string
    kilde?: string
    produktnummer?: string
    produktUrl?: string
    [key: string]: unknown
  }
}

type BackfillTilstand =
  | { fase: 'slaarOpp' }
  | { fase: 'bekreftet'; sidenummer: string; produktUrl: string }
  | { fase: 'uavklart'; grunn: string }

interface BackfillGrupper {
  harNummer:  BackfillItem[]
  selfmade:   BackfillItem[]
  annenUrl:   BackfillItem[]
  ikkeUrl:    BackfillItem[]
  tomKilde:   BackfillItem[]
}

// Gjett ALDRI produktnummeret fra slugen alene — den stemmer for de fleste, men ikke for
// alt (en glidelås endte på «-z40743», ikke et rent tall). Halen sendes til
// /api/slaa-opp-vare kun som kvitteringensProduktnummer for variantutledning; selve
// produktnummeret kommer fra JSON-LD (sku/mpn) på siden, aldri fra slugen.
function slugHale(url: string): string {
  try {
    const sti = new URL(url).pathname.replace(/\/+$/, '')
    const siste = sti.split('/').filter(Boolean).pop() ?? ''
    const deler = siste.split('-')
    return deler[deler.length - 1] || 'ukjent'
  } catch {
    return 'ukjent'
  }
}

function grupperForBackfill(rader: BackfillItem[]): BackfillGrupper {
  const harNummer: BackfillItem[] = []
  const selfmade:  BackfillItem[] = []
  const annenUrl:  BackfillItem[] = []
  const ikkeUrl:   BackfillItem[] = []
  const tomKilde:  BackfillItem[] = []

  for (const rad of rader) {
    if (typeof rad.data.produktnummer === 'string' && rad.data.produktnummer.trim()) {
      harNummer.push(rad); continue
    }
    const kilde = typeof rad.data.kilde === 'string' ? rad.data.kilde.trim() : ''
    if (!kilde) { tomKilde.push(rad); continue }
    let url: URL
    try { url = new URL(kilde) } catch { ikkeUrl.push(rad); continue }
    const vert = url.hostname.toLowerCase()
    if (vert === 'selfmade.com' || vert.endsWith('.selfmade.com')) selfmade.push(rad)
    else annenUrl.push(rad)
  }
  return { harNummer, selfmade, annenUrl, ikkeUrl, tomKilde }
}

// Egen liten fetch-hjelper — rører ikke slaOppVare i inventory/page.tsx. kunNummer: true
// hopper over Claude-kallet på fritekstfeltene i ruta, som denne jobben ikke bruker.
async function slaOppKunNummer(kilde: string): Promise<BackfillTilstand> {
  try {
    const res = await fetch('/api/slaa-opp-vare', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valgtUrl: kilde, produktnummer: slugHale(kilde), kvitteringsnavn: '', kunNummer: true }),
    })
    const j = await res.json()
    if (j.tilstand === 'funnet' && typeof j.produkt?.sidenummer === 'string' && j.produkt.sidenummer.trim()) {
      return { fase: 'bekreftet', sidenummer: j.produkt.sidenummer, produktUrl: j.produkt.url }
    }
    if (j.tilstand === 'funnet')     return { fase: 'uavklart', grunn: 'siden viser ikke noe produktnummer' }
    if (j.tilstand === 'ikkeFunnet') return { fase: 'uavklart', grunn: 'siden fantes ikke' }
    if (j.tilstand === 'flereTreff') return { fase: 'uavklart', grunn: 'flere treff' }
    return { fase: 'uavklart', grunn: typeof j.melding === 'string' ? j.melding : 'oppslag feilet' }
  } catch (err) {
    return { fase: 'uavklart', grunn: err instanceof Error ? err.message : 'oppslag feilet' }
  }
}

// Delt av «Etterfyll produktnummer» og «Etterfyll produktbilder» — begge er samme
// tørrkjør-så-skriv-rapport over navngitte lagerrad-grupper, bare med ulik logikk for
// hva som avgjør gruppene og hva som skrives.
interface RapportRad {
  id:   string
  data: { navn?: string; kategori?: string; [key: string]: unknown }
}

function BackfillRadListe({ tittel, rader, ekstra }: {
  tittel: string
  rader: RapportRad[]
  ekstra?: (rad: RapportRad) => string
}) {
  return (
    <details className="border border-stone-200 rounded-xl px-3 py-2">
      <summary className="text-sm text-stone-600 cursor-pointer">{tittel} ({rader.length})</summary>
      {rader.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-stone-500">
          {rader.map(rad => {
            const tillegg = ekstra?.(rad)
            return (
              <li key={rad.id}>
                {rad.data.navn || '(uten navn)'} · {rad.data.kategori || '–'}
                {tillegg ? ` — ${tillegg}` : ''}
              </li>
            )
          })}
        </ul>
      )}
    </details>
  )
}

function BackfillProduktnummer() {
  const [gruppert, setGruppert]         = useState<BackfillGrupper | null>(null)
  const [tilstander, setTilstander]     = useState<Record<string, BackfillTilstand>>({})
  const [fremdrift, setFremdrift]       = useState<{ gjort: number; totalt: number } | null>(null)
  const [kjorer, setKjorer]             = useState(false)
  const [feilmelding, setFeilmelding]   = useState('')
  const [skriver, setSkriver]           = useState(false)
  const [skrevet, setSkrevet]           = useState(false)
  const [skriveMelding, setSkriveMelding] = useState('')

  async function kjorTorrt() {
    setKjorer(true); setFeilmelding(''); setSkriveMelding(''); setSkrevet(false); setTilstander({})
    const { data, error } = await supabase.from('inventory').select('*')
    if (error) {
      setFeilmelding(error.message)
      setKjorer(false)
      return
    }
    const g = grupperForBackfill((data ?? []) as BackfillItem[])
    setGruppert(g)
    setFremdrift({ gjort: 0, totalt: g.selfmade.length })
    for (let i = 0; i < g.selfmade.length; i++) {
      const rad = g.selfmade[i]
      setTilstander(prev => ({ ...prev, [rad.id]: { fase: 'slaarOpp' } }))
      const tilstand = await slaOppKunNummer(rad.data.kilde ?? '')
      setTilstander(prev => ({ ...prev, [rad.id]: tilstand }))
      setFremdrift({ gjort: i + 1, totalt: g.selfmade.length })
    }
    setKjorer(false)
  }

  async function skrivTilLageret() {
    if (!gruppert) return
    const bekreftede = gruppert.selfmade.filter(r => tilstander[r.id]?.fase === 'bekreftet')
    setSkriver(true)
    for (const rad of bekreftede) {
      const t = tilstander[rad.id]
      if (t.fase !== 'bekreftet') continue
      await supabase.from('inventory')
        .update({ data: { ...rad.data, produktnummer: t.sidenummer, produktUrl: t.produktUrl } })
        .eq('id', rad.id)
    }
    setSkriver(false)
    setSkrevet(true)
    setSkriveMelding(`Skrev produktnummer til ${bekreftede.length} ${bekreftede.length === 1 ? 'vare' : 'varer'}.`)
  }

  const bekreftetRader = gruppert ? gruppert.selfmade.filter(r => tilstander[r.id]?.fase === 'bekreftet') : []
  const uavklartCount  = gruppert ? gruppert.selfmade.filter(r => tilstander[r.id]?.fase === 'uavklart').length : 0

  function tilstandTekst(rad: RapportRad): string {
    const t = tilstander[rad.id]
    if (!t) return kjorer ? 'venter…' : ''
    if (t.fase === 'slaarOpp')  return 'slår opp…'
    if (t.fase === 'bekreftet') return `funnet: ${t.sidenummer}`
    return `ikke funnet — ${t.grunn}`
  }

  return (
    <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm space-y-4">
      <div>
        <h3 className="font-medium text-stone-800">Hent produktnummer for eldre varer</h3>
        <p className="text-sm text-stone-500 mt-0.5">
          Noen eldre varer i lageret har en lenke til butikkens side, men mangler produktnummer.
          Denne slår opp nummeret på butikkens side. «Sjekk først» endrer ingenting; når
          oversikten er klar, kan du velge «Skriv til lageret».
        </p>
      </div>

      <button
        onClick={kjorTorrt}
        disabled={kjorer}
        className="px-4 py-2 text-sm rounded-xl bg-stone-800 text-white hover:bg-stone-700 transition-colors disabled:opacity-40"
      >
        {kjorer ? 'Slår opp…' : 'Sjekk først (endrer ingenting)'}
      </button>

      {feilmelding && <p className="text-xs text-red-500">{feilmelding}</p>}

      {fremdrift && kjorer && (
        <p className="text-xs text-stone-400 inline-flex items-center gap-1.5">
          <Spinner /> Slår opp {fremdrift.gjort} av {fremdrift.totalt}…
        </p>
      )}

      {gruppert && !kjorer && (
        <div className="space-y-3">
          <p className="text-sm text-stone-600">
            Funnet: {bekreftetRader.length} · Ikke funnet: {uavklartCount} · Hoppet over:
            lenke til en annen butikk {gruppert.annenUrl.length}, ikke en lenke {gruppert.ikkeUrl.length}, ingen kilde {gruppert.tomKilde.length}
          </p>

          <BackfillRadListe tittel="Har nummer fra før" rader={gruppert.harNummer} />
          <BackfillRadListe tittel="Lenke til Selfmade" rader={gruppert.selfmade} ekstra={tilstandTekst} />
          <BackfillRadListe tittel="Lenke til en annen butikk" rader={gruppert.annenUrl} />
          <BackfillRadListe tittel="Kilden er ikke en lenke" rader={gruppert.ikkeUrl} />
          <BackfillRadListe tittel="Ingen kilde" rader={gruppert.tomKilde} />

          {bekreftetRader.length > 0 && !skrevet && (
            <button
              onClick={skrivTilLageret}
              disabled={skriver}
              className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-40"
            >
              {skriver ? 'Skriver…' : `Skriv til lageret (${bekreftetRader.length})`}
            </button>
          )}
          {skriveMelding && <p className="text-sm text-green-700">{skriveMelding}</p>}
        </div>
      )}
    </section>
  )
}

// ── Etterfyll produktbilder — ENGANGSJOBB ────────────────────────────────────
// data.bilde på gamle lagerrader peker på selgerens egen server (typisk selfmade.com),
// ikke på vår Supabase Storage — forsvinner produktsiden, forsvinner bildet. Har alt
// skjedd: «Twill, navy» og «Blank sateng petrol» viser alt-tekst i lageret nå. Nye
// importer lagrer bildet permanent selv (se lagreProduktbildePermanent i
// inventory/page.tsx); dette henter opp resten. Fjern hele denne seksjonen (typene,
// funksjonene og <BildeBackfill /> i SettingsContent) når jobben er kjørt og bekreftet.

interface BildeBackfillItem {
  id:   string
  data: {
    navn?:  string
    kategori?: string
    bilde?: string
    [key: string]: unknown
  }
}

type BildeTilstand =
  | { fase: 'sjekker' }
  | { fase: 'ok' }
  | { fase: 'lagret'; url: string }
  | { fase: 'dod'; grunn: string }

interface BildeGrupper {
  iSupabase:  BildeBackfillItem[]
  eksternUrl: BildeBackfillItem[]
  ingenBilde: BildeBackfillItem[]
}

function grupperForBildeBackfill(rader: BildeBackfillItem[]): BildeGrupper {
  const iSupabase:  BildeBackfillItem[] = []
  const eksternUrl: BildeBackfillItem[] = []
  const ingenBilde: BildeBackfillItem[] = []

  for (const rad of rader) {
    const bilde = typeof rad.data.bilde === 'string' ? rad.data.bilde.trim() : ''
    if (!bilde) { ingenBilde.push(rad); continue }
    if (erSupabaseStorageUrl(bilde)) iSupabase.push(rad)
    else eksternUrl.push(rad)
  }
  return { iSupabase, eksternUrl, ingenBilde }
}

// dryRun henter og validerer bildet uten å laste opp noe — tørrkjøringen skal si hvilke
// URL-er som ikke lenger svarer FØR noe lastes opp.
async function sjekkBilde(url: string): Promise<BildeTilstand> {
  try {
    const res = await fetch('/api/lagre-produktbilde', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, dryRun: true }),
    })
    const j = await res.json()
    if (j.ok) return { fase: 'ok' }
    return { fase: 'dod', grunn: typeof j.error === 'string' ? j.error : 'ukjent feil' }
  } catch (err) {
    return { fase: 'dod', grunn: err instanceof Error ? err.message : 'ukjent feil' }
  }
}

async function lagreBilde(url: string): Promise<BildeTilstand> {
  try {
    const res = await fetch('/api/lagre-produktbilde', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    const j = await res.json()
    if (j.ok && typeof j.url === 'string') return { fase: 'lagret', url: j.url }
    return { fase: 'dod', grunn: typeof j.error === 'string' ? j.error : 'ukjent feil' }
  } catch (err) {
    return { fase: 'dod', grunn: err instanceof Error ? err.message : 'ukjent feil' }
  }
}

function BildeBackfill() {
  const [gruppert, setGruppert]       = useState<BildeGrupper | null>(null)
  const [tilstander, setTilstander]   = useState<Record<string, BildeTilstand>>({})
  const [fremdrift, setFremdrift]     = useState<{ gjort: number; totalt: number } | null>(null)
  const [kjorer, setKjorer]           = useState(false)
  const [feilmelding, setFeilmelding] = useState('')
  const [skriver, setSkriver]         = useState(false)
  const [skriveFremdrift, setSkriveFremdrift] = useState<{ gjort: number; totalt: number } | null>(null)
  const [skrevet, setSkrevet]         = useState(false)
  const [skriveMelding, setSkriveMelding] = useState('')

  async function kjorTorrt() {
    setKjorer(true); setFeilmelding(''); setSkriveMelding(''); setSkrevet(false); setTilstander({})
    const { data, error } = await supabase.from('inventory').select('*')
    if (error) {
      setFeilmelding(error.message)
      setKjorer(false)
      return
    }
    const g = grupperForBildeBackfill((data ?? []) as BildeBackfillItem[])
    setGruppert(g)
    setFremdrift({ gjort: 0, totalt: g.eksternUrl.length })
    for (let i = 0; i < g.eksternUrl.length; i++) {
      const rad = g.eksternUrl[i]
      setTilstander(prev => ({ ...prev, [rad.id]: { fase: 'sjekker' } }))
      const tilstand = await sjekkBilde(rad.data.bilde ?? '')
      setTilstander(prev => ({ ...prev, [rad.id]: tilstand }))
      setFremdrift({ gjort: i + 1, totalt: g.eksternUrl.length })
    }
    setKjorer(false)
  }

  async function skrivTilLageret() {
    if (!gruppert) return
    const okRader = gruppert.eksternUrl.filter(r => tilstander[r.id]?.fase === 'ok')
    setSkriver(true)
    setSkriveFremdrift({ gjort: 0, totalt: okRader.length })
    let antallLagret = 0
    for (let i = 0; i < okRader.length; i++) {
      const rad = okRader[i]
      const resultat = await lagreBilde(rad.data.bilde ?? '')
      if (resultat.fase === 'lagret') {
        await supabase.from('inventory').update({ data: { ...rad.data, bilde: resultat.url } }).eq('id', rad.id)
        antallLagret++
      }
      setTilstander(prev => ({ ...prev, [rad.id]: resultat }))
      setSkriveFremdrift({ gjort: i + 1, totalt: okRader.length })
    }
    setSkriver(false)
    setSkrevet(true)
    setSkriveMelding(`Lagret ${antallLagret} ${antallLagret === 1 ? 'bilde' : 'bilder'} i appen.`)
  }

  const okRader  = gruppert ? gruppert.eksternUrl.filter(r => tilstander[r.id]?.fase === 'ok') : []
  const dodeRader = gruppert ? gruppert.eksternUrl.filter(r => tilstander[r.id]?.fase === 'dod') : []

  function tilstandTekst(rad: RapportRad): string {
    const t = tilstander[rad.id]
    if (!t) return kjorer ? 'venter…' : ''
    if (t.fase === 'sjekker') return 'sjekker…'
    if (t.fase === 'ok')      return 'finnes, kan lagres'
    if (t.fase === 'lagret')  return 'lagret i appen'
    return `finnes ikke lenger — ${t.grunn}`
  }

  return (
    <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm space-y-4">
      <div>
        <h3 className="font-medium text-stone-800">Lagre produktbildene i appen</h3>
        <p className="text-sm text-stone-500 mt-0.5">
          Noen varer viser bildet rett fra butikkens nettside, og det forsvinner hvis butikken
          fjerner siden. Denne lagrer en kopi av bildet i appen. «Sjekk først» endrer ingenting,
          den ser bare hvilke bilder som fortsatt finnes; deretter kan du lagre dem.
        </p>
      </div>

      <button
        onClick={kjorTorrt}
        disabled={kjorer}
        className="px-4 py-2 text-sm rounded-xl bg-stone-800 text-white hover:bg-stone-700 transition-colors disabled:opacity-40"
      >
        {kjorer ? 'Sjekker…' : 'Sjekk først (endrer ingenting)'}
      </button>

      {feilmelding && <p className="text-xs text-red-500">{feilmelding}</p>}

      {fremdrift && kjorer && (
        <p className="text-xs text-stone-400 inline-flex items-center gap-1.5">
          <Spinner /> Sjekker {fremdrift.gjort} av {fremdrift.totalt}…
        </p>
      )}

      {gruppert && !kjorer && (
        <div className="space-y-3">
          <p className="text-sm text-stone-600">
            Kan lagres: {okRader.length} · Finnes ikke lenger: {dodeRader.length} · Hoppet over:
            allerede lagret i appen {gruppert.iSupabase.length}, uten bilde {gruppert.ingenBilde.length}
          </p>

          <BackfillRadListe tittel="Allerede lagret i appen" rader={gruppert.iSupabase} />
          <BackfillRadListe tittel="Bilde på butikkens nettside" rader={gruppert.eksternUrl} ekstra={tilstandTekst} />
          <BackfillRadListe tittel="Uten bilde" rader={gruppert.ingenBilde} />

          {okRader.length > 0 && !skrevet && (
            <button
              onClick={skrivTilLageret}
              disabled={skriver}
              className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-40"
            >
              {skriver ? 'Laster opp…' : `Last opp og lagre (${okRader.length})`}
            </button>
          )}
          {skriver && skriveFremdrift && (
            <p className="text-xs text-stone-400 inline-flex items-center gap-1.5">
              <Spinner /> Laster opp {skriveFremdrift.gjort} av {skriveFremdrift.totalt}…
            </p>
          )}
          {skriveMelding && <p className="text-sm text-green-700">{skriveMelding}</p>}
        </div>
      )}
    </section>
  )
}

function SettingsContent() {
  const searchParams = useSearchParams()
  const [drive, setDrive] = useState<DriveStatus | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [kvitteringsmappeUrl, setKvitteringsmappeUrl] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/drive/status').then(r => r.json()).then(setDrive)
  }, [])

  useEffect(() => {
    if (!drive?.connected) return
    // getOrCreateSubfolder er idempotent — trygt å kalle hver gang siden lastes.
    // Feiler dette, vises bare ingen lenke; det er en snarvei, ikke en kritisk funksjon.
    fetch('/api/drive/ensure-folder', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderName: 'Kvitteringer' }),
    })
      .then(r => r.json())
      .then((j: { folderId?: string }) => {
        if (j.folderId) setKvitteringsmappeUrl(`https://drive.google.com/drive/folders/${j.folderId}`)
      })
      .catch(err => console.error('[Innstillinger] Fant ikke kvitteringsmappe:', err))
  }, [drive?.connected])

  async function disconnect() {
    setDisconnecting(true)
    await fetch('/api/drive/disconnect', { method: 'POST' })
    setDrive({ connected: false })
    setKvitteringsmappeUrl(null)
    setDisconnecting(false)
  }

  const flash = searchParams.get('drive')

  return (
    <div className="max-w-xl mx-auto px-4 py-8 space-y-6">
      <h1 className="font-serif text-2xl text-stone-800">Innstillinger</h1>

      {flash === 'connected' && (
        <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-sm text-green-700">
          Google Drive er nå tilkoblet.
        </div>
      )}
      {(flash === 'error' || flash === 'no_refresh_token') && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          {flash === 'no_refresh_token'
            ? 'Ingen refresh-token mottatt — prøv å fjerne Søm og Snitt fra Google-tilganger og koble til på nytt.'
            : 'Noe gikk galt. Prøv igjen.'}
        </div>
      )}

      <section className="bg-white rounded-2xl border border-stone-100 p-5 shadow-sm space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E8F0FE] flex items-center justify-center flex-shrink-0">
            <DriveIcon />
          </div>
          <div>
            <h2 className="font-medium text-stone-800">Google Drive</h2>
            <p className="text-sm text-stone-500 mt-0.5">
              Mønster-PDF-er lastes opp til Drive-mappen «Søm og Snitt» i stedet for Supabase Storage — sparer lagringsplass.
            </p>
          </div>
        </div>

        {drive === null ? (
          <div className="h-10 bg-stone-50 rounded-xl animate-pulse" />
        ) : drive.connected ? (
          <div className="flex flex-col items-start gap-3">
            <div className="flex items-center gap-2 text-sm text-green-700">
              <span className="w-2 h-2 rounded-full bg-green-500 flex-shrink-0" />
              Tilkoblet
            </div>
            {kvitteringsmappeUrl && (
              <a
                href={kvitteringsmappeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-sm text-stone-500 hover:text-stone-700 underline underline-offset-2"
              >
                Åpne kvitteringsmappen i Drive
              </a>
            )}
            <button
              onClick={disconnect}
              disabled={disconnecting}
              className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-40"
            >
              {disconnecting ? 'Kobler fra…' : 'Koble fra'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm text-stone-500">
              <span className="w-2 h-2 rounded-full bg-stone-300 flex-shrink-0" />
              Ikke tilkoblet
            </div>
            <a
              href="/api/drive/auth"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm rounded-xl bg-stone-800 text-white hover:bg-stone-700 transition-colors"
            >
              Koble til Google Drive
            </a>
          </div>
        )}
      </section>

      {/* Jobs run once in a while to tidy old data; kept out of the way, at the bottom. */}
      <section aria-labelledby="vedlikehold" className="space-y-4 pt-4 border-t border-stone-200">
        <div>
          <h2 id="vedlikehold" className="font-serif text-xl text-stone-800">Vedlikehold</h2>
          <p className="text-sm text-stone-500 mt-0.5">Opprydding i eldre lagerdata. Trengs sjelden.</p>
        </div>
        <BackfillProduktnummer />
        <BildeBackfill />
      </section>
    </div>
  )
}

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsContent />
    </Suspense>
  )
}
