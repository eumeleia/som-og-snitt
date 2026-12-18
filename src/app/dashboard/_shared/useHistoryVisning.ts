'use client'

import { useCallback, useEffect, useRef } from 'react'

// Generisk versjon av mønsteret som allerede fungerte i embroidery/page.tsx (replaceState
// ved mount, pushState når en detaljvisning/modal åpnes, popstate-lytter som gjenoppretter
// UI-state). Én instans av hooken per side, med en egen `visning`-type for akkurat den
// sidens tilstander (f.eks. { v: 'liste' } | { v: 'item'; id: string }).
//
// `namespace` skiller state-objektet denne siden eier fra andre history-state-nøkler
// (nyttig om flere hooker skulle deles på samme side i fremtiden, selv om ingen side i
// dag gjør det). `base` er "lukket"-tilstanden — den skrives med replaceState ved mount,
// IKKE pushState, slik at ett ekstra tilbaketrykk fra basen tar brukeren ut av seksjonen
// (til ruten hen kom fra), akkurat som før denne hooken fantes.
//
// `onNavigate` kalles med visningen browseren nettopp navigerte TIL (både ved tilbake og
// fram), og visningen den kom FRA. Kalleren sin jobb er å sette lokal React-state
// (currentItem, showAdd, osv.) til å matche — hooken selv har ingen mening om hva en
// visning betyr. Callbacken leses via en ref som oppdateres hver rendring, så den alltid
// har ferske closures (siste `items`-liste osv.) uten at popstate-lytteren må registreres
// på nytt.
//
// `gjenopprett`: kommer siden tilbake til en oppføring den selv skrev (tilbake/sveip fra en
// annen side, eller omlasting), beholdes visningen der i stedet for å overskrives med
// `base`. Siden henter den med hentGjenopprettet() når dataene er lastet, og bestemmer
// selv om den kan vises (se gjenopprettVisning).
export function useHistoryVisning<T>(
  namespace: string,
  base: T,
  onNavigate: (visning: T, forrige: T) => void,
  options?: { gjenopprett?: boolean },
) {
  const onNavigateRef = useRef(onNavigate)
  useEffect(() => { onNavigateRef.current = onNavigate })
  const gjeldende = useRef<T>(base)
  const gjenopprettet = useRef<T | null>(null)
  const gjenopprett = options?.gjenopprett ?? false

  useEffect(() => {
    // `base` leses her, ikke via en ref satt under rendring (react-compiler forbyr å
    // skrive en ref-verdi i selve rendringsfasen) — denne effekten kjører uansett bare
    // ved mount (namespace endres aldri i praksis), så den fanger `base` slik den var
    // på FØRSTE rendring, som er akkurat det "lukket"-tilstanden skal være.
    const lagret = (window.history.state as Record<string, T> | null)?.[namespace]
    if (gjenopprett && lagret !== undefined) {
      gjeldende.current = lagret
      gjenopprettet.current = lagret
    } else {
      gjeldende.current = base
      window.history.replaceState({ [namespace]: base }, '')
    }
    function onPopState(e: PopStateEvent) {
      const state = (e.state as Record<string, T> | null)?.[namespace]
      if (state === undefined) return
      const forrige = gjeldende.current
      gjeldende.current = state
      onNavigateRef.current(state, forrige)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namespace])

  const push = useCallback((visning: T) => {
    gjeldende.current = visning
    window.history.pushState({ [namespace]: visning }, '')
  }, [namespace])

  // Bytter visningen på PLASS i historikken, uten å legge til en oppføring — for
  // overganger der forrige visning ikke lenger finnes å gå tilbake til (f.eks. et
  // "ny ting"-skjema som blir til den ferdig opprettede tingens detaljvisning; ett
  // tilbaketrykk derfra skal gå til listen, ikke gjenåpne det tomme skjemaet).
  const replace = useCallback((visning: T) => {
    gjeldende.current = visning
    window.history.replaceState({ [namespace]: visning }, '')
  }, [namespace])

  // For lukkeknapper i UI-en (ikke nettleserens tilbakeknapp): historikk-oppføringen som
  // ble lagt til av push() skal fjernes, ikke bare overskrives — ellers vokser stacken med
  // en gjenværende "spøkelses"-oppføring hver gang noe åpnes og lukkes med en X-knapp i
  // stedet for nettleserens tilbakeknapp. history.back() lar popstate-lytteren over gjøre
  // selve UI-oppdateringen, samme kodevei som et ekte tilbaketrykk.
  const closeToBase = useCallback(() => {
    window.history.back()
  }, [])

  // Én gang: det som ble funnet ved mount, eller null.
  const hentGjenopprettet = useCallback((): T | null => {
    const v = gjenopprettet.current
    gjenopprettet.current = null
    return v
  }, [])

  return { push, replace, closeToBase, hentGjenopprettet }
}

// Visningen på oppføringen akkurat nå, for komponenter under siden (en detaljvisning som
// har en PDF-leser over seg).
export function lesVisning<T>(namespace: string): T | undefined {
  return (window.history.state as Record<string, T> | null)?.[namespace]
}

export type DetaljVisning = { v: 'liste' } | { v: 'item'; id: string } | { v: 'ny' } | { v: 'pdf'; id: string; pdfId: string; over: 'liste' | 'item' }

// Hva en side i gjenopprett-modus skal vise når den kommer tilbake: mappa eller oppskriften
// som var åpen, om den fortsatt finnes. «Ny» og en PDF gir lista, og en overlevering fra en
// annen side (sessionStorage) går foran.
export function gjenopprettVisning(lagret: DetaljVisning | null, finnes: (id: string) => boolean, harOverlevering: boolean): string | null {
  if (!lagret || harOverlevering) return null
  return lagret.v === 'item' && finnes(lagret.id) ? lagret.id : null
}
