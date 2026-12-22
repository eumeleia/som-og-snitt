'use client'

// The sheets of Diagrammer: the list of the recipe's charts, the panel for marking one, and
// the choice of counter for a chart in this project.
import { useEffect, useRef, useState } from 'react'
import { MAX_ROWS, MIGRATION_043, chartsOf, legendsOf, type ChartFrame } from '../_lib/charts'
import type { ChartLink, Counter } from '../_lib/markup-ops'

const sheetCls = 'absolute inset-x-0 bottom-0 z-30 pointer-events-auto max-h-[70%] overflow-y-auto bg-[#FAF7F4] rounded-t-2xl border-t border-stone-300 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] px-4 pt-1'
const small = 'shrink-0 h-9 px-3 rounded-lg border border-stone-300 bg-white text-[13px] text-stone-700 disabled:opacity-50'
const primary = 'h-10 px-4 rounded-xl bg-[#2E5339] text-white text-sm font-medium disabled:opacity-50'
const secondary = 'h-10 px-4 rounded-xl border border-stone-300 bg-white text-sm text-stone-700'
const inputCls = 'w-full px-3 py-2 border border-stone-200 rounded-lg text-base bg-white focus:outline-none focus:ring-2 focus:ring-stone-300'

function useEscape(onClose: () => void) {
  useEffect(() => {
    function esc(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
}

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  useEscape(onClose)
  return (
    <>
      <div data-chart-backdrop className="absolute inset-0 z-30 pointer-events-auto" onClick={onClose} />
      <div role="dialog" aria-label={label} className={sheetCls} style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 12px)' }}>
        <div className="mx-auto mt-1 mb-2 h-1 w-10 rounded-full bg-stone-300" aria-hidden />
        {children}
      </div>
    </>
  )
}

// What Claude Code or the recipe says about a frame: «Trenger deg» and the note.
function FrameNotes({ c }: { c: ChartFrame }) {
  return (
    <>
      {c.review && (
        <p data-chart-review className="text-xs text-amber-800 break-words">
          <span className="font-medium">Trenger deg:</span> {c.review}
        </p>
      )}
      {c.note && <p data-chart-note className="text-xs text-stone-600 break-words">{c.note}</p>}
    </>
  )
}

export function ChartsSheet({ frames, legendsEnabled, pdfSha, online, error, onOpen, onEdit, onDelete, onNew, onNewLegend, onClose }: {
  // Every frame of the recipe: the charts are listed under Diagrammer, the pieces of the
  // symbol key under Symbolforklaring.
  frames: ChartFrame[]
  // Migration 043 has run.
  legendsEnabled: boolean
  // Null while the PDF's checksum is still being worked out.
  pdfSha: string | null
  online: boolean
  error: string | null
  onOpen: (c: ChartFrame) => void
  onEdit: (c: ChartFrame) => void
  onDelete: (c: ChartFrame) => void
  onNew: () => void
  onNewLegend: () => void
  onClose: () => void
}) {
  const charts = chartsOf(frames)
  const legends = legendsOf(frames)
  return (
    <Sheet label="Diagrammer" onClose={onClose}>
      <p className="text-sm font-medium text-stone-800 mb-1">Diagrammer</p>
      {!online && <p className="text-xs text-stone-600 mb-2">Uten nett: diagrammer kan ikke markeres, endres eller slettes.</p>}
      {error && <p role="alert" className="text-xs text-red-700 mb-2 break-words">{error}</p>}
      {charts.length === 0 && <p className="text-sm text-stone-500 py-2">Ingen diagrammer markert i oppskriften ennå.</p>}
      <ul className="flex flex-col">
        {charts.map(c => {
          const other = pdfSha !== null && c.pdf_sha256 !== pdfSha
          return (
            <li key={c.id} data-chart-row={c.id} className="py-2 border-t border-stone-200 flex flex-col gap-1.5">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 min-w-0 truncate text-sm font-medium text-stone-800">{c.label}</span>
                <span className="shrink-0 text-xs text-stone-500 tabular-nums">Side {c.page} · {c.rows} rader</span>
              </div>
              <FrameNotes c={c} />
              {other ? (
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-xs text-amber-800">Markert i en annen versjon av PDF-en</span>
                  <button onClick={() => onEdit(c)} disabled={!online} className={small}>Marker på nytt</button>
                  <button onClick={() => onDelete(c)} disabled={!online} className={`${small} text-red-700`}>Slett</button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button onClick={() => onOpen(c)} disabled={pdfSha === null} className={small}>Åpne</button>
                  <button onClick={() => onEdit(c)} disabled={!online || pdfSha === null} className={small}>Endre</button>
                  <button onClick={() => onDelete(c)} disabled={!online} className={`${small} text-red-700`}>Slett</button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <button onClick={onNew} disabled={!online || pdfSha === null} className={`${primary} w-full mt-2`}>Marker nytt diagram</button>

      <section data-legend-section aria-label="Symbolforklaring" className="mt-5">
        <p className="text-sm font-medium text-stone-800 mb-1">Symbolforklaring</p>
        {!legendsEnabled ? (
          <p className="text-xs text-stone-600 py-1 break-words">{MIGRATION_043}</p>
        ) : (
          <>
            {legends.length === 0 && <p className="text-sm text-stone-500 py-2">Ingen symbolforklaring markert ennå.</p>}
            <ul className="flex flex-col">
              {legends.map(c => {
                const other = pdfSha !== null && c.pdf_sha256 !== pdfSha
                return (
                  <li key={c.id} data-legend-row={c.id} className="py-2 border-t border-stone-200 flex flex-col gap-1.5">
                    <div className="flex items-baseline gap-2">
                      <span className="flex-1 min-w-0 truncate text-sm font-medium text-stone-800">{c.label}</span>
                      <span className="shrink-0 text-xs text-stone-500 tabular-nums">Side {c.page}</span>
                    </div>
                    <FrameNotes c={c} />
                    <div className="flex items-center gap-2">
                      {other && <span className="flex-1 text-xs text-amber-800">Markert i en annen versjon av PDF-en</span>}
                      <button onClick={() => onEdit(c)} disabled={!online || pdfSha === null} className={small}>{other ? 'Marker på nytt' : 'Endre'}</button>
                      <button onClick={() => onDelete(c)} disabled={!online} className={`${small} text-red-700`}>Slett</button>
                    </div>
                  </li>
                )
              })}
            </ul>
            <button onClick={onNewLegend} disabled={!online || pdfSha === null} className={`${secondary} w-full mt-2`}>Marker symbolforklaring</button>
          </>
        )}
      </section>
    </Sheet>
  )
}

export function ChartEditPanel({ isNew, legend = false, label, rows, hasFrame, busy, error, finding, found, onFind, onLabel, onRows, onSave, onCancel, onHeight }: {
  isNew: boolean
  // A piece of the symbol key: no rows and no «Finn rutene», since it is no grid.
  legend?: boolean
  label: string
  rows: number
  hasFrame: boolean
  busy: boolean
  error: string | null
  // «Finn rutene» is looking; what it found last.
  finding: boolean
  found: { text: string; warn: boolean } | null
  onFind: () => void
  onLabel: (v: string) => void
  onRows: (n: number) => void
  onSave: () => void
  onCancel: () => void
  onHeight: (px: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [rowText, setRowText] = useState(String(rows))
  // − and + change rows from outside the field; followed during render, not in an effect.
  const [seenRows, setSeenRows] = useState(rows)
  if (rows !== seenRows) {
    setSeenRows(rows)
    setRowText(String(rows))
  }
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => onHeight(el.getBoundingClientRect().height))
    ro.observe(el)
    return () => { ro.disconnect(); onHeight(0) }
  }, [onHeight])
  const set = (n: number) => onRows(Math.min(MAX_ROWS, Math.max(1, n)))
  return (
    <div ref={ref} role="dialog" data-chart-edit-panel
      aria-label={legend ? (isNew ? 'Ny symbolforklaring' : 'Endre symbolforklaring') : isNew ? 'Nytt diagram' : 'Endre diagram'}
      className="absolute inset-x-0 bottom-0 z-30 pointer-events-auto bg-[#FAF7F4] rounded-t-2xl border-t border-stone-300 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] px-4 pt-3 flex flex-col gap-2.5"
      style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 12px)' }}>
      <p className="text-xs text-stone-600">
        {legend
          ? hasFrame
            ? 'Dra hvert hjørne til hjørnet av forklaringen, også på skrå. Zoom inn for å finjustere. Står forklaringen flere steder, marker hver bit for seg.'
            : 'Dra en ramme rundt symbolforklaringen med én finger. To fingre blar og zoomer.'
          : hasFrame
            ? 'Dra hvert hjørne til hjørnet av rutenettet, også på skrå. Zoom inn for å finjustere. Still radene til linjene ligger på rutelinjene.'
            : 'Dra en ramme rundt diagrammet med én finger. To fingre blar og zoomer.'}
      </p>
      <div className="flex items-center gap-2">
        <input aria-label="Navn" className={`${inputCls} flex-1 min-w-0`} value={label} onChange={e => onLabel(e.target.value)} />
        {!legend && <div className="shrink-0 flex items-center gap-1">
          <button type="button" aria-label="Færre rader" onClick={() => set(rows - 1)} className="w-10 h-10 rounded-lg border border-stone-300 bg-white text-xl leading-none">−</button>
          <input aria-label="Antall rader" inputMode="numeric" value={rowText}
            onChange={e => {
              setRowText(e.target.value)
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 1) set(n)
            }}
            onBlur={() => setRowText(String(rows))}
            className="w-14 h-10 text-center border border-stone-200 rounded-lg text-base bg-white tabular-nums" />
          <button type="button" aria-label="Flere rader" onClick={() => set(rows + 1)} className="w-10 h-10 rounded-lg border border-stone-300 bg-white text-xl leading-none">+</button>
        </div>}
      </div>
      {(finding || found) && (
        <p role="status" data-chart-find className={`text-sm ${found?.warn ? 'text-amber-800' : 'text-stone-700'}`}>
          {finding ? 'Leter etter rutene …' : found?.text}
        </p>
      )}
      {error && <p role="alert" className="text-xs text-red-700 break-words">{error}</p>}
      <div className="flex justify-end gap-2">
        {!legend && <button onClick={onFind} disabled={!hasFrame || finding} className={`${secondary} mr-auto`}>Finn rutene</button>}
        <button onClick={onCancel} className={secondary}>Avbryt</button>
        <button onClick={onSave} disabled={!hasFrame || !label.trim() || busy} className={primary}>{busy ? 'Lagrer …' : 'Lagre'}</button>
      </div>
    </div>
  )
}

export interface LinkChoice { counterId: string | 'new'; start: number; repeat: boolean; flat: boolean }

export function ChartLinkSheet({ chart, counters, link, onSave, onClose }: {
  chart: ChartFrame
  counters: Counter[]
  link: ChartLink | null
  onSave: (c: LinkChoice) => void
  onClose: () => void
}) {
  const lost = link !== null && !counters.some(c => c.id === link.counter_id)
  const [counterId, setCounterId] = useState<string>(() => (link && !lost ? link.counter_id : counters[0]?.id ?? 'new'))
  const valueOf = (id: string) => counters.find(c => c.id === id)?.value ?? 0
  const [start, setStart] = useState(() => String(link && !lost ? link.start : valueOf(counterId)))
  const [startTouched, setStartTouched] = useState(link !== null && !lost)
  const [repeat, setRepeat] = useState(link?.repeat ?? false)
  const [flat, setFlat] = useState(link?.flat ?? false)
  const startNum = Number(start)
  const valid = start.trim() !== '' && Number.isInteger(startNum) && startNum >= 0

  function pick(id: string) {
    setCounterId(id)
    if (!startTouched) setStart(String(valueOf(id)))
  }

  const seg = (on: boolean) => `flex-1 h-10 rounded-lg text-sm border ${on ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-700 border-stone-300'}`
  return (
    <Sheet label={`Koble ${chart.label} til en teller`} onClose={onClose}>
      <p className="text-sm font-medium text-stone-800">{chart.label}</p>
      {lost && <p role="alert" className="text-xs text-amber-800 mt-1">Telleren er slettet. Velg teller på nytt.</p>}
      <div className="flex flex-col gap-3 mt-3">
        <label className="flex flex-col gap-1 text-xs text-stone-500">
          Teller
          <select className={inputCls} value={counterId} onChange={e => pick(e.target.value)}>
            {counters.map(c => <option key={c.id} value={c.id}>{c.name || 'Bol'} (står på {c.value})</option>)}
            <option value="new">Ny teller «{chart.label}»</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-stone-500">
          Starter når telleren står på
          <input className={inputCls} inputMode="numeric" value={start}
            onChange={e => { setStart(e.target.value); setStartTouched(true) }} />
        </label>
        <div className="flex items-center justify-between gap-3">
          <span id="chart-repeat" className="text-sm text-stone-800">Gjenta diagrammet</span>
          <button role="switch" aria-checked={repeat} aria-labelledby="chart-repeat" onClick={() => setRepeat(r => !r)}
            className={`shrink-0 relative w-11 h-7 rounded-full transition-colors ${repeat ? 'bg-[#2E5339]' : 'bg-stone-300'}`}>
            <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${repeat ? 'translate-x-4' : ''}`} />
          </button>
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label="Strikkes">
          <button role="radio" aria-checked={!flat} onClick={() => setFlat(false)} className={seg(!flat)}>Rundstrikk</button>
          <button role="radio" aria-checked={flat} onClick={() => setFlat(true)} className={seg(flat)}>Frem og tilbake</button>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} className={secondary}>Avbryt</button>
          <button onClick={() => onSave({ counterId, start: startNum, repeat, flat })} disabled={!valid} className={primary}>Lagre</button>
        </div>
      </div>
    </Sheet>
  )
}
