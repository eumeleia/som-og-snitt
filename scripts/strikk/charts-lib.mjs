// Pure rules for finding the charts in the recipes with Claude Code (scripts/strikk/charts.mjs,
// docs/strikk-diagrammer.md). No API keys for Claude; Supabase and Drive only.

export const OUT = 'strikk/diagrammer'
export const ROUND_SIZE = 20

// Before migration 042 there is no source column, and every chart is Maria's own.
const sourceOf = c => (c.source === 'claude' ? 'claude' : 'manual')

// What to do with a recipe whose PDF now has checksum sha, given its charts in the database.
// Maria's own charts are never touched: frames of hers for this version mean the recipe is
// skipped. Frames from Claude Code for this version mean it is done. Frames from Claude Code
// for an older version are replaced.
export function planFor(existing, sha) {
  const same = existing.filter(c => c.pdf_sha256 === sha)
  if (same.some(c => sourceOf(c) === 'manual')) return { action: 'skip', reason: 'manual' }
  if (same.length) return { action: 'skip', reason: 'done' }
  return { action: 'scan', replace: existing.filter(c => sourceOf(c) === 'claude').map(c => c.id) }
}

// Pages to show the reader: those where the page check found a grid, and those whose text
// talks about a chart. Rather one page too many than one too few.
const CHART_WORDS = /\b(diagram\w*|charts?)\b/i
export function candidatePages(pages) {
  return pages.filter(p => p.grid || CHART_WORDS.test(p.text ?? '')).map(p => p.page)
}

// The next recipes to read: found to have candidate pages and not in a round already.
export function nextRound(ledger, taken, size = ROUND_SIZE) {
  return Object.entries(ledger)
    .filter(([id, e]) => e.status === 'candidates' && !taken.has(id))
    .map(([id, e]) => ({ id, ...e }))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'nb') || a.id.localeCompare(b.id))
    .slice(0, size)
}

// ---- The answer (svar.json) ----

const isNum = v => typeof v === 'number' && Number.isFinite(v)
const isText = v => v === null || v === undefined || (typeof v === 'string' && v.length <= 500)

// meta.images: { [page]: { width, height } } of the side-N.png the reader saw. Boxes and
// corners in the answer are pixels in those images.
export function answerErrors(answer, meta) {
  const errors = []
  if (!answer || typeof answer !== 'object' || !Array.isArray(answer.charts)) return ['svar.json må ha charts: [...]']
  if (answer.charts.length === 0 && !(typeof answer.none_reason === 'string' && answer.none_reason.trim())) {
    errors.push('Uten diagrammer må none_reason si hvorfor')
  }
  const labels = new Set()
  answer.charts.forEach((c, i) => {
    const at = `charts[${i}]`
    if (typeof c.label !== 'string' || !c.label.trim() || c.label.length > 80) errors.push(`${at}.label mangler`)
    else if (labels.has(c.label.trim().toLowerCase())) errors.push(`${at}.label «${c.label}» er brukt før`)
    else labels.add(c.label.trim().toLowerCase())
    const img = meta.images?.[c.page]
    if (!img) { errors.push(`${at}.page ${c.page} har ikke noe bilde i runden`); return }
    const inside = ([x, y]) => isNum(x) && isNum(y) && x >= 0 && y >= 0 && x <= img.width && y <= img.height
    if (!Array.isArray(c.box) || c.box.length !== 4 || !inside(c.box.slice(0, 2)) || !inside(c.box.slice(2)) || c.box[2] <= c.box[0] || c.box[3] <= c.box[1]) {
      errors.push(`${at}.box må være [x0, y0, x1, y1] i piksler innenfor side-${c.page}.png`)
    }
    if (c.corners !== undefined && c.corners !== null && !(Array.isArray(c.corners) && c.corners.length === 4 && c.corners.every(p => Array.isArray(p) && inside(p)))) {
      errors.push(`${at}.corners må være fire punkter [x, y] i piksler: øverst til venstre, øverst til høyre, nederst til høyre, nederst til venstre`)
    }
    if (!(Number.isInteger(c.rows) && c.rows >= 1 && c.rows <= 999)) errors.push(`${at}.rows må være et helt tall 1–999 (beste anslag, og review om det er usikkert)`)
    if (!isText(c.note)) errors.push(`${at}.note må være tekst eller null`)
    if (!isText(c.review)) errors.push(`${at}.review må være tekst eller null`)
    if (c.snap !== undefined && typeof c.snap !== 'boolean') errors.push(`${at}.snap må være true eller false`)
    if (c.rows_checked !== undefined && typeof c.rows_checked !== 'boolean') errors.push(`${at}.rows_checked må være true eller false`)
  })
  return errors
}

// A chart's box in the answer, as page fractions.
export function boxToFrame(box, img) {
  return { x: box[0] / img.width, y: box[1] / img.height, w: (box[2] - box[0]) / img.width, h: (box[3] - box[1]) / img.height }
}

// What snap.json records for a chart, so a snap made before the answer changed is not used.
export const chartKey = c => JSON.stringify([c.label.trim(), c.page, c.box, c.corners ?? null])

const near = (a, b, e = 0.004) => ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - b[k]) <= e)

// The charts to save from an answer and its snap. Where snap found the grid and the reader
// did not turn it down (snap: false), the frame is snap's. A slanted frame (corners) is
// saved with its corners only after migration 041; before that it is saved straight with a
// review. When snap and the reader count different rows, the reader must have checked it
// (rows_checked) or left it to Maria (review). Returns { charts } or { errors }.
export function finalCharts(answer, snaps, meta, { quad = false } = {}) {
  const errors = []
  const charts = answer.charts.map(c => {
    const img = meta.images[c.page]
    const s = snaps?.find(x => x.key === chartKey(c))
    if (!s) { errors.push(`«${c.label}»: snap mangler eller er fra før svaret ble endret; kjør snap`); return null }
    let review = typeof c.review === 'string' && c.review.trim() ? c.review.trim() : null
    let frame = boxToFrame(c.box, img)
    let corners = null
    const useSnap = s.found && c.snap !== false
    if (useSnap) {
      frame = s.frame
      if (c.rows !== s.rows && !c.rows_checked && !review) {
        errors.push(`«${c.label}»: snap fant ${s.rows} rader, svaret sier ${c.rows}. Se kontrollbildet og sett rows_checked: true eller review`)
      }
    } else if (c.corners) {
      if (quad) corners = c.corners.map(([x, y]) => ({ x: x / img.width, y: y / img.height }))
      else review ??= 'Diagrammet står skjevt på siden. Dra hjørnene på plass.'
    }
    return {
      label: c.label.trim(), page: c.page, ...frame, quad: corners, rows: c.rows,
      note: typeof c.note === 'string' && c.note.trim() ? c.note.trim() : null, review,
      snapped: useSnap,
    }
  })
  return errors.length ? { errors } : { charts }
}

// Part of a larger grid (the bottom 12 rounds of a chart that is also used whole): snap
// finds the whole grid, up to 3 rows past the box. When the reader's box itself spans the
// number of rows in the answer, the frame is cut to those rows on the grid's own lines.
// found: { frame, rows }; box: the reader's frame (page fractions). Null when it does not fit.
export function partOf(found, box, rows) {
  const pitch = found.frame.h / found.rows
  if (Math.round(box.h / pitch) !== rows) return null
  const k = Math.min(found.rows - rows, Math.max(0, Math.round((box.y - found.frame.y) / pitch)))
  return { ...found, frame: { ...found.frame, y: found.frame.y + k * pitch, h: rows * pitch }, rows, part: true, check: null }
}

// Whether the first snap of a chart hit: it found the grid, the reader kept that frame and
// the number of rows was the same.
export function firstSnapHit(chart, firstSnaps) {
  const s = firstSnaps?.find(x => x.label === chart.label && x.page === chart.page)
  return !!(s && s.found && chart.snapped && near(s.frame, chart) && s.rows === chart.rows)
}

// ---- Writing ----

// What to write for a recipe: Claude Code's frames for an older version of the PDF are
// replaced, keeping the id of one with the same name so links from projects still work;
// the rest of them are deleted. Maria's own frames are never in the plan.
export function writePlan(existing, sha, charts, newId) {
  const plan = planFor(existing, sha)
  if (plan.action === 'skip') return { skip: plan.reason }
  const old = existing.filter(c => plan.replace.includes(c.id))
  let order = existing.reduce((m, c) => Math.max(m, (c.sort_order ?? 0) + 1), 0)
  const used = new Set()
  const rows = charts.map(c => {
    const same = old.find(o => !used.has(o.id) && o.label.trim().toLowerCase() === c.label.toLowerCase())
    if (same) used.add(same.id)
    const data = { ...c }
    delete data.snapped
    return { id: same?.id ?? newId(), ...data, pdf_sha256: sha, source: 'claude', sort_order: same ? same.sort_order : order++ }
  })
  return {
    upsert: rows,
    delete: old.filter(o => !used.has(o.id)).map(o => o.id),
  }
}

// ---- Status ----

// ledger: { [recipeId]: { sha, status, ... } } from scan; charts: every row of strikk_chart.
export function statusCounts(ledger, charts) {
  const byRecipe = new Map()
  for (const c of charts) {
    const list = byRecipe.get(c.oppskrift_id) ?? []
    list.push(c)
    byRecipe.set(c.oppskrift_id, list)
  }
  const out = { scanned: 0, withCharts: 0, withoutCharts: 0, needsYou: 0, olderPdf: 0, waiting: 0 }
  for (const [id, e] of Object.entries(ledger)) {
    out.scanned++
    const list = byRecipe.get(id) ?? []
    const current = list.filter(c => c.pdf_sha256 === e.sha)
    if (current.length) out.withCharts++
    else if (list.length) out.olderPdf++
    else if (e.status === 'none' || e.status === 'no-charts') out.withoutCharts++
    else if (e.status === 'candidates') out.waiting++
    if (current.some(c => c.review)) out.needsYou++
  }
  return out
}
