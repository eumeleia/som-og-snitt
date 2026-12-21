'use client'

// The chart view: one chart in a full screen layer over the PDF, with its own zoom and pan
// (Safari's would move the whole page, and the app must move the view itself after + and −),
// the band on the row being knitted and big − and + for the linked counter. Drawn with
// pdf.js within what the page canvases leave of the canvas budget (usePdfRendering.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { chartPosition, type Edge } from '../_lib/chart-rows'
import { BAND_AT, chartRegion, holdAt, initialView, layoutFor, panBy, rowMiddle, viewAfterStep, visibleRegion, zoomAt, type Layout, type View } from '../_lib/chart-view'
import { chartQuad, type ChartFrame, type FrameRect } from '../_lib/charts'
import { belowQuad, pointsAttr, rowQuad } from '../_lib/chart-quad'
import type { ChartLink, Counter } from '../_lib/markup-ops'
import { CANVAS_BUDGET, DETAIL_MAX, DPR_CAP, cappedScale, growRect, pageCanvasPixels } from './usePdfRendering'
import { useWakeLock } from './useWakeLock'
import { CHART_COLOR } from './ChartLayer'

const TAG = '[strikk-chart] render'
// The whole region is drawn this many times sharper than fitted to the width, so a first
// zoom is sharp at once; past that a sharp canvas of the part on screen is drawn.
const BASE_HEADROOM = 2
const SETTLE_MS = 200
const DETAIL_MARGIN = 0.15
const MIN_PX = 100_000

interface Drawn { canvas: HTMLCanvasElement; scale: number; rect: FrameRect }

function free(c: HTMLCanvasElement) {
  // Zeroing the size is what makes Safari give the backing memory back.
  c.width = 0
  c.height = 0
  c.remove()
}

// rect: page fractions. scale: device px per PDF point.
async function draw(doc: PDFDocumentProxy, num: number, size: { width: number; height: number }, rect: FrameRect, scale: number,
  onTask: (t: RenderTask) => void): Promise<HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(rect.w * size.width * scale))
  canvas.height = Math.max(1, Math.round(rect.h * size.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) { free(canvas); return null }
  try {
    const page = await doc.getPage(num)
    const viewport = page.getViewport({ scale, offsetX: -rect.x * size.width * scale, offsetY: -rect.y * size.height * scale })
    const task = page.render({ canvas, canvasContext: ctx, viewport })
    onTask(task)
    await task.promise
    return canvas
  } catch (err) {
    free(canvas)
    if ((err as { name?: string })?.name !== 'RenderingCancelledException') console.error(TAG, num, err)
    return null
  }
}

const label = (c: Counter | undefined) => c?.name || 'Bol'

export default function ChartViewer({ doc, sizes, chart, linked, counters, link, onStep, onEditStart, onSwitch, onShowInPdf, onClose }: {
  doc: PDFDocumentProxy
  sizes: { width: number; height: number }[]
  chart: ChartFrame
  // Every chart linked in this project, for switching between them.
  linked: ChartFrame[]
  counters: Counter[]
  link: ChartLink
  onStep: (counterId: string, delta: number) => void
  onEditStart: () => void
  onSwitch: (chartId: string) => void
  onShowInPdf: () => void
  onClose: () => void
}) {
  const wakeLock = useWakeLock(true)
  const stageRef = useRef<HTMLDivElement>(null)
  const baseSlot = useRef<HTMLDivElement>(null)
  const detailSlot = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<{ w: number; h: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const page = sizes[chart.page - 1]
  const frame = useMemo(() => ({ x: chart.x, y: chart.y, w: chart.w, h: chart.h }), [chart.x, chart.y, chart.w, chart.h])
  const region = useMemo(() => chartRegion(frame), [frame])
  const layout: Layout | null = stage && page ? layoutFor(stage.w, stage.h, region, page) : null
  const counter = counters.find(c => c.id === link.counter_id)
  const pos = chartPosition(link, counter?.value, chart.rows)
  const quad = useMemo(() => chartQuad(chart), [chart])
  // The band's content y where it is held still: see holdAt.
  const bandY = (row: number, edge: Edge, l: Layout, scale: number) =>
    rowMiddle(quad, chart.rows, row, holdAt(edge, l, scale), region, l)

  // A new chart or a new stage size (the phone turned) starts fitted again.
  const viewKey = layout ? `${chart.id}|${layout.vw}|${layout.vh}` : ''
  const [viewState, setViewState] = useState<{ key: string; view: View } | null>(null)
  if (layout && viewState?.key !== viewKey) {
    setViewState({ key: viewKey, view: initialView(layout, pos.kind === 'row' ? bandY(pos.row, pos.edge, layout, 1) : null) })
  }
  const view = viewState?.key === viewKey ? viewState.view : null
  const setView = (f: (v: View) => View) => setViewState(s => (s ? { key: s.key, view: f(s.view) } : s))
  // The view the sharp canvas is drawn for, once the fingers have been still a moment.
  const [settled, setSettled] = useState<View | null>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestView = useRef(view)
  useLayoutEffect(() => { latestView.current = view })
  function settleSoon() {
    if (settleTimer.current) clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(() => setSettled(latestView.current), SETTLE_MS)
  }
  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current) }, [])

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ---- Drawing ----
  const base = useRef<Drawn | null>(null)
  const detail = useRef<Drawn | null>(null)
  const cw = layout?.cw ?? 0
  useEffect(() => {
    if (!cw || !page) return
    let cancelled = false
    let task: RenderTask | null = null
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP)
    const target = (cw / (region.w * page.width)) * dpr * BASE_HEADROOM
    const room = Math.min(DETAIL_MAX, CANVAS_BUDGET - pageCanvasPixels())
    const scale = cappedScale(target, page, region, room)
    void (room < MIN_PX ? Promise.resolve(null) : draw(doc, chart.page, page, region, scale, t => { task = t })).then(canvas => {
      if (cancelled) { if (canvas) free(canvas); return }
      if (!canvas) { setError('Diagrammet kunne ikke vises. Lukk og prøv igjen.'); return }
      if (!baseSlot.current) { free(canvas); return }
      canvas.className = 'absolute inset-0 block w-full h-full'
      baseSlot.current.replaceChildren(canvas)
      if (base.current) free(base.current.canvas)
      base.current = { canvas, scale, rect: region }
      setError(null)
    })
    return () => { cancelled = true; task?.cancel() }
  }, [doc, chart.page, page, region, cw])

  useEffect(() => {
    if (!settled || !layout || !page || !base.current) return
    let cancelled = false
    let task: RenderTask | null = null
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP)
    const wanted = (layout.cw / (region.w * page.width)) * dpr * settled.scale
    const dropDetail = () => { if (detail.current) { free(detail.current.canvas); detail.current = null } }
    if (wanted <= base.current.scale * 1.2) { dropDetail(); return }
    const vis = growRect(visibleRegion(settled, layout), DETAIL_MARGIN)
    if (vis.w <= 0 || vis.h <= 0) return
    const rect = { x: region.x + vis.x * region.w, y: region.y + vis.y * region.h, w: vis.w * region.w, h: vis.h * region.h }
    const basePx = base.current.canvas.width * base.current.canvas.height
    const room = Math.min(DETAIL_MAX, CANVAS_BUDGET - pageCanvasPixels() - basePx)
    if (room < MIN_PX) return
    const scale = cappedScale(wanted, page, rect, room)
    void draw(doc, chart.page, page, rect, scale, t => { task = t }).then(canvas => {
      if (!canvas) return
      if (cancelled || !detailSlot.current) { free(canvas); return }
      canvas.className = 'absolute block'
      canvas.style.left = `${vis.x * 100}%`
      canvas.style.top = `${vis.y * 100}%`
      canvas.style.width = `${vis.w * 100}%`
      canvas.style.height = `${vis.h * 100}%`
      detailSlot.current.replaceChildren(canvas)
      if (detail.current) free(detail.current.canvas)
      detail.current = { canvas, scale, rect }
    })
    return () => { cancelled = true; task?.cancel() }
    // The layout is read for the settled view; a new layout comes with a new settled view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, doc, chart.page, page, region])

  // Another chart: its canvases are drawn anew.
  useEffect(() => () => {
    if (base.current) free(base.current.canvas)
    if (detail.current) free(detail.current.canvas)
    base.current = null
    detail.current = null
  }, [chart.id])

  // ---- Gestures: one finger pans, two zoom around their middle ----
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; cx: number; cy: number } | null>(null)

  function local(e: { clientX: number; clientY: number }) {
    const el = stageRef.current!
    const r = el.getBoundingClientRect()
    // Inside the layer that undoes Safari's zoom, client px and the layer's px can differ.
    const k = r.width ? el.clientWidth / r.width : 1
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }
  }

  function pinchState() {
    const [a, b] = [...pointers.current.values()]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    pointers.current.set(e.pointerId, local(e))
    pinch.current = pointers.current.size === 2 ? pinchState() : null
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId)
    if (!prev || !layout) return
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 1) {
      setView(v => panBy(v, p.x - prev.x, p.y - prev.y, layout))
    } else if (pointers.current.size === 2 && pinch.current) {
      const now = pinchState()
      const before = pinch.current
      pinch.current = now
      setView(v => zoomAt(panBy(v, now.cx - before.cx, now.cy - before.cy, layout), before.dist ? now.dist / before.dist : 1, now.cx, now.cy, layout))
    }
    settleSoon()
  }

  function onPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId)
    pinch.current = pointers.current.size === 2 ? pinchState() : null
    settleSoon()
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!layout) return
    const p = local(e)
    if (e.ctrlKey) setView(v => zoomAt(v, Math.exp(-e.deltaY * 0.01), p.x, p.y, layout))
    else setView(v => panBy(v, -e.deltaX, -e.deltaY, layout))
    settleSoon()
  }

  // Safari's own pinch would zoom the whole page; touch-action alone has not always stopped it.
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const stop = (e: Event) => e.preventDefault()
    const touch = (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault() }
    el.addEventListener('gesturestart', stop)
    el.addEventListener('gesturechange', stop)
    el.addEventListener('touchmove', touch, { passive: false })
    return () => {
      el.removeEventListener('gesturestart', stop)
      el.removeEventListener('gesturechange', stop)
      el.removeEventListener('touchmove', touch)
    }
  }, [])

  // ---- + and − ----
  function step(delta: number) {
    if (!counter) return
    const next = Math.max(0, counter.value + delta)
    if (next === counter.value) return
    const to = chartPosition(link, next, chart.rows)
    if (layout && view && to.kind === 'row') {
      // The band's height on screen now; where a band appears for the first time, a little
      // below the middle.
      const screenY = pos.kind === 'row' ? bandY(pos.row, pos.edge, layout, view.scale) * view.scale + view.ty : layout.vh * BAND_AT
      setView(v => viewAfterStep(v, layout, (screenY - v.ty) / v.scale, bandY(to.row, to.edge, layout, v.scale), to.edge))
      settleSoon()
    }
    onStep(counter.id, delta)
  }

  // ---- Drawn over the chart, in the region's own px ----
  const overlay = layout && (() => {
    const toY = (y: number) => ((y - region.y) / region.h) * layout.ch
    const toX = (x: number) => ((x - region.x) / region.w) * layout.cw
    const band = pos.kind === 'row' ? rowQuad(quad, chart.rows, pos.row) : null
    const knitted = pos.kind === 'done' ? quad : pos.kind === 'row' ? belowQuad(quad, chart.rows, pos.row) : null
    return (
      <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${layout.cw} ${layout.ch}`} preserveAspectRatio="none">
        {knitted && <polygon data-viewer-knitted points={pointsAttr(knitted, toX, toY)} fill="#FFFFFF" fillOpacity={0.6} />}
        <polygon points={pointsAttr(quad, toX, toY)} fill="none" stroke={CHART_COLOR} strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {band && (
          <polygon data-viewer-band points={pointsAttr(band, toX, toY)} strokeLinejoin="round"
            fill={CHART_COLOR} fillOpacity={0.1} stroke={CHART_COLOR} strokeWidth={3} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    )
  })()

  const status = pos.kind === 'row' ? `Rad ${pos.row} av ${pos.rows}`
    : pos.kind === 'before' ? `Starter når ${label(counter)} står på ${pos.startsAt}`
    : pos.kind === 'done' ? 'Ferdig' : 'Velg teller på nytt'
  const btn = 'h-10 px-3 rounded-xl border border-stone-300 bg-white text-sm text-stone-800 shrink-0'
  const big = 'flex-1 max-w-[9rem] h-16 rounded-2xl bg-[#2E5339] text-white text-3xl font-medium disabled:opacity-40 active:bg-[#24432D]'

  return (
    <div role="dialog" aria-label={`Diagram: ${chart.label}`} data-chart-viewer
      className="absolute inset-0 z-[28] pointer-events-auto flex flex-col bg-stone-200 select-none">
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

      <div ref={stageRef} data-chart-stage className="relative flex-1 min-h-0 overflow-hidden"
        style={{ touchAction: 'none' }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
        onWheel={onWheel}>
        {layout && view && (
          <div data-chart-content className="absolute left-0 top-0 bg-white shadow"
            style={{ width: layout.cw, height: layout.ch, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, transformOrigin: '0 0' }}>
            <div ref={baseSlot} className="absolute inset-0" />
            <div ref={detailSlot} className="absolute inset-0" />
            {overlay}
          </div>
        )}
        {error && <p role="alert" className="absolute inset-x-4 top-4 px-3 py-2 rounded-xl bg-red-700 text-white text-sm">{error}</p>}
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
