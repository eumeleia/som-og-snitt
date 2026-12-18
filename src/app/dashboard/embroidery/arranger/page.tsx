'use client'

export const dynamic = 'force-dynamic'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { hentAllePaginert } from '@/lib/supabasePaginering'
import { goBackInApp } from '@/lib/in-app-history'
import { KomposisjonEditor } from './KomposisjonEditor'
import type { BroderiKomposisjon, Embroidery } from './types'

// Broderikomposisjon: bare editoren. Hva den åpner står i adressen:
//   (ingenting)                 en ny, tom komposisjon
//   ?id=<id>                    en lagret komposisjon (fra «Lagrede komposisjoner»)
//   ?motiv=<id>&storrelse=<id>  en ny komposisjon med ett motiv (fra motivdetaljen i Bibliotek)
type Kilde =
  | { type: 'ny' }
  | { type: 'id'; id: string }
  | { type: 'motiv'; embroideryId: string; sizeId: string }

function lesKilde(params: URLSearchParams): Kilde {
  const id = params.get('id')
  if (id) return { type: 'id', id }
  const motiv = params.get('motiv')
  const storrelse = params.get('storrelse')
  if (motiv && storrelse) return { type: 'motiv', embroideryId: motiv, sizeId: storrelse }
  return { type: 'ny' }
}

export default function ArrangerPage() {
  return (
    <Suspense fallback={<Laster />}>
      <Arranger />
    </Suspense>
  )
}

function Laster() {
  return (
    <div className="flex justify-center py-24">
      <div className="w-8 h-8 border-2 border-stone-200 border-t-stone-600 rounded-full animate-spin" />
    </div>
  )
}

function Arranger() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const paramNokkel = searchParams.toString()

  // Én editor per åpning. Når en ny komposisjon lagres første gang, skriver siden ?id=… i
  // adressen selv (så omlasting åpner den samme). Den adressen beholder editoren; enhver
  // annen endring av adressen (sidemenyen, tilbake/fram) åpner en ny.
  const [instans, setInstans] = useState(() => ({ paramNokkel, n: 0, kilde: lesKilde(searchParams) }))
  const [egenNokkel, setEgenNokkel] = useState<string | null>(null)
  if (paramNokkel !== instans.paramNokkel) {
    setInstans(paramNokkel === egenNokkel
      ? { ...instans, paramNokkel }
      : { paramNokkel, n: instans.n + 1, kilde: lesKilde(searchParams) })
  }

  const [motifs, setMotifs] = useState<Embroidery[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    // id som sekundær sortering: rader fra samme opplasting kan dele created_at, og
    // sidedelingen må være stabil.
    hentAllePaginert<Embroidery>(
      (fra, til) => supabase.from('embroidery')
        .select('*').is('slettet_tid', null)
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(fra, til),
      ['created_at', 'id'],
    ).then(res => {
      if (!alive) return
      if (res.error) setLoadError(res.error.message)
      else setMotifs(res.data)
    })
    return () => { alive = false }
  }, [])

  // Den lagrede komposisjonen for instansen som har ?id=. null = finnes ikke (eller i kurven).
  const [komp, setKomp] = useState<{ n: number; rad: BroderiKomposisjon | null } | null>(null)
  const kilde = instans.kilde
  useEffect(() => {
    if (kilde.type !== 'id') return
    let alive = true
    const n = instans.n
    supabase.from('broderi_komposisjon').select('*').eq('id', kilde.id).is('slettet_tid', null).maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) console.error('[Broderikomposisjon] henting feilet', error)
        setKomp({ n, rad: (data as BroderiKomposisjon | null) ?? null })
      })
    return () => { alive = false }
  }, [kilde, instans.n])

  function onLagretNy(id: string) {
    const nokkel = new URLSearchParams({ id }).toString()
    setEgenNokkel(nokkel)
    window.history.replaceState(null, '', `/dashboard/embroidery/arranger?${nokkel}`)
  }

  const onBack = () => goBackInApp(router, '/dashboard/embroidery/arranger/lagrede')

  if (loadError) return <p className="text-sm text-red-500 text-center py-12">{loadError}</p>
  if (!motifs) return <Laster />

  if (kilde.type === 'id') {
    if (komp?.n !== instans.n) return <Laster />
    if (!komp.rad) {
      return (
        <p className="text-sm text-stone-500 text-center py-12 px-4">
          Fant ikke komposisjonen. Den kan være slettet.{' '}
          <Link href="/dashboard/embroidery/arranger/lagrede" className="text-[#8B6340] underline">Lagrede komposisjoner</Link>
        </p>
      )
    }
    return <KomposisjonEditor key={instans.n} komposisjon={komp.rad} biblioteket={motifs} onBack={onBack} />
  }

  let startMotiv: { embroideryId: string; sizeId: string; navn: string } | undefined
  if (kilde.type === 'motiv') {
    const m = motifs.find(x => x.id === kilde.embroideryId)
    if (m?.data.sizes?.some(s => s.id === kilde.sizeId)) {
      startMotiv = { embroideryId: m.id, sizeId: kilde.sizeId, navn: m.data.navn || 'Uten navn' }
    }
  }
  return (
    <KomposisjonEditor key={instans.n} komposisjon={null} biblioteket={motifs}
      onBack={onBack} onLagretNy={onLagretNy} startMotiv={startMotiv} />
  )
}
