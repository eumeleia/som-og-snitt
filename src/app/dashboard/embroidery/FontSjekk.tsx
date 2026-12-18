'use client'

import { useMemo, useState } from 'react'
import { sjekkFonter, PROVETEKST, type FontRapport, type FontStatus } from './arranger/fontSjekk'
import type { Embroidery, EmbroideryBundle } from './arranger/types'

const STATUS: Record<FontStatus, { prikk: string; tekst: string }> = {
  gronn: { prikk: 'bg-emerald-500', tekst: 'Kan brukes' },
  gul: { prikk: 'bg-amber-400', tekst: 'Kan brukes, med mangler' },
  rod: { prikk: 'bg-red-500', tekst: 'Kan ikke brukes til å skrive' },
}

function tegnListe(tegn: string[]): string {
  return tegn.map(t => (t === ' ' ? '␣' : t)).join(' ')
}

// Reads the library already loaded on the page; writes nothing.
export function FontSjekkModal({ biblioteket, bundler, onClose }: {
  biblioteket: Embroidery[]
  bundler: EmbroideryBundle[]
  onClose: () => void
}) {
  const rapport = useMemo(() => sjekkFonter(biblioteket, bundler), [biblioteket, bundler])
  const [apen, setApen] = useState<string | null>(null)
  const telling = { gronn: 0, gul: 0, rod: 0 }
  for (const r of rapport) telling[r.status]++

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col" style={{ maxHeight: '90vh' }}
        onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-stone-100 flex items-start gap-3 flex-shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="font-serif text-xl text-stone-800">Sjekk fonter</h2>
            <p className="text-xs text-stone-400 mt-0.5">
              {rapport.length} fonter · {telling.gronn} grønne · {telling.gul} gule · {telling.rod} røde.
              Samme kode som tekstverktøyet, prøvetekst «{PROVETEKST}». Ingenting endres.
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-stone-100 text-stone-500" aria-label="Lukk">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="overflow-y-auto flex-1 min-h-0 divide-y divide-stone-100">
          {rapport.length === 0 && (
            <p className="p-5 text-sm text-stone-500">Ingen bundles har kategorien Font.</p>
          )}
          {rapport.map(r => (
            <FontRad key={r.bundleId} r={r} apen={apen === r.bundleId}
              onVeksle={() => setApen(a => (a === r.bundleId ? null : r.bundleId))} />
          ))}
        </div>
      </div>
    </div>
  )
}

function FontRad({ r, apen, onVeksle }: { r: FontRapport; apen: boolean; onVeksle: () => void }) {
  return (
    <div>
      <button onClick={onVeksle} className="w-full px-5 py-3 flex items-start gap-3 text-left hover:bg-stone-50">
        <span className={`mt-1.5 w-2.5 h-2.5 rounded-full flex-shrink-0 ${STATUS[r.status].prikk}`} title={STATUS[r.status].tekst} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium text-stone-800 truncate">{r.navn}</span>
          <span className="block text-xs text-stone-500">
            {r.storrelser.length > 0 ? r.storrelser.map(s => `${s.tomme}"`).join(' · ') + ' — ' : ''}{r.statusGrunn}
          </span>
        </span>
        <span className="text-stone-300 text-xs mt-1">{apen ? '▲' : '▼'}</span>
      </button>
      {apen && (
        <div className="px-5 pb-4 space-y-3 text-xs text-stone-600">
          {r.uleselige.length > 0 && (
            <p><span className="font-medium">Tegnet kan ikke leses ut av navnet ({r.uleselige.length}):</span> {r.uleselige.join(', ')}</p>
          )}
          {r.utenTomme.length > 0 && (
            <p><span className="font-medium">Filer uten tommestørrelse ({r.utenTomme.length}):</span> {r.utenTomme.join(', ')}</p>
          )}
          {r.ikkeIAlleStorrelser.length > 0 && (
            <p>
              <span className="font-medium">Tegn uten fil i noen av størrelsene:</span>{' '}
              {r.ikkeIAlleStorrelser.map(x => `«${x.tegn}» (mangler i ${x.mangler.map(t => `${t}"`).join(', ')})`).join(', ')}
            </p>
          )}
          {r.storrelser.map(s => (
            <div key={s.tomme} className="rounded-lg border border-stone-100 p-3 space-y-1">
              <p className="font-medium text-stone-700">{s.tomme}&quot; — {s.tegn.length} tegn</p>
              <p><span className="text-stone-400">Finnes:</span> {s.tegn.length ? tegnListe(s.tegn) : 'ingen'}</p>
              <p className={s.mangler.length ? 'text-amber-700' : ''}>
                <span className="text-stone-400">Mangler av A–Å, a–å, 0–9 og . , ! ? - &amp; &apos;:</span>{' '}
                {s.mangler.length ? tegnListe(s.mangler) : 'ingen'}
              </p>
              {s.utenMaal.length > 0 && (
                <p className="text-amber-700"><span className="text-stone-400">Har fil, men ikke målt:</span> {tegnListe(s.utenMaal)}</p>
              )}
              {s.duplikater.length > 0 && (
                <p className="text-amber-700">
                  <span className="text-stone-400">Flere filer for samme tegn:</span>{' '}
                  {s.duplikater.map(d => `«${d.tegn}»: ${d.filer.join(' / ')}`).join('; ')}
                </p>
              )}
              <p>
                <span className="text-stone-400">Grunnlinje:</span>{' '}
                {[
                  s.grunnlinje.bx > 0 ? `${s.grunnlinje.bx} fra BX` : null,
                  s.grunnlinje.manuell > 0 ? `${s.grunnlinje.manuell} manuelt` : null,
                  s.grunnlinje.utledet > 0 ? `${s.grunnlinje.utledet} utledet` : null,
                ].filter(Boolean).join(' · ') || '—'}
                {s.bx && <span className="text-stone-400"> ({s.bx.filnavn})</span>}
              </p>
              {s.bx && s.bx.avvik.length > 0 && (
                <p className="text-amber-700"><span className="text-stone-400">BX og PES har ulike mål:</span> {tegnListe(s.bx.avvik)}</p>
              )}
              <p className={s.prove.ok ? 'text-emerald-700' : 'text-red-600'}>
                <span className="text-stone-400">Prøve «{PROVETEKST}»:</span> {s.prove.melding}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
