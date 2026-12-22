'use client'

// Diagrammer in the project's PDF view: the recipe's chart frames (saved through the charts
// route, which needs a network) and this project's links to counters (ops in the save
// queue, which work without one). Kept out of ProjectView, which only wires it up.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { chartPosition, positionText } from '../_lib/chart-rows'
import { chartQuad, chartsOf, isLegend, legendsOf, nextLabel, nextLegendLabel, sortCharts, type ChartFrame, type ChartKind } from '../_lib/charts'
import { boundsOf, isRectQuad, type Quad } from '../_lib/chart-quad'
import type { ChartLink, Counter, Op } from '../_lib/markup-ops'
import type { ChartItem } from './ChartLayer'
import { ChartEditPanel, ChartLinkSheet, ChartsSheet, type LinkChoice } from './ChartSheets'
import { findChartGrid } from './findChartGrid'

const DEFAULT_ROWS = 10
const OFFLINE_TEXT = 'Krever nett. Diagrammet er ikke lagret.'

interface Edit {
  id: string
  isNew: boolean
  kind: ChartKind
  // Started from «Symboler» in the chart view, which opens again when the piece is saved.
  fromViewer: boolean
  label: string
  rows: number
  page: number | null
  quad: Quad | null
}

// «Finn rutene»: looking, or what it found. Cleared when the frame or the rows are changed
// by hand, so the message is never about another frame.
type Find = { kind: 'busy' } | { kind: 'done'; text: string; warn: boolean }

type Sheet = { kind: 'list' } | { kind: 'link'; chartId: string; then: 'show' | 'none' }

export function useOnline() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return online
}

// Scrolls the PDF so the frame is in the middle of the screen.
export function showChartInPdf(c: Pick<ChartFrame, 'page' | 'y' | 'h'>) {
  const el = document.querySelector<HTMLElement>(`[data-page="${c.page}"]`)
  if (!el) return
  const r = el.getBoundingClientRect()
  const vv = window.visualViewport
  const visible = vv ? vv.height : window.innerHeight
  window.scrollTo({ top: Math.max(0, window.scrollY + r.top + (c.y + c.h / 2) * r.height - visible / 2) })
}

async function send(oppskriftId: string, method: 'POST' | 'DELETE', body: unknown): Promise<ChartFrame[]> {
  if (!navigator.onLine) throw new Error(OFFLINE_TEXT)
  let res: Response
  try {
    res = await fetch(`/api/strikk/oppskrifter/${oppskriftId}/charts`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch {
    throw new Error(OFFLINE_TEXT)
  }
  const j = await res.json().catch(() => ({})) as { charts?: ChartFrame[]; error?: string }
  if (!res.ok || !j.charts) throw new Error(j.error ?? `Lagring feilet (${res.status})`)
  return j.charts
}

// The charts on each page of the PDF, with the label text: only charts for this version of the
// PDF, never a piece of the symbol key, and not the frame being marked.
export function chartItemsByPage(frames: ChartFrame[], pdfSha: string, editId: string | null, linkOf: (id: string) => ChartLink | null, counters: Counter[]): Map<number, ChartItem[]> {
  const byPage = new Map<number, ChartItem[]>()
  for (const c of chartsOf(sortCharts(frames))) {
    if (c.pdf_sha256 !== pdfSha || c.id === editId) continue
    const link = linkOf(c.id)
    const counter = link ? counters.find(k => k.id === link.counter_id) : undefined
    const pos = link ? chartPosition(link, counter?.value, c.rows) : null
    const text = `${c.label} · ${pos ? positionText(pos, counter?.name || 'Bol') : `${c.rows} rader`}`
    const item: ChartItem = { id: c.id, frame: { x: c.x, y: c.y, w: c.w, h: c.h }, quad: chartQuad(c), rows: c.rows, text, pos }
    const list = byPage.get(c.page)
    if (list) list.push(item)
    else byPage.set(c.page, [item])
  }
  return byPage
}

export function useChartTools({ oppskriftId, enabled, legendsEnabled, charts, onChartsChanged, pdfSha, doc, sizes, counters, links, change, onOpenLinked, onLegendSaved }: {
  oppskriftId: string | null
  // Migration 040 has run and the project has a recipe.
  enabled: boolean
  // Migration 043 has run: the symbol key can be marked.
  legendsEnabled: boolean
  charts: ChartFrame[]
  onChartsChanged: (list: ChartFrame[]) => void
  pdfSha: string | null
  doc: PDFDocumentProxy | null
  sizes: { width: number; height: number }[]
  counters: Counter[]
  links: ChartLink[]
  change: (ops: Op[]) => void
  // Opening a chart that is linked in this project. Default: show it in the PDF.
  onOpenLinked?: (chart: ChartFrame) => void
  // A piece of the key marked from the chart view is saved.
  onLegendSaved?: () => void
}) {
  const online = useOnline()
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [panelHeight, setPanelHeight] = useState(0)
  const [find, setFind] = useState<Find | null>(null)
  // Each search gets a number; an answer that comes after the frame changed is dropped.
  const findSeq = useRef(0)
  const pageCount = sizes.length
  const sorted = useMemo(() => sortCharts(charts), [charts])
  // Only charts are labelled and dimmed in the PDF, linked and opened; the pieces of the key
  // are drawn only while they are marked.
  const onlyCharts = useMemo(() => chartsOf(sorted), [sorted])
  const linkOf = useCallback((chartId: string) => links.find(l => l.chart_id === chartId) ?? null, [links])

  const pageCharts = useMemo(() => (enabled && pdfSha !== null
    ? chartItemsByPage(charts, pdfSha, edit?.id ?? null, linkOf, counters)
    : new Map<number, ChartItem[]>()), [enabled, pdfSha, charts, edit?.id, linkOf, counters])

  function open(c: ChartFrame) {
    if (isLegend(c)) return
    setSheet(null)
    const link = linkOf(c.id)
    // Not linked here yet, or linked to a counter that is deleted: choose first.
    if (!link || !counters.some(k => k.id === link.counter_id)) { setSheet({ kind: 'link', chartId: c.id, then: 'show' }); return }
    if (onOpenLinked) onOpenLinked(c)
    else requestAnimationFrame(() => showChartInPdf(c))
  }

  // From the label in the PDF: linked to a counter that is still there → open; else choose.
  const onChartTap = useCallback((id: string) => {
    const c = charts.find(x => x.id === id)
    if (!c || isLegend(c)) return
    const link = linkOf(id)
    if (link && counters.some(k => k.id === link.counter_id) && onOpenLinked) onOpenLinked(c)
    else setSheet({ kind: 'link', chartId: id, then: 'none' })
  }, [charts, linkOf, counters, onOpenLinked])

  function dropFind() {
    findSeq.current++
    setFind(null)
  }

  function runFind(page: number, quad: Quad) {
    const size = sizes[page - 1]
    if (!doc || !size) return
    const seq = ++findSeq.current
    setFind({ kind: 'busy' })
    void findChartGrid(doc, page, size, boundsOf(quad)).catch(err => {
      console.error('[strikk-chart] grid', err)
      return null
    }).then(found => {
      if (seq !== findSeq.current) return
      if (!found) { setFind({ kind: 'done', text: 'Fant ikke rutenettet, juster selv', warn: true }); return }
      setEdit(e => (e && e.page === page ? { ...e, quad: found.quad, rows: found.rows } : e))
      const c = found.check
      setFind({
        kind: 'done',
        text: `Fant ${found.rows} rader${c ? (c.agree ? ', radnumrene stemmer' : `, men ${c.text}`) : ''}`,
        warn: c !== null && !c.agree,
      })
    })
  }

  function startNew() {
    setSheet(null)
    setError(null)
    dropFind()
    setEdit({ id: crypto.randomUUID(), isNew: true, kind: 'chart', fromViewer: false, label: nextLabel(charts.map(c => c.label)), rows: DEFAULT_ROWS, page: null, quad: null })
  }

  function startLegend(fromViewer = false) {
    setSheet(null)
    setError(null)
    dropFind()
    setEdit({ id: crypto.randomUUID(), isNew: true, kind: 'legend', fromViewer, label: nextLegendLabel(legendsOf(charts).map(c => c.label)), rows: 1, page: null, quad: null })
  }

  function startEdit(c: ChartFrame, fromViewer = false) {
    setSheet(null)
    setError(null)
    dropFind()
    // A frame from another version of the PDF starts from its old place, if that page is there.
    const onPage = c.page <= pageCount
    setEdit({ id: c.id, isNew: false, kind: isLegend(c) ? 'legend' : 'chart', fromViewer, label: c.label, rows: c.rows, page: onPage ? c.page : null, quad: onPage ? chartQuad(c) : null })
    if (onPage) requestAnimationFrame(() => showChartInPdf(c))
  }

  async function saveEdit() {
    if (!edit || !oppskriftId || edit.page === null || !edit.quad) return
    if (!pdfSha) { setError('PDF-en er ikke klar ennå.'); return }
    setBusy(true)
    setError(null)
    try {
      const list = await send(oppskriftId, 'POST', {
        id: edit.id, kind: edit.kind, label: edit.label.trim(), page: edit.page, rows: edit.kind === 'legend' ? 1 : edit.rows, pdf_sha256: pdfSha,
        // A frame with straight sides is sent without corners, so it saves before migration 041.
        ...boundsOf(edit.quad), quad: isRectQuad(edit.quad) ? null : edit.quad,
      })
      onChartsChanged(list)
      setEdit(null)
      if (edit.kind === 'legend' && edit.fromViewer) onLegendSaved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Klarte ikke lagre')
    } finally {
      setBusy(false)
    }
  }

  async function remove(c: ChartFrame) {
    if (!oppskriftId) return
    if (!window.confirm(`Slette «${c.label}»? Diagrammet forsvinner fra alle prosjekter med denne oppskriften.`)) return
    setError(null)
    try {
      onChartsChanged(await send(oppskriftId, 'DELETE', { chartId: c.id }))
      const link = linkOf(c.id)
      if (link) change([{ type: 'chart_link_delete', id: link.id }])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Klarte ikke slette')
    }
  }

  function saveLink(chart: ChartFrame, choice: LinkChoice, then: 'show' | 'none') {
    if (isLegend(chart)) return
    const ops: Op[] = []
    let counterId = choice.counterId
    if (counterId === 'new') {
      counterId = crypto.randomUUID()
      ops.push({ type: 'counter_add', counter: { id: counterId, name: chart.label, total: null, value: 0 } })
    }
    const old = linkOf(chart.id)
    ops.push({
      type: 'chart_link_set',
      link: { id: old?.id ?? crypto.randomUUID(), chart_id: chart.id, counter_id: counterId, start: choice.start, repeat: choice.repeat, flat: choice.flat },
    })
    change(ops)
    setSheet(null)
    if (then === 'show') requestAnimationFrame(() => showChartInPdf(chart))
  }

  const onFrame = useCallback((page: number | null, quad: Quad | null) => {
    findSeq.current++
    setFind(null)
    setEdit(e => (e ? { ...e, page, quad } : e))
  }, [])
  // A new frame let go of: look for the grid in it. Not after moving a corner, which is
  // the hand adjusting what was found, and never for the symbol key, which has no grid.
  const onFrameEnd = (page: number, quad: Quad) => { if (edit?.kind !== 'legend') runFind(page, quad) }

  const linkChart = sheet?.kind === 'link' ? onlyCharts.find(c => c.id === sheet.chartId) ?? null : null
  const ui = (
    <>
      {sheet?.kind === 'list' && (
        <ChartsSheet frames={sorted} legendsEnabled={legendsEnabled}
          pdfSha={pdfSha} online={online} error={error}
          onOpen={open} onEdit={c => startEdit(c)} onDelete={c => { void remove(c) }} onNew={startNew}
          onNewLegend={() => startLegend()}
          onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'link' && linkChart && (
        <ChartLinkSheet key={linkChart.id} chart={linkChart} counters={counters} link={linkOf(linkChart.id)}
          onSave={choice => saveLink(linkChart, choice, sheet.then)} onClose={() => setSheet(null)} />
      )}
      {edit && (
        <ChartEditPanel isNew={edit.isNew} legend={edit.kind === 'legend'} label={edit.label} rows={edit.rows} hasFrame={edit.quad !== null}
          busy={busy} error={error}
          finding={find?.kind === 'busy'} found={find?.kind === 'done' ? find : null}
          onFind={() => { if (edit.kind !== 'legend' && edit.page !== null && edit.quad) runFind(edit.page, edit.quad) }}
          onLabel={label => setEdit(e => (e ? { ...e, label } : e))}
          onRows={rows => { dropFind(); setEdit(e => (e ? { ...e, rows } : e)) }}
          onSave={() => { void saveEdit() }}
          onCancel={() => { dropFind(); setEdit(null); setError(null) }}
          onHeight={setPanelHeight} />
      )}
    </>
  )

  return {
    enabled,
    editing: edit !== null,
    // Something of Diagrammer is open, so the top bar stays.
    open: sheet !== null || edit !== null,
    pageCharts,
    onChartTap,
    frameEdit: edit ? { page: edit.page, quad: edit.quad, rows: edit.rows, lines: edit.kind !== 'legend' } : null,
    onFrame,
    onFrameEnd,
    panelHeight: edit ? panelHeight : 0,
    openList: () => { setError(null); setSheet({ kind: 'list' }) },
    // From the chart view: the start and the other choices for a chart already linked.
    chooseLink: (chartId: string) => setSheet({ kind: 'link', chartId, then: 'none' }),
    // From «Symboler» in the chart view, when this version of the PDF has no key: mark it,
    // over again where an older version had it.
    markLegend: (old: ChartFrame | null) => (old ? startEdit(old, true) : startLegend(true)),
    close: () => setSheet(null),
    linkOf,
    ui,
  }
}
