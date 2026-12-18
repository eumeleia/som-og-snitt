'use client'

import type { ErrorDetails } from '@/lib/error-details'
import { ErrorDetailsView } from '@/components/ErrorDetailsView'
import type { TekstBlokkInnstillinger, TekstJustering } from './types'
import { RAMME_GRENSE_MM } from './motivvalg'

const JUSTERINGER: Array<{ verdi: TekstJustering; navn: string }> = [
  { verdi: 'venstre', navn: 'Venstre' },
  { verdi: 'midt', navn: 'Midtstilt' },
  { verdi: 'hoyre', navn: 'Høyre' },
]

export interface TekstBlokkFontInfo {
  tommer: string[]
  standardLinjeavstandMm: number
  sporingMm: number
  sporingStandardMm: number
  xHeightMm: number
  breddeMm: number
  hoydeMm: number
}

// Panel for a selected text block on the canvas. Every change lays the block out again in
// one of the font's own sizes, keeping its midpoint; files are never scaled.
// modus 'dra' = a slider being dragged (the editor takes one undo step when it is let go);
// 'steg' = one discrete change with its own undo step.
export function TekstBlokkPanel({
  bundleNavn, inn, info, melding, onEndre, onDraStart, onDraSlutt, onRediger, onLagreStandard, lagrer, feil,
}: {
  bundleNavn: string
  inn: TekstBlokkInnstillinger
  info: TekstBlokkFontInfo | null
  melding: string | null
  onEndre: (ny: TekstBlokkInnstillinger, modus: 'dra' | 'steg') => void
  onDraStart: () => void
  onDraSlutt: () => void
  onRediger: () => void
  onLagreStandard: () => void
  lagrer: boolean
  feil: ErrorDetails | null
}) {
  const linjer = inn.tekst.split('\n').length
  const tommeIndeks = info ? Math.max(0, info.tommer.indexOf(inn.tomme)) : 0
  const passer = info ? info.breddeMm <= RAMME_GRENSE_MM && info.hoydeMm <= RAMME_GRENSE_MM : true

  const draProps = {
    onPointerDown: onDraStart,
    onPointerUp: onDraSlutt,
    onPointerCancel: onDraSlutt,
  }

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-4 mb-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-stone-700 truncate">Tekst fra {bundleNavn}</p>
          <p className="text-xs text-stone-400">{linjer} {linjer === 1 ? 'linje' : 'linjer'}</p>
        </div>
        <button
          onClick={onRediger}
          className="flex-shrink-0 px-3 py-1.5 text-xs border border-stone-200 rounded-lg text-stone-600 hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors"
        >
          Rediger tekst
        </button>
      </div>

      {!info ? (
        <p className="text-xs text-stone-400">Laster fonten…</p>
      ) : (
        <div className="space-y-4">
          <div>
            <div className="flex justify-between text-xs text-stone-500 mb-1.5">
              <span>Størrelse</span>
              <span>{inn.tomme}&quot;</span>
            </div>
            {info.tommer.length > 1 ? (
              <>
                <input type="range" min={0} max={info.tommer.length - 1} step={1} value={tommeIndeks}
                  onChange={e => {
                    const t = info.tommer[parseInt(e.target.value, 10)]
                    if (t && t !== inn.tomme) onEndre({ ...inn, tomme: t }, 'steg')
                  }}
                  className="w-full accent-[#C9A57A]" />
                <div className="flex justify-between text-[10px] text-stone-400 mt-0.5">
                  {info.tommer.map(t => <span key={t}>{t}&quot;</span>)}
                </div>
              </>
            ) : (
              <p className="text-xs text-stone-400">Fonten har bare denne størrelsen.</p>
            )}
            <p className={`text-xs mt-1 ${passer ? 'text-stone-400' : 'text-red-600'}`}>
              {info.breddeMm.toFixed(1)} × {info.hoydeMm.toFixed(1)} mm
              {!passer && ` — større enn ${RAMME_GRENSE_MM} × ${RAMME_GRENSE_MM} mm`}
            </p>
          </div>

          {melding && <p className="text-xs text-amber-600">{melding}</p>}

          <div>
            <p className="text-xs text-stone-500 mb-1.5">Justering</p>
            <div className="flex gap-2">
              {JUSTERINGER.map(j => (
                <button key={j.verdi}
                  onClick={() => { if (j.verdi !== inn.justering) onEndre({ ...inn, justering: j.verdi }, 'steg') }}
                  className={`flex-1 px-2 py-1.5 rounded-lg border text-xs transition-colors ${
                    j.verdi === inn.justering
                      ? 'bg-stone-800 text-white border-stone-800'
                      : 'border-stone-200 text-stone-600 hover:border-stone-400'
                  }`}>
                  {j.navn}
                </button>
              ))}
            </div>
          </div>

          {linjer > 1 && (
            <div>
              <div className="flex justify-between text-xs text-stone-500 mb-1.5">
                <span>Linjeavstand</span>
                <span>{(info.standardLinjeavstandMm * inn.linjeavstandFaktor).toFixed(1)} mm</span>
              </div>
              <input type="range" min={0.5} max={2} step={0.05} value={inn.linjeavstandFaktor}
                {...draProps}
                onChange={e => onEndre({ ...inn, linjeavstandFaktor: parseFloat(e.target.value) }, 'dra')}
                className="w-full accent-[#C9A57A]" />
            </div>
          )}

          <div>
            <div className="flex justify-between text-xs text-stone-500 mb-1.5">
              <span>Mellomrom bokstaver</span>
              <span>{info.sporingMm >= 0 ? '+' : ''}{info.sporingMm.toFixed(1)} mm</span>
            </div>
            <input type="range"
              min={-0.7 * info.xHeightMm} max={0.5 * info.xHeightMm} step={0.1} value={info.sporingMm}
              {...draProps}
              onChange={e => {
                if (info.xHeightMm > 0) onEndre({ ...inn, sporingAndel: parseFloat(e.target.value) / info.xHeightMm }, 'dra')
              }}
              className="w-full accent-[#C9A57A]" />
            <p className="text-[11px] text-stone-400 mt-1">
              {inn.sporingAndel == null ? 'Fontens standard' : `Endret — standard er ${info.sporingStandardMm.toFixed(1)} mm`}
              {inn.sporingAndel != null && (
                <button onClick={() => onEndre({ ...inn, sporingAndel: null }, 'steg')} className="ml-2 underline hover:text-stone-600">
                  Bruk standard
                </button>
              )}
            </p>
          </div>

          <div>
            <div className="flex justify-between text-xs text-stone-500 mb-1.5">
              <span>Mellomrom ord</span>
              <span>{inn.mellomromFaktor.toFixed(2)}× x-høyde</span>
            </div>
            <input type="range" min={0.3} max={1.2} step={0.05} value={inn.mellomromFaktor}
              {...draProps}
              onChange={e => onEndre({ ...inn, mellomromFaktor: parseFloat(e.target.value) }, 'dra')}
              className="w-full accent-[#C9A57A]" />
          </div>

          {feil && <ErrorDetailsView details={feil} context="Lagre mellomrom for denne fonten" />}
          <button
            onClick={onLagreStandard}
            disabled={lagrer}
            className="w-full py-1.5 text-xs border border-stone-200 rounded-lg text-stone-600 hover:border-[#C9A57A] hover:text-[#8B6340] disabled:opacity-50 transition-colors"
          >
            {lagrer ? 'Lagrer…' : 'Lagre mellomrommene som standard for denne fonten'}
          </button>
        </div>
      )}
    </div>
  )
}
