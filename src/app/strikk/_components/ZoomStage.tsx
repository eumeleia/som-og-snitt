'use client'

// Zoom and pan of parts of PDF pages, shared by the chart and the symbol key in the chart
// view: its own zoom and pan (Safari's would move the whole page), one finger pans and two
// zoom around their middle, the parts drawn with pdf.js sharper than fitted to the width and,
// once the fingers have been still a moment, a sharp canvas of what is on screen. Every
// canvas counts against one budget with the page canvases (usePdfRendering.ts).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { drawRegion as draw, freeCanvas as free } from './pdfRegion'
import { clampView, layoutForRatio, panBy, visibleRegion, zoomAt, type Layout, type View } from '../_lib/chart-view'
import type { FrameRect } from '../_lib/charts'
import { CANVAS_BUDGET, DETAIL_MAX, DPR_CAP, cappedScale, growRect, pageCanvasPixels } from './usePdfRendering'

// The whole part is drawn this many times sharper than fitted to the width, so a first zoom
// is sharp at once; past that a sharp canvas of the part on screen is drawn.
const BASE_HEADROOM = 2
const SETTLE_MS = 200
const DETAIL_MARGIN = 0.15
const MIN_PX = 100_000

// A part of a PDF page: page number, the page's size in points, and the part (page fractions).
export interface Tile { page: number; size: { width: number; height: number }; region: FrameRect }

// What the canvases of every mounted tile hold, so the chart and the key share the budget.
const tileUsage = new Map<object, number>()
const otherTilePixels = (own: object) => {
  let total = 0
  for (const [k, px] of tileUsage) if (k !== own) total += px
  return total
}

export function useZoomStage({ ratio, viewKey, initial, onHeight }: {
  // The content's height per width; scale 1 fits the width.
  ratio: number
  // A new key, width or ratio starts fitted again (another chart, the phone turned).
  viewKey: string
  initial: (l: Layout) => View
  // Only the stage's height changed (the key opened or closed): the view to keep.
  onHeight?: (v: View, l: Layout) => View
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const layout: Layout | null = stage && stage.w > 0 && stage.h > 0 ? layoutForRatio(stage.w, stage.h, ratio) : null
  const key = layout ? `${viewKey}|${layout.vw}|${ratio}` : ''
  const [viewState, setViewState] = useState<{ key: string; vh: number; view: View } | null>(null)
  if (layout && viewState?.key !== key) {
    setViewState({ key, vh: layout.vh, view: initial(layout) })
  } else if (layout && viewState && viewState.vh !== layout.vh) {
    setViewState({ key, vh: layout.vh, view: onHeight ? onHeight(viewState.view, layout) : clampView(viewState.view, layout) })
  }
  const view = viewState?.key === key ? viewState.view : null
  const setView = (f: (v: View) => View) => setViewState(s => (s ? { ...s, view: f(s.view) } : s))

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
  // Another height shows more or less of the content: draw it sharp again.
  const vh = layout?.vh
  useEffect(() => { if (vh) settleSoon() }, [vh])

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

  const handlers = {
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
      pointers.current.set(e.pointerId, local(e))
      pinch.current = pointers.current.size === 2 ? pinchState() : null
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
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
    },
    onPointerUp(e: React.PointerEvent<HTMLDivElement>) { handlers.onPointerCancel(e) },
    onPointerCancel(e: React.PointerEvent<HTMLDivElement>) {
      pointers.current.delete(e.pointerId)
      pinch.current = pointers.current.size === 2 ? pinchState() : null
      settleSoon()
    },
    onWheel(e: React.WheelEvent<HTMLDivElement>) {
      if (!layout) return
      const p = local(e)
      if (e.ctrlKey) setView(v => zoomAt(v, Math.exp(-e.deltaY * 0.01), p.x, p.y, layout))
      else setView(v => panBy(v, -e.deltaX, -e.deltaY, layout))
      settleSoon()
    },
  }

  return { stageRef, layout, view, setView, settled, settleSoon, handlers }
}

export type ZoomStageState = ReturnType<typeof useZoomStage>

// Safari's own pinch would zoom the whole page under the layer, which then follows a frame
// late and lets the PDF show along an edge; touch-action alone has not always stopped it.
// On the whole view, so a pinch that starts on a bar is stopped too.
export function useBlockSafariZoom(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current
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
  }, [ref])
}

// The stage: the tiles at rects (fractions of the content), and over them what the caller
// draws (the chart's darkening). attrs: data attributes for the stage element; className
// places it, including its position (relative or absolute).
export function ZoomStage({ z, doc, tiles, rects, attrs, className, onError, children }: {
  z: ZoomStageState
  doc: PDFDocumentProxy
  tiles: Tile[]
  rects: FrameRect[]
  attrs: Record<string, string>
  className: string
  onError: (failed: boolean) => void
  children?: React.ReactNode
}) {
  const { stageRef, layout, view, settled, handlers } = z
  return (
    <div ref={stageRef} {...attrs} className={`overflow-hidden ${className}`}
      style={{ touchAction: 'none' }} {...handlers}>
      {layout && view && (
        <div data-zoom-content className="absolute left-0 top-0"
          style={{ width: layout.cw, height: layout.ch, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, transformOrigin: '0 0' }}>
          {tiles.map((t, i) => rects[i] && (
            <TileCanvas key={`${t.page}|${t.region.x}|${t.region.y}|${t.region.w}|${t.region.h}`} doc={doc} tile={t} rect={rects[i]}
              layout={layout} settled={settled} onError={onError} />
          ))}
          {children}
        </div>
      )}
    </div>
  )
}

interface Drawn { canvas: HTMLCanvasElement; scale: number }

function TileCanvas({ doc, tile, rect, layout, settled, onError }: {
  doc: PDFDocumentProxy
  tile: Tile
  rect: FrameRect
  layout: Layout
  settled: View | null
  onError: (failed: boolean) => void
}) {
  const baseSlot = useRef<HTMLDivElement>(null)
  const detailSlot = useRef<HTMLDivElement>(null)
  const base = useRef<Drawn | null>(null)
  const detail = useRef<Drawn | null>(null)
  const [token] = useState(() => ({}))
  const { page, size, region } = tile
  // The tile's width on screen at scale 1, CSS px.
  const tw = layout.cw * rect.w
  const count = () => tileUsage.set(token, (base.current ? base.current.canvas.width * base.current.canvas.height : 0)
    + (detail.current ? detail.current.canvas.width * detail.current.canvas.height : 0))

  useEffect(() => {
    if (!tw) return
    let cancelled = false
    let task: RenderTask | null = null
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP)
    const target = (tw / (region.w * size.width)) * dpr * BASE_HEADROOM
    const room = Math.min(DETAIL_MAX, CANVAS_BUDGET - pageCanvasPixels() - otherTilePixels(token))
    const scale = cappedScale(target, size, region, room)
    void (room < MIN_PX ? Promise.resolve(null) : draw(doc, page, size, region, scale, t => { task = t })).then(canvas => {
      if (cancelled) { if (canvas) free(canvas); return }
      if (!canvas) { onError(true); return }
      if (!baseSlot.current) { free(canvas); return }
      canvas.className = 'absolute inset-0 block w-full h-full'
      baseSlot.current.replaceChildren(canvas)
      if (base.current) free(base.current.canvas)
      base.current = { canvas, scale }
      count()
      onError(false)
    })
    return () => { cancelled = true; task?.cancel() }
    // onError is the caller's setter; a new one draws nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, page, size, region, tw])

  useEffect(() => {
    if (!settled || !base.current) return
    let cancelled = false
    let task: RenderTask | null = null
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP)
    const wanted = (tw / (region.w * size.width)) * dpr * settled.scale
    const dropDetail = () => { if (detail.current) { free(detail.current.canvas); detail.current = null; count() } }
    if (wanted <= base.current.scale * 1.2) { dropDetail(); return }
    // What is on screen, as fractions of this tile.
    const seen = visibleRegion(settled, layout)
    const x0 = Math.max(seen.x, rect.x), x1 = Math.min(seen.x + seen.w, rect.x + rect.w)
    const y0 = Math.max(seen.y, rect.y), y1 = Math.min(seen.y + seen.h, rect.y + rect.h)
    if (x1 <= x0 || y1 <= y0) { dropDetail(); return }
    const vis = growRect({ x: (x0 - rect.x) / rect.w, y: (y0 - rect.y) / rect.h, w: (x1 - x0) / rect.w, h: (y1 - y0) / rect.h }, DETAIL_MARGIN)
    if (vis.w <= 0 || vis.h <= 0) return
    const part = { x: region.x + vis.x * region.w, y: region.y + vis.y * region.h, w: vis.w * region.w, h: vis.h * region.h }
    const basePx = base.current.canvas.width * base.current.canvas.height
    const room = Math.min(DETAIL_MAX, CANVAS_BUDGET - pageCanvasPixels() - otherTilePixels(token) - basePx)
    if (room < MIN_PX) return
    const scale = cappedScale(wanted, size, part, room)
    void draw(doc, page, size, part, scale, t => { task = t }).then(canvas => {
      if (!canvas) return
      if (cancelled || !detailSlot.current) { free(canvas); return }
      canvas.className = 'absolute block'
      canvas.style.left = `${vis.x * 100}%`
      canvas.style.top = `${vis.y * 100}%`
      canvas.style.width = `${vis.w * 100}%`
      canvas.style.height = `${vis.h * 100}%`
      detailSlot.current.replaceChildren(canvas)
      if (detail.current) free(detail.current.canvas)
      detail.current = { canvas, scale }
      count()
    })
    return () => { cancelled = true; task?.cancel() }
    // The layout is read for the settled view; a new layout comes with a new settled view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, doc, page, size, region])

  useEffect(() => () => {
    if (base.current) free(base.current.canvas)
    if (detail.current) free(detail.current.canvas)
    base.current = null
    detail.current = null
    tileUsage.delete(token)
  }, [token])

  return (
    <div data-zoom-tile className="absolute bg-white shadow"
      style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }}>
      <div ref={baseSlot} className="absolute inset-0" />
      <div ref={detailSlot} className="absolute inset-0" />
    </div>
  )
}
