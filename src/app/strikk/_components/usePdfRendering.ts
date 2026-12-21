'use client'

// Canvas rendering for the stacked PDF pages, shared by the recipe reader (PdfViewer)
// and the project view (PdfPages). Each page has a base canvas at its on-screen size.
// When pinch-zoomed, the part of a page inside the visual viewport also gets a detail
// canvas at the zoomed resolution, laid over the base canvas. A whole page at 3× zoom
// on a 3× iPhone would need ~17 MP, more than Safari draws, so only the visible part
// is rendered sharp. The old canvas stays, CSS-scaled, until its replacement is ready.

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

export const DPR_CAP = 3
// Safari on iPhone stops drawing canvases somewhere above this in total, so all canvases
// together stay under it; base canvases of pages off screen are freed first. The chart view
// (ChartViewer) draws within what the pages leave of it.
export const CANVAS_BUDGET = 12_000_000
const BASE_MAX = 4_000_000
export const DETAIL_MAX = 6_000_000
// A new render only when the wanted resolution is more than this far from the current.
const RERENDER_RATIO = 0.2
// The detail canvas reaches this far (share of the visible size) past each edge, so a
// short pan stays sharp without a new render.
const DETAIL_MARGIN = 0.15
const ZOOMED = 1.05
// Pages are rendered once they come within one screen height, and released once they
// are more than three away. The gap stops pages from flickering in and out at the edge.
const NEAR_MARGIN = '100% 0px'
const FAR_MARGIN = '300% 0px'
const SETTLE_MS = 200

export interface PageRect { x: number; y: number; w: number; h: number }

// wantPx is set when the budget made the canvas smaller than asked: the full size in
// pixels, drawn as soon as it fits.
interface Layer { canvas: HTMLCanvasElement; target: number; rect: PageRect; wantPx?: number }
interface Job { kind: 'base' | 'detail'; num: number; target: number; scale: number; rect: PageRect }

const FULL: PageRect = { x: 0, y: 0, w: 1, h: 1 }

// The part of the element inside the visual viewport, as fractions of the element.
export function visibleRect(el: Element): PageRect | null {
  const r = el.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return null
  const vv = window.visualViewport
  const vl = vv?.offsetLeft ?? 0
  const vt = vv?.offsetTop ?? 0
  const vw = vv?.width ?? window.innerWidth
  const vh = vv?.height ?? window.innerHeight
  const l = Math.max(r.left, vl)
  const t = Math.max(r.top, vt)
  const rr = Math.min(r.right, vl + vw)
  const b = Math.min(r.bottom, vt + vh)
  if (rr <= l || b <= t) return null
  return { x: (l - r.left) / r.width, y: (t - r.top) / r.height, w: (rr - l) / r.width, h: (b - t) / r.height }
}

export function coversRect(a: PageRect, b: PageRect): boolean {
  const e = 1e-3
  return a.x <= b.x + e && a.y <= b.y + e && a.x + a.w >= b.x + b.w - e && a.y + a.h >= b.y + b.h - e
}

export function growRect(r: PageRect, m: number): PageRect {
  const x = Math.max(0, r.x - r.w * m)
  const y = Math.max(0, r.y - r.h * m)
  return { x, y, w: Math.min(1, r.x + r.w * (1 + m)) - x, h: Math.min(1, r.y + r.h * (1 + m)) - y }
}

// Device pixels per PDF point for a canvas covering `rect` of a page of `size` points,
// capped so the canvas stays within `max` pixels.
export function cappedScale(scale: number, size: { width: number; height: number }, rect: PageRect, max: number): number {
  const px = rect.w * size.width * rect.h * size.height * scale * scale
  return px > max ? scale * Math.sqrt(max / px) : scale
}

// What the page canvases of every mounted reader hold now, in pixels.
const pageUsage = new Set<() => number>()
export function pageCanvasPixels(): number {
  let total = 0
  for (const used of pageUsage) total += used()
  return total
}

export function usePdfRendering(
  doc: PDFDocumentProxy,
  sizes: { width: number; height: number }[],
  pageEls: RefObject<Map<number, HTMLDivElement>>,
  containerRef: RefObject<HTMLDivElement | null>,
  logTag: string,
  // Told whether a page's base canvas was drawn or failed, so a blank page can be explained.
  // Held in a ref, so a new function does not restart the rendering.
  onBaseRender?: (num: number, ok: boolean) => void,
  // While the chart view covers the pages: nothing new is drawn and the sharp detail
  // canvases are freed, so the chart view has room. The base canvases stay, so the pages are
  // there at once when it closes.
  paused = false,
) {
  const onBaseRenderRef = useRef(onBaseRender)
  useLayoutEffect(() => { onBaseRenderRef.current = onBaseRender })
  const pausedRef = useRef(paused)
  const setPaused = useRef<((p: boolean) => void) | null>(null)
  useLayoutEffect(() => {
    if (pausedRef.current === paused) return
    pausedRef.current = paused
    setPaused.current?.(paused)
  }, [paused])
  useEffect(() => {
    // A failed redraw of a page that still shows its old canvas is not reported: it is not blank.
    const report = (job: Job, ok: boolean) => {
      if (job.kind === 'base' && (ok || !base.has(job.num))) onBaseRenderRef.current?.(job.num, ok)
    }
    const els = pageEls.current
    const base = new Map<number, Layer>()
    const detail = new Map<number, Layer>()
    const near = new Set<number>()
    // Jobs whose canvas could not be created; retried after the next settle.
    const failed = new Set<string>()
    let running = false
    let disposed = false
    let task: RenderTask | null = null
    let current: Job | null = null

    const zoom = () => window.visualViewport?.scale ?? 1
    const dpr = () => Math.min(window.devicePixelRatio || 1, DPR_CAP)
    const key = (j: Pick<Job, 'kind' | 'num'>) => `${j.kind}:${j.num}`
    const far = (a: number, b: number) => Math.abs(a / b - 1) > RERENDER_RATIO

    function free(c: HTMLCanvasElement) {
      // Zeroing the size is what makes Safari give the backing memory back.
      c.width = 0
      c.height = 0
      c.remove()
    }

    function drop(map: Map<number, Layer>, num: number) {
      const l = map.get(num)
      if (l) { free(l.canvas); map.delete(num) }
    }

    function used(): number {
      let total = 0
      for (const l of [...base.values(), ...detail.values()]) total += l.canvas.width * l.canvas.height
      return total
    }

    const nowFits = (l: Layer) => l.wantPx !== undefined && used() + l.wantPx <= CANVAS_BUDGET

    function onScreen(): number[] {
      return [...near].filter(n => { const el = els.get(n); return !!el && !!visibleRect(el) }).sort((a, b) => a - b)
    }

    // Device pixels per point for the page at its on-screen size, unzoomed.
    function pageScale(num: number, el: HTMLElement) {
      return (el.clientWidth / sizes[num - 1].width) * dpr()
    }

    function nextJob(): Job | null {
      if (pausedRef.current) return null
      const shown = onScreen()
      const z = zoom()
      if (z > ZOOMED) {
        for (const num of shown) {
          const el = els.get(num)!
          const vis = visibleRect(el)
          if (!vis || failed.has(key({ kind: 'detail', num }))) continue
          const target = pageScale(num, el) * z
          const cur = detail.get(num)
          if (cur && coversRect(cur.rect, vis) && !far(cur.target, target) && !nowFits(cur)) continue
          let rect = growRect(vis, DETAIL_MARGIN)
          if (cappedScale(target, sizes[num - 1], rect, DETAIL_MAX) < target) rect = vis
          return { kind: 'detail', num, target, scale: cappedScale(target, sizes[num - 1], rect, DETAIL_MAX), rect }
        }
      }
      for (const num of [...shown, ...[...near].filter(n => !shown.includes(n))]) {
        const el = els.get(num)
        if (!el || el.clientWidth === 0 || failed.has(key({ kind: 'base', num }))) continue
        const target = pageScale(num, el)
        const cur = base.get(num)
        if (cur && !far(cur.target, target) && !nowFits(cur)) continue
        const scale = cappedScale(target, sizes[num - 1], FULL, BASE_MAX)
        // A page off screen is drawn only if it fits; making room for it would free
        // another page off screen, which would then be drawn again, and so on.
        const px = sizes[num - 1].width * sizes[num - 1].height * scale * scale
        if (!shown.includes(num) && used() - (cur ? cur.canvas.width * cur.canvas.height : 0) + px > CANVAS_BUDGET) continue
        return { kind: 'base', num, target, scale, rect: FULL }
      }
      return null
    }

    // Frees base canvases of pages not on screen, farthest first, until `need` more
    // pixels fit in the budget.
    function makeRoom(need: number, keep: number[]) {
      let total = used() + need
      if (total <= CANVAS_BUDGET) return
      const centre = keep[0] ?? 1
      const victims = [...base.keys()].filter(n => !keep.includes(n))
        .sort((a, b) => Math.abs(b - centre) - Math.abs(a - centre))
      for (const n of victims) {
        if (total <= CANVAS_BUDGET) break
        total -= base.get(n)!.canvas.width * base.get(n)!.canvas.height
        drop(base, n)
      }
    }

    async function render(job: Job) {
      const el = els.get(job.num)
      const size = sizes[job.num - 1]
      if (!el) return
      const pixels = (r: PageRect, s: number) => r.w * size.width * r.h * size.height * s * s
      const shown = onScreen()
      if (shown.includes(job.num)) makeRoom(pixels(job.rect, job.scale), shown)
      // The canvas being replaced stays until the new one is drawn, so the new one only
      // gets what is left of the budget: first without the margin, then at a lower
      // resolution.
      const room = CANVAS_BUDGET - used()
      const wantPx = pixels(job.rect, job.scale)
      if (wantPx > room) {
        const vis = job.kind === 'detail' ? visibleRect(el) : null
        if (vis && coversRect(job.rect, vis)) job = { ...job, rect: vis }
        if (pixels(job.rect, job.scale) > room) {
          if (room < 100_000) { failed.add(key(job)); report(job, false); return }
          job = { ...job, scale: cappedScale(job.scale, size, job.rect, room) }
        }
      }
      const width = Math.max(1, Math.round(job.rect.w * size.width * job.scale))
      const height = Math.max(1, Math.round(job.rect.h * size.height * job.scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        free(canvas)
        failed.add(key(job))
        report(job, false)
        return
      }
      canvas.className = 'absolute block'
      canvas.style.left = `${job.rect.x * 100}%`
      canvas.style.top = `${job.rect.y * 100}%`
      canvas.style.width = `${job.rect.w * 100}%`
      canvas.style.height = `${job.rect.h * 100}%`
      try {
        const page = await doc.getPage(job.num)
        const viewport = page.getViewport({
          scale: job.scale,
          offsetX: -job.rect.x * size.width * job.scale,
          offsetY: -job.rect.y * size.height * job.scale,
        })
        task = page.render({ canvas, canvasContext: ctx, viewport })
        await task.promise
      } catch (err) {
        free(canvas)
        // A cancelled render is replaced by the one the settle asked for.
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.error(logTag, job.num, err)
          failed.add(key(job))
          report(job, false)
        }
        return
      } finally {
        task = null
      }
      if (disposed || !near.has(job.num) || (job.kind === 'detail' && zoom() <= ZOOMED)) {
        free(canvas)
        return
      }
      const slot = el.querySelector('[data-canvas-slot]')!
      const map = job.kind === 'base' ? base : detail
      const prev = map.get(job.num)
      // Base under detail; swap only when the new canvas is finished, so the page never
      // goes blank.
      if (job.kind === 'base') slot.prepend(canvas)
      else slot.append(canvas)
      if (prev) free(prev.canvas)
      report(job, true)
      map.set(job.num, { canvas, target: job.target, rect: job.rect, wantPx: width * height < wantPx * 0.99 ? wantPx : undefined })
    }

    async function pump() {
      if (running) return
      running = true
      try {
        while (!disposed) {
          const job = nextJob()
          if (!job) break
          current = job
          await render(job)
          current = null
        }
      } finally {
        running = false
      }
    }

    const nearObserver = new IntersectionObserver(entries => {
      let added = false
      for (const e of entries) {
        if (!e.isIntersecting) continue
        near.add(Number((e.target as HTMLElement).dataset.page))
        added = true
      }
      if (added) void pump()
    }, { rootMargin: NEAR_MARGIN })

    const farObserver = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) continue
        const num = Number((e.target as HTMLElement).dataset.page)
        near.delete(num)
        drop(base, num)
        drop(detail, num)
      }
    }, { rootMargin: FAR_MARGIN })

    for (const el of els.values()) {
      nearObserver.observe(el)
      farObserver.observe(el)
    }

    // Pinch-zoom end, scroll end and rotation all land here.
    let settleTimer: ReturnType<typeof setTimeout> | null = null
    function settle() {
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = setTimeout(() => {
        failed.clear()
        const shown = onScreen()
        for (const num of [...detail.keys()]) {
          if (zoom() <= ZOOMED || !shown.includes(num)) drop(detail, num)
        }
        // A render that is no longer the most wanted one is cancelled, so the page on
        // screen is not kept waiting: a detail render for an old zoom or place, or a page
        // off screen. The loop then starts the wanted one.
        const want = nextJob()
        if (current && task) {
          const stale = current.kind === 'detail'
            ? !want || key(want) !== key(current) || far(want.target, current.target)
              || !coversRect(current.rect, visibleRect(els.get(current.num)!) ?? current.rect)
            : !shown.includes(current.num) && !!want && key(want) !== key(current)
          if (stale) task.cancel()
        }
        void pump()
      }, SETTLE_MS)
    }
    pageUsage.add(used)
    setPaused.current = p => {
      if (!p) { settle(); return }
      if (current?.kind === 'detail') task?.cancel()
      for (const num of [...detail.keys()]) drop(detail, num)
    }

    const vv = window.visualViewport
    vv?.addEventListener('resize', settle)
    vv?.addEventListener('scroll', settle)
    // Capture, so scrolling inside a panel (the review list) counts as well as the page.
    document.addEventListener('scroll', settle, { capture: true, passive: true })
    const ro = new ResizeObserver(settle)
    if (containerRef.current) ro.observe(containerRef.current)

    return () => {
      disposed = true
      pageUsage.delete(used)
      setPaused.current = null
      task?.cancel()
      nearObserver.disconnect()
      farObserver.disconnect()
      ro.disconnect()
      vv?.removeEventListener('resize', settle)
      vv?.removeEventListener('scroll', settle)
      document.removeEventListener('scroll', settle, { capture: true })
      if (settleTimer) clearTimeout(settleTimer)
      for (const l of [...base.values(), ...detail.values()]) free(l.canvas)
    }
  }, [doc, sizes, pageEls, containerRef, logTag])
}
