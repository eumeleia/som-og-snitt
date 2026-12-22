'use client'

// The chart view: one chart in a full screen layer over the PDF, with its own zoom and pan
// (ZoomStage.tsx; the app must move the view itself after + and −), everything but the row
// being knitted darkened, and big − and + for the linked counter. «Symboler» shows the
// recipe's symbol key above the chart, with a zoom and pan of its own.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { chartPosition, type ChartPosition } from '../_lib/chart-rows'
import { BAND_AT, chartRegion, holdAt, initialView, keepBandVisible, legendPaneHeight, legendRegion, rowMiddle, stackTiles, viewAfterStep, clampView, type Layout, type View } from '../_lib/chart-view'
import { chartQuad, type ChartFrame, type FrameRect } from '../_lib/charts'
import { pathAttr, pointsAttr, rowHeight, rowQuad, type Quad } from '../_lib/chart-quad'
import type { ChartLink, Counter } from '../_lib/markup-ops'
import { useWakeLock } from './useWakeLock'
import { CHART_COLOR, DIM_OPACITY } from './ChartLayer'
import { ZoomStage, useBlockSafariZoom, useZoomStage, type Tile } from './ZoomStage'

const FULL: FrameRect = { x: 0, y: 0, w: 1, h: 1 }

const label = (c: Counter | undefined) => c?.name || 'Bol'

// Drawn over the chart, in the region's own px. On a row: all of the region darkened but a
// hole for the row, with no line or colour over the row itself. Done: the chart darkened.
// Before the start: only a thin frame.
export function ChartViewerOverlay({ quad, rows, pos, region, layout }: {
  quad: Quad; rows: number; pos: ChartPosition; region: FrameRect; layout: Layout
}) {
  const toY = (y: number) => ((y - region.y) / region.h) * layout.ch
  const toX = (x: number) => ((x - region.x) / region.w) * layout.cw
  const all = [{ x: region.x, y: region.y }, { x: region.x + region.w, y: region.y }, { x: region.x + region.w, y: region.y + region.h }, { x: region.x, y: region.y + region.h }]
  const dark = pos.kind === 'row' ? [all, rowQuad(quad, rows, pos.row)] : pos.kind === 'done' ? [quad] : null
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${layout.cw} ${layout.ch}`} preserveAspectRatio="none">
      {dark ? (
        <path data-viewer-dim d={pathAttr(dark, toX, toY)} fillRule="evenodd" fill="#000000" fillOpacity={DIM_OPACITY} />
      ) : (
        <polygon points={pointsAttr(quad, toX, toY)} fill="none" stroke={CHART_COLOR} strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  )
}

// The symbol key above the chart: its pieces one under the other, at the same size on the
// page, with a small fixed margin, its own zoom and pan, and never a row band.
function LegendPane({ doc, sizes, legends, height }: {
  doc: PDFDocumentProxy
  sizes: { width: number; height: number }[]
  legends: ChartFrame[]
  height: number
}) {
  const tiles = useMemo(() => legends.flatMap((c): Tile[] => {
    const size = sizes[c.page - 1]
    return size ? [{ page: c.page, size, region: legendRegion(chartQuad(c), size) }] : []
  }), [legends, sizes])
  const { ratio, rects } = useMemo(() => stackTiles(tiles.map(t => ({ region: t.region, page: t.size }))), [tiles])
  const [error, setError] = useState(false)
  const z = useZoomStage({
    ratio,
    viewKey: legends.map(c => c.id).join(','),
    // Fitted to the width, from the top when it is higher than the pane.
    initial: l => clampView({ scale: 1, tx: 0, ty: l.ch <= l.vh ? (l.vh - l.ch) / 2 : 0 }, l),
  })
  return (
    <div className="shrink-0 relative border-b border-stone-300 bg-stone-100" style={{ height }}>
      <ZoomStage z={z} doc={doc} tiles={tiles} rects={rects} attrs={{ 'data-legend-stage': '' }} className="absolute inset-0"
        onError={setError} />
      {error && <p role="alert" className="absolute inset-x-4 top-2 px-3 py-2 rounded-xl bg-red-700 text-white text-sm">Forklaringen kunne ikke vises. Lukk og prøv igjen.</p>}
    </div>
  )
}

export default function ChartViewer({ doc, sizes, chart, linked, counters, link, legends = [], legendOpen = false, onSymbols, onStep, onEditStart, onSwitch, onShowInPdf, onClose }: {
  doc: PDFDocumentProxy
  sizes: { width: number; height: number }[]
  chart: ChartFrame
  // Every chart linked in this project, for switching between them.
  linked: ChartFrame[]
  counters: Counter[]
  link: ChartLink
  // The pieces of the symbol key marked in this version of the PDF, in order.
  legends?: ChartFrame[]
  legendOpen?: boolean
  // «Symboler»; left out before migration 043.
  onSymbols?: () => void
  onStep: (counterId: string, delta: number) => void
  onEditStart: () => void
  onSwitch: (chartId: string) => void
  onShowInPdf: () => void
  onClose: () => void
}) {
  const wakeLock = useWakeLock(true)
  const [error, setError] = useState(false)

  const page = sizes[chart.page - 1]
  const quad = useMemo(() => chartQuad(chart), [chart])
  const region = useMemo(() => chartRegion(quad, chart.rows, page ?? { width: 1, height: 1 }), [quad, chart.rows, page])
  const tiles = useMemo((): Tile[] => (page ? [{ page: chart.page, size: page, region }] : []), [chart.page, page, region])
  const ratio = page ? (region.h * page.height) / (region.w * page.width) : 1
  const counter = counters.find(c => c.id === link.counter_id)
  const pos = chartPosition(link, counter?.value, chart.rows)
  // The band's content y where it is held still: see holdAt.
  const bandY = (row: number, l: Layout, v: View) =>
    rowMiddle(quad, chart.rows, row, holdAt(link.flat, l, v, quad, chart.rows, row, region), region, l)

  // A new chart or a new width (the phone turned) starts fitted again. The key opening or
  // closing above only changes the height: the zoom and the place sideways stay, and the band
  // moves only as much as it takes to show.
  const z = useZoomStage({
    ratio,
    viewKey: chart.id,
    initial: l => initialView(l, pos.kind === 'row' ? bandY(pos.row, l, { scale: 1, tx: 0, ty: 0 }) : null),
    onHeight: (v, l) => {
      if (pos.kind !== 'row') return clampView(v, l)
      const y = bandY(pos.row, l, v)
      const half = ((rowHeight(quad, chart.rows) / region.h) * l.ch) / 2
      return keepBandVisible(v, l, y - half, y + half)
    },
  })
  const { layout, view, setView, settleSoon } = z

  const rootRef = useRef<HTMLDivElement>(null)
  useBlockSafariZoom(rootRef)

  // The room under the bars, for the key's share of it.
  const areaRef = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const showLegend = legendOpen && legends.length > 0
  const legendRatio = useMemo(() => stackTiles(legends.flatMap(c => {
    const size = sizes[c.page - 1]
    return size ? [{ region: legendRegion(chartQuad(c), size), page: size }] : []
  })).ratio, [legends, sizes])
  const legendHeight = showLegend && area ? legendPaneHeight(area.w, area.h, legendRatio) : 0

  // ---- + and − ----
  function step(delta: number) {
    if (!counter) return
    const next = Math.max(0, counter.value + delta)
    if (next === counter.value) return
    const to = chartPosition(link, next, chart.rows)
    if (layout && view && to.kind === 'row') {
      // The band's height on screen now; where a band appears for the first time, a little
      // below the middle.
      const screenY = pos.kind === 'row' ? bandY(pos.row, layout, view) * view.scale + view.ty : layout.vh * BAND_AT
      setView(v => viewAfterStep(v, layout, (screenY - v.ty) / v.scale, bandY(to.row, layout, v), link.flat))
      settleSoon()
    }
    onStep(counter.id, delta)
  }

  const status = pos.kind === 'row' ? `Rad ${pos.row} av ${pos.rows}`
    : pos.kind === 'before' ? `Starter når ${label(counter)} står på ${pos.startsAt}`
    : pos.kind === 'done' ? 'Ferdig' : 'Velg teller på nytt'
  const btn = 'h-10 px-3 rounded-xl border border-stone-300 bg-white text-sm text-stone-800 shrink-0'
  const big = 'flex-1 max-w-[9rem] h-16 rounded-2xl bg-[#2E5339] text-white text-3xl font-medium disabled:opacity-40 active:bg-[#24432D]'

  return (
    // manipulation: a quick second tap on + is not taken as a double tap to zoom.
    <div ref={rootRef} role="dialog" aria-label={`Diagram: ${chart.label}`} data-chart-viewer
      className="absolute inset-0 z-[28] pointer-events-auto flex flex-col bg-stone-200 select-none"
      style={{ touchAction: 'manipulation' }}>
      <div className="shrink-0 bg-[#FAF7F4] border-b border-stone-300 px-3 pb-2 flex flex-col gap-2"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
        <div className="flex items-center gap-2">
          <button onClick={onClose} aria-label="Lukk diagrammet"
            className="shrink-0 w-10 h-10 rounded-full border border-stone-300 bg-white text-stone-700 flex items-center justify-center">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          {linked.length > 1 ? (
            <div className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto" role="tablist" aria-label="Diagrammer">
              {linked.map(c => (
                <button key={c.id} role="tab" aria-selected={c.id === chart.id} onClick={() => onSwitch(c.id)}
                  className={`shrink-0 h-9 px-3 rounded-full text-sm border ${c.id === chart.id ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-700 border-stone-300'}`}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : <p className="flex-1 min-w-0 truncate text-sm font-medium text-stone-800">{chart.label}</p>}
          {onSymbols && (
            <button onClick={onSymbols} aria-pressed={showLegend} data-chart-symbols
              className={`h-10 px-3 rounded-xl border text-sm shrink-0 ${showLegend ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-800 border-stone-300'}`}>Symboler</button>
          )}
          <button onClick={onShowInPdf} className={btn}>Vis i oppskriften</button>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onEditStart} data-chart-status className="flex-1 min-w-0 text-left">
            <span className="text-base font-semibold text-stone-900 tabular-nums">{status}</span>
            {pos.kind === 'row' && pos.pass > 1 && <span className="ml-2 text-sm text-stone-600">{pos.pass}. gang</span>}
            <span className="block text-xs text-stone-500 underline">Rett start</span>
          </button>
          {wakeLock === false && <span className="shrink-0 px-2 py-0.5 rounded-full bg-stone-700 text-white text-[11px]">skjermlås av</span>}
        </div>
      </div>

      <div ref={areaRef} className="relative flex-1 min-h-0 flex flex-col">
        {showLegend && <LegendPane doc={doc} sizes={sizes} legends={legends} height={legendHeight} />}
        <ZoomStage z={z} doc={doc} tiles={tiles} rects={[FULL]} attrs={{ 'data-chart-stage': '' }} className="relative flex-1 min-h-0"
          onError={setError}>
          {layout && <ChartViewerOverlay quad={quad} rows={chart.rows} pos={pos} region={region} layout={layout} />}
        </ZoomStage>
        {error && <p role="alert" className="absolute inset-x-4 bottom-4 px-3 py-2 rounded-xl bg-red-700 text-white text-sm">Diagrammet kunne ikke vises. Lukk og prøv igjen.</p>}
      </div>

      <div className="shrink-0 bg-[#FAF7F4] border-t border-stone-300 px-4 pt-3 flex items-center justify-center gap-4"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 12px)' }}>
        <button onClick={() => step(-1)} disabled={!counter || counter.value === 0} aria-label={`${label(counter)} minus én`} className={big}>−</button>
        <div className="min-w-[5rem] text-center">
          <p className="text-xs text-stone-500 truncate">{counter ? label(counter) : 'Ingen teller'}</p>
          <p data-chart-counter className="text-2xl font-semibold text-stone-900 tabular-nums">{counter?.value ?? '–'}</p>
        </div>
        <button onClick={() => step(1)} disabled={!counter} aria-label={`${label(counter)} pluss én`} className={big}>+</button>
      </div>
    </div>
  )
}
