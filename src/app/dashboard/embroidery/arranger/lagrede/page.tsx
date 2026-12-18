'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { hentAllePaginert } from '@/lib/supabasePaginering'
import { DAGER_I_KURVEN, delKomposisjoner } from '../soppelkurv'
import type { BroderiKomposisjon } from '../types'

// «Lagrede komposisjoner»: lista med kopier, slett og søppelkurv. Et trykk åpner
// komposisjonen i editoren (/dashboard/embroidery/arranger?id=…).
export default function LagredeKomposisjonerPage() {
  const router = useRouter()
  const [aktiveKomposisjoner, setAktiveKomposisjoner] = useState<BroderiKomposisjon[]>([])
  // Kurven er en lokal visning, ikke et historikksteg: en komposisjon i kurven kan ikke åpnes.
  const [kurvKomposisjoner, setKurvKomposisjoner] = useState<BroderiKomposisjon[]>([])
  const [visKurv, setVisKurv] = useState(false)
  const [kompLoading, setKompLoading] = useState(true)
  const [kompError, setKompError] = useState<string | null>(null)
  const [deleteKompId, setDeleteKompId] = useState<string | null>(null)
  const [slettForGodtId, setSlettForGodtId] = useState<string | null>(null)
  const [kopierKompId, setKopierKompId] = useState<string | null>(null)

  // Én gang, ved åpning (kompLoading starter som true). select('*') henter slettet_tid av
  // seg selv — delKomposisjoner deler i én gjennomgang, så kurv-knappens antall alltid
  // stemmer uten et eget kall.
  useEffect(() => {
    let alive = true
    hentAllePaginert<BroderiKomposisjon>(
      (fra, til) => supabase.from('broderi_komposisjon')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(fra, til),
      ['created_at', 'id'],
    ).then(({ data, error }) => {
      if (!alive) return
      setKompLoading(false)
      if (error) { setKompError(error.message); return }
      const { aktive, iKurven } = delKomposisjoner(data)
      setAktiveKomposisjoner(aktive)
      setKurvKomposisjoner(iKurven)
      // Ingen bakgrunnsjobb finnes i appen — kurven tømmes her, én gang per åpning av
      // lista, uten at lista venter på det.
      fetch('/api/broderi-komposisjon/tom-soppelkurv', { method: 'POST' })
        .then(res => (res.ok ? res.json() : null))
        .then((body: { slettet: number; ids: string[] } | null) => {
          if (alive && body && body.ids.length > 0) {
            setKurvKomposisjoner(prev => prev.filter(k => !body.ids.includes(k.id)))
          }
        })
        .catch(() => {})
    })
    return () => { alive = false }
  }, [])

  // Myk sletting: flytter raden til kurven i stedet for å slette den. PATCH rører aldri
  // data — bare slettet_tid.
  async function slettKomposisjon(id: string) {
    const res = await fetch(`/api/broderi-komposisjon/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slettetTid: new Date().toISOString() }),
    })
    if (res.ok) {
      const oppdatert = await res.json() as BroderiKomposisjon
      setAktiveKomposisjoner(k => k.filter(x => x.id !== id))
      setKurvKomposisjoner(k => [oppdatert, ...k])
    }
    setDeleteKompId(null)
  }

  async function gjenopprettKomposisjon(id: string) {
    const res = await fetch(`/api/broderi-komposisjon/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slettetTid: null }),
    })
    if (res.ok) {
      const oppdatert = await res.json() as BroderiKomposisjon
      setKurvKomposisjoner(k => k.filter(x => x.id !== id))
      setAktiveKomposisjoner(k => [oppdatert, ...k])
    }
  }

  // Permanent sletting — bare nåbar fra kurven.
  async function slettForGodt(id: string) {
    const res = await fetch(`/api/broderi-komposisjon/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setKurvKomposisjoner(k => k.filter(x => x.id !== id))
    }
    setSlettForGodtId(null)
  }

  async function kopierKomposisjon(k: BroderiKomposisjon) {
    setKopierKompId(k.id)
    const kopi = { ...k.data, navn: `${k.data.navn || 'Uten navn'} (kopi)`, sistEndret: new Date().toISOString() }
    const res = await fetch('/api/broderi-komposisjon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: kopi }),
    })
    if (res.ok) {
      const ny = await res.json() as BroderiKomposisjon
      // ny.slettet_tid er null (kolonnedefault) — kopien blir aktiv av seg selv, nettopp
      // FORDI slettet_tid ligger utenfor data og derfor aldri kopieres med her. Flytter
      // noen feltet inn i data senere, gjenoppfinner de dette problemet.
      setAktiveKomposisjoner(prev => [ny, ...prev])
    }
    setKopierKompId(null)
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 pb-24">
      <h1 className="font-serif text-2xl text-stone-700 mb-5">Lagrede komposisjoner</h1>
      {visKurv ? (
        <SoppelkurvVisning
          komposisjoner={kurvKomposisjoner}
          slettForGodtId={slettForGodtId}
          onSlettForGodtId={setSlettForGodtId}
          onSlettForGodt={slettForGodt}
          onGjenopprett={gjenopprettKomposisjon}
          onBack={() => setVisKurv(false)}
        />
      ) : (
        <>
          <div className="flex items-center gap-2 mb-5">
            <Link
              href="/dashboard/embroidery/arranger"
              className="flex-1 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors text-center"
            >
              + Ny komposisjon
            </Link>
            <button
              onClick={() => setVisKurv(true)}
              className="flex-shrink-0 py-2.5 px-4 bg-white text-stone-500 text-sm rounded-xl border border-stone-200 hover:border-stone-400 transition-colors"
            >
              Søppelkurv{kurvKomposisjoner.length > 0 ? ` (${kurvKomposisjoner.length})` : ''}
            </button>
          </div>

          {kompLoading ? (
            <div className="flex justify-center py-24">
              <div className="w-8 h-8 border-2 border-stone-200 border-t-stone-600 rounded-full animate-spin" />
            </div>
          ) : kompError ? (
            <p className="text-sm text-red-500 text-center py-12">{kompError}</p>
          ) : aktiveKomposisjoner.length === 0 ? (
            <p className="text-sm text-stone-400 text-center py-12">Ingen komposisjoner lagret ennå.</p>
          ) : (
            <ul className="divide-y divide-stone-100 bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
              {aktiveKomposisjoner.map(k => (
                <li key={k.id} className="flex items-center gap-3 p-3 hover:bg-stone-50 transition-colors">
                  <button onClick={() => router.push(`/dashboard/embroidery/arranger?id=${k.id}`)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-stone-100 flex-shrink-0 flex items-center justify-center">
                      {k.data.miniatyrSvg ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`data:image/svg+xml;utf8,${encodeURIComponent(k.data.miniatyrSvg)}`}
                          alt={k.data.navn}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        // Eksisterende komposisjoner (lagret før miniatyren fantes) har ingen
                        // — vises uten i stedet for å regne den ut her, se miniatyr.ts.
                        <svg className="w-5 h-5 text-stone-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                        </svg>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-stone-800 text-sm truncate">
                        {k.data.navn || <span className="text-stone-400 italic font-normal">Uten navn</span>}
                      </p>
                      <p className="text-xs text-stone-400 mt-0.5">
                        {k.data.motiver?.length ?? 0} motiv{(k.data.motiver?.length ?? 0) === 1 ? '' : 'er'}
                      </p>
                    </div>
                  </button>
                  {deleteKompId === k.id ? (
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button onClick={() => slettKomposisjon(k.id)} className="text-xs px-2.5 py-1.5 rounded-lg bg-red-500 text-white hover:bg-red-600 transition-colors">
                        Slett
                      </button>
                      <button onClick={() => setDeleteKompId(null)} className="text-xs px-2.5 py-1.5 rounded-lg text-stone-400 hover:bg-stone-100 transition-colors">
                        Avbryt
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-0.5 flex-shrink-0">
                      <button
                        onClick={() => kopierKomposisjon(k)}
                        disabled={kopierKompId === k.id}
                        className="p-2 rounded-lg hover:bg-stone-100 text-stone-300 hover:text-stone-500 transition-colors disabled:opacity-40"
                        aria-label="Kopier komposisjon"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                      </button>
                      <button
                        onClick={() => setDeleteKompId(k.id)}
                        className="p-2 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors"
                        aria-label="Slett komposisjon"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M6 7h12M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-7 0v12a1 1 0 001 1h6a1 1 0 001-1V7" />
                        </svg>
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

// ── Søppelkurv ───────────────────────────────────────────────────────────────────

function formatSlettedato(iso: string): string {
  return new Date(iso).toLocaleDateString('nb-NO', { day: 'numeric', month: 'long', year: 'numeric' })
}

// Ingen klikkflate inn i editoren her — en komposisjon i kurven kan ikke åpnes.
function SoppelkurvVisning({
  komposisjoner, slettForGodtId, onSlettForGodtId, onSlettForGodt, onGjenopprett, onBack,
}: {
  komposisjoner: BroderiKomposisjon[]
  slettForGodtId: string | null
  onSlettForGodtId: (id: string | null) => void
  onSlettForGodt: (id: string) => void
  onGjenopprett: (id: string) => void
  onBack: () => void
}) {
  return (
    <div>
      <TilbakeKnapp onClick={onBack} tittel="Søppelkurv" />
      {komposisjoner.length === 0 ? (
        <p className="text-sm text-stone-400 text-center py-12">Søppelkurven er tom.</p>
      ) : (
        <ul className="divide-y divide-stone-100 bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          {komposisjoner.map(k => (
            <li key={k.id} className="flex items-center gap-3 p-3">
              <div className="w-12 h-12 rounded-lg overflow-hidden bg-stone-100 flex-shrink-0 flex items-center justify-center">
                {k.data.miniatyrSvg ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(k.data.miniatyrSvg)}`}
                    alt={k.data.navn}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <svg className="w-5 h-5 text-stone-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                  </svg>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-stone-800 text-sm truncate">
                  {k.data.navn || <span className="text-stone-400 italic font-normal">Uten navn</span>}
                </p>
                <p className="text-xs text-stone-400 mt-0.5 truncate">
                  {k.slettet_tid && `Slettet ${formatSlettedato(k.slettet_tid)} · `}
                  slettes automatisk {DAGER_I_KURVEN} dager etter sletting
                </p>
              </div>
              {slettForGodtId === k.id ? (
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button onClick={() => onSlettForGodt(k.id)} className="text-xs px-2.5 py-1.5 rounded-lg bg-red-500 text-white hover:bg-red-600 transition-colors">
                    Slett for godt
                  </button>
                  <button onClick={() => onSlettForGodtId(null)} className="text-xs px-2.5 py-1.5 rounded-lg text-stone-400 hover:bg-stone-100 transition-colors">
                    Avbryt
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => onGjenopprett(k.id)}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-stone-200 text-stone-600 hover:border-stone-400 transition-colors"
                  >
                    Gjenopprett
                  </button>
                  <button
                    onClick={() => onSlettForGodtId(k.id)}
                    className="text-xs px-2.5 py-1.5 rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-400 transition-colors"
                  >
                    Slett for godt
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TilbakeKnapp({ onClick, tittel }: { onClick: () => void; tittel: string }) {
  return (
    <div className="flex items-center gap-3 mb-5">
      <button onClick={onClick} className="p-2 rounded-xl hover:bg-stone-100 text-stone-500 transition-colors">
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <h2 className="font-serif text-xl text-stone-700 truncate flex-1 min-w-0">{tittel}</h2>
    </div>
  )
}
