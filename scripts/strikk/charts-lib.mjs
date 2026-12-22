// Pure rules for finding the charts in the recipes with Claude Code (scripts/strikk/charts.mjs,
// docs/strikk-diagrammer.md). No API keys for Claude; Supabase and Drive only.

export const OUT = 'strikk/diagrammer'
export const ROUND_SIZE = 20

// Before migration 042 there is no source column, and every chart is Maria's own.
const sourceOf = c => (c.source === 'claude' ? 'claude' : 'manual')

// Before migration 043 every frame is a chart. 'legend' is a piece of the symbol key
// (Symbolforklaring), kept in the same table.
export const kindOf = c => (c.kind === 'legend' ? 'legend' : 'chart')

// What to do with a recipe whose PDF now has checksum sha, given its charts in the database.
// Maria's own charts are never touched: frames of hers for this version mean the recipe is
// skipped. Frames from Claude Code for this version mean it is done. Frames from Claude Code
// for an older version are replaced. Charts and pieces of the symbol key are planned apart, so
// a key Maria marked herself never stops the charts from being read, or the other way round.
export function planFor(all, sha, kind = 'chart') {
  const existing = all.filter(c => kindOf(c) === kind)
  const same = existing.filter(c => c.pdf_sha256 === sha)
  if (same.some(c => sourceOf(c) === 'manual')) return { action: 'skip', reason: 'manual' }
  if (same.length) return { action: 'skip', reason: 'done' }
  return { action: 'scan', replace: existing.filter(c => sourceOf(c) === 'claude').map(c => c.id) }
}

// Pages to show the reader: those where the page check found a grid, and those whose text
// talks about a chart. Rather one page too many than one too few.
// Pages that speak of a symbol key are added when the recipe has any such page: the key can
// stand on a page of its own.
const CHART_WORDS = /\b(diagram\w*|charts?)\b/i
// Symbolforklaring, tegnforklaring, forklaring, symboler, key, legend, and the Swedish
// förklaring. Wide on purpose: a page too many costs an image, a page too few loses the key.
const LEGEND_WORDS = /(f[oøö]rklaring|symbol|\bkey\b|\blegends?\b)/i
export function candidatePages(pages) {
  const isChart = p => p.grid || CHART_WORDS.test(p.text ?? '')
  if (!pages.some(isChart)) return []
  return pages.filter(p => isChart(p) || LEGEND_WORDS.test(p.text ?? '')).map(p => p.page)
}

// Pages to show when only the symbol key is read, in a recipe whose charts are saved: the
// pages with the charts, those the first scan found, and those that speak of a key.
export function legendPages(texts, chartPages, scanned = []) {
  const pages = new Set([...scanned, ...chartPages])
  texts.forEach((t, i) => { if (LEGEND_WORDS.test(t)) pages.add(i + 1) })
  return [...pages].filter(p => p >= 1 && p <= texts.length).sort((a, b) => a - b)
}

// The next recipes to read: found to have candidate pages and not in a round already.
export function nextRound(ledger, taken, size = ROUND_SIZE) {
  return Object.entries(ledger)
    .filter(([id, e]) => e.status === 'candidates' && !taken.has(id))
    .map(([id, e]) => ({ id, ...e }))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'nb') || a.id.localeCompare(b.id))
    .slice(0, size)
}

// ---- The symbol key in recipes already read (scan --legends) ----

// ledger[id].legend_status: 'candidates' (scan --legends found the pages, legend_pages),
// 'saved', 'none' (read, no key in the PDF; legends_none_reason says why) or 'manual'.
// A new version of the PDF is scanned again by scan, which writes the entry anew without these.
const LEGEND_READ = new Set(['saved', 'none'])

// Whether scan --legends takes a recipe: it has charts for the version of the PDF in the
// ledger (Maria's own or Claude Code's) and no piece of the key for it. A key Maria marked
// herself means skip; so does one Claude Code saved for this version.
export function legendPlan(entry, own) {
  const sha = entry?.sha
  if (!sha) return { action: 'skip', reason: 'no-sha' }
  if (!own.some(c => kindOf(c) === 'chart' && c.pdf_sha256 === sha)) return { action: 'skip', reason: 'no-charts' }
  const plan = planFor(own, sha, 'legend')
  if (plan.action === 'skip') return plan
  if (LEGEND_READ.has(entry.legend_status)) return { action: 'skip', reason: 'read' }
  if (entry.legend_status === 'candidates') return { action: 'skip', reason: 'waiting' }
  return plan
}

// The next recipes to read the symbol key in: found by scan --legends and not in a round for
// this version of the PDF (taken: `${id} ${sha}`).
export function nextLegendRound(ledger, taken, size = ROUND_SIZE) {
  return Object.entries(ledger)
    .filter(([id, e]) => e.legend_status === 'candidates' && !taken.has(`${id} ${e.sha}`))
    .map(([id, e]) => ({ id, ...e }))
    .sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '', 'nb') || a.id.localeCompare(b.id))
    .slice(0, size)
}

function groupByRecipe(charts) {
  const byRecipe = new Map()
  for (const c of charts) {
    const list = byRecipe.get(c.oppskrift_id) ?? []
    list.push(c)
    byRecipe.set(c.oppskrift_id, list)
  }
  return byRecipe
}

// ---- The answer (svar.json) ----

const isNum = v => typeof v === 'number' && Number.isFinite(v)
const isText = v => v === null || v === undefined || (typeof v === 'string' && v.length <= 500)

// The box and the corners of a chart or a piece of the key, checked against side-N.png.
function placeErrors(c, at, meta) {
  const img = meta.images?.[c?.page]
  if (!img) return [`${at}.page ${c?.page} har ikke noe bilde i runden`]
  const errors = []
  const inside = p => Array.isArray(p) && isNum(p[0]) && isNum(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= img.width && p[1] <= img.height
  if (!Array.isArray(c.box) || c.box.length !== 4 || !inside(c.box.slice(0, 2)) || !inside(c.box.slice(2)) || c.box[2] <= c.box[0] || c.box[3] <= c.box[1]) {
    errors.push(`${at}.box må være [x0, y0, x1, y1] i piksler innenfor side-${c.page}.png`)
  }
  if (c.corners !== undefined && c.corners !== null && !(Array.isArray(c.corners) && c.corners.length === 4 && c.corners.every(inside))) {
    errors.push(`${at}.corners må være fire punkter [x, y] i piksler: øverst til venstre, øverst til høyre, nederst til høyre, nederst til venstre`)
  }
  return errors
}

// meta.images: { [page]: { width, height } } of the side-N.png the reader saw. Boxes and
// corners in the answer are pixels in those images.
// meta.legends_only: the charts are saved already, and only the symbol key is asked for.
// meta.read_legends: a chart round that reads the key too, so legends must be there.
export function answerErrors(answer, meta) {
  if (!answer || typeof answer !== 'object') return ['svar.json må være et objekt']
  if (meta.legends_only) {
    if (answer.charts !== undefined) return ['I en runde for symbolforklaringen skal svar.json ikke ha charts: diagrammene røres ikke']
    return legendErrors(answer, meta, true)
  }
  const errors = []
  if (!Array.isArray(answer.charts)) return ['svar.json må ha charts: [...]']
  if (answer.charts.length === 0 && !(typeof answer.none_reason === 'string' && answer.none_reason.trim())) {
    errors.push('Uten diagrammer må none_reason si hvorfor')
  }
  const labels = new Set()
  answer.charts.forEach((c, i) => {
    const at = `charts[${i}]`
    if (typeof c.label !== 'string' || !c.label.trim() || c.label.length > 80) errors.push(`${at}.label mangler`)
    else if (labels.has(c.label.trim().toLowerCase())) errors.push(`${at}.label «${c.label}» er brukt før`)
    else labels.add(c.label.trim().toLowerCase())
    const place = placeErrors(c, at, meta)
    errors.push(...place)
    if (place.length && !meta.images?.[c.page]) return
    if (!(Number.isInteger(c.rows) && c.rows >= 1 && c.rows <= 999)) errors.push(`${at}.rows må være et helt tall 1–999 (beste anslag, og review om det er usikkert)`)
    if (!isText(c.note)) errors.push(`${at}.note må være tekst eller null`)
    if (!isText(c.review)) errors.push(`${at}.review må være tekst eller null`)
    if (c.snap !== undefined && typeof c.snap !== 'boolean') errors.push(`${at}.snap må være true eller false`)
    if (c.rows_checked !== undefined && typeof c.rows_checked !== 'boolean') errors.push(`${at}.rows_checked må være true eller false`)
  })
  // Left out in a round prepared before the key was read with the charts.
  if (answer.legends !== undefined || meta.read_legends) errors.push(...legendErrors(answer, meta, answer.charts.length > 0))
  return errors
}

// «Symbolforklaring», «Symbolforklaring 2» …, as the app names the pieces (nextLegendLabel).
const LEGEND_LABEL = /^Symbolforklaring( [1-9]\d*)?$/

function legendErrors(answer, meta, hasCharts) {
  if (!Array.isArray(answer.legends)) return ['svar.json må ha legends: [...] (tom liste og legends_none_reason når det ikke er noen)']
  const errors = []
  if (!hasCharts && answer.legends.length) errors.push('legends skal være tom når oppskriften ikke har diagrammer')
  if (hasCharts && !answer.legends.length && !(typeof answer.legends_none_reason === 'string' && answer.legends_none_reason.trim())) {
    errors.push('Uten symbolforklaring må legends_none_reason si hvorfor')
  }
  const labels = new Set()
  answer.legends.forEach((l, i) => {
    const at = `legends[${i}]`
    if (!l || typeof l !== 'object') { errors.push(`${at} må være et objekt`); return }
    const label = typeof l.label === 'string' ? l.label.trim() : ''
    if (!LEGEND_LABEL.test(label)) errors.push(`${at}.label må være «Symbolforklaring», «Symbolforklaring 2» osv.`)
    else if (labels.has(label.toLowerCase())) errors.push(`${at}.label «${label}» er brukt før`)
    else labels.add(label.toLowerCase())
    errors.push(...placeErrors(l, at, meta))
    if (!isText(l.note)) errors.push(`${at}.note må være tekst eller null`)
    if (!isText(l.review)) errors.push(`${at}.review må være tekst eller null`)
  })
  return errors
}

// A chart's box in the answer, as page fractions.
export function boxToFrame(box, img) {
  return { x: box[0] / img.width, y: box[1] / img.height, w: (box[2] - box[0]) / img.width, h: (box[3] - box[1]) / img.height }
}

// What snap.json records for a chart, so a snap made before the answer changed is not used.
export const chartKey = c => JSON.stringify([c.label.trim(), c.page, c.box, c.corners ?? null])

export const legendKey = l => JSON.stringify(['legend', l.label.trim(), l.page, l.box, l.corners ?? null])

// Where a piece of the key is, as page fractions: its box, or the box around its corners when
// it stands slanted, and then the corners too.
export function legendPlace(l, img) {
  if (!l.corners) return { frame: boxToFrame(l.box, img), quad: null }
  const xs = l.corners.map(p => p[0] / img.width), ys = l.corners.map(p => p[1] / img.height)
  const frame = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
  return { frame, quad: l.corners.map(([x, y]) => ({ x: x / img.width, y: y / img.height })) }
}

// The sides of a box that cut through something: dark pixels on the line itself. A key has no
// grid to snap to, so this is what tells the reader that the box is too tight. image: the
// ImageData of a drawn part of the page; box: { x, y, w, h } in its pixels.
export function cutSides(image, box, dark = 150) {
  const { data, width, height } = image
  const x0 = Math.round(box.x), y0 = Math.round(box.y), x1 = Math.round(box.x + box.w), y1 = Math.round(box.y + box.h)
  const ink = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false
    const i = (y * width + x) * 4
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < dark
  }
  const across = y => { for (let x = x0; x <= x1; x++) if (ink(x, y)) return true; return false }
  const down = x => { for (let y = y0; y <= y1; y++) if (ink(x, y)) return true; return false }
  return [across(y0) && 'øverst', across(y1) && 'nederst', down(x0) && 'til venstre', down(x1) && 'til høyre'].filter(Boolean)
}

// The pieces of the symbol key to save. A piece has rows 1, which is not used. A slanted piece
// keeps its corners after migration 041; before that it is saved as the straight box around
// them, which still holds the whole key. Returns { legends: null } when the answer says
// nothing about the key.
export function finalLegends(answer, snaps, meta, { quad = false } = {}) {
  if (!Array.isArray(answer.legends)) return { legends: null }
  const errors = []
  const trimmed = v => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const legends = answer.legends.map(l => {
    const label = l.label.trim()
    if (!snaps?.some(x => x.key === legendKey(l))) errors.push(`«${label}»: kontrollbildet mangler eller er fra før svaret ble endret; kjør snap`)
    const place = legendPlace(l, meta.images[l.page])
    return { label, page: l.page, ...place.frame, quad: quad ? place.quad : null, rows: 1, note: trimmed(l.note), review: trimmed(l.review) }
  })
  return errors.length ? { errors } : { legends }
}

// Whether a write plan touches only Claude Code's frames of one kind: every row it writes over
// and every row it deletes. A last guard before anything is written.
export function touchesOnly(plan, existing, kind) {
  if (plan.skip) return true
  const byId = new Map(existing.map(c => [c.id, c]))
  const ours = id => { const c = byId.get(id); return !!c && sourceOf(c) === 'claude' && kindOf(c) === kind }
  return plan.upsert.every(r => r.kind === kind && (!byId.has(r.id) || ours(r.id))) && plan.delete.every(ours)
}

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
// the rest of them are deleted. Maria's own frames are never in the plan, and neither is
// anything of the other kind. after: how many new rows of the other kind come before these.
export function writePlan(existing, sha, charts, newId, kind = 'chart', after = 0) {
  const plan = planFor(existing, sha, kind)
  if (plan.action === 'skip') return { skip: plan.reason }
  const old = existing.filter(c => plan.replace.includes(c.id))
  let order = existing.reduce((m, c) => Math.max(m, (c.sort_order ?? 0) + 1), 0) + after
  const used = new Set()
  const rows = charts.map(c => {
    const same = old.find(o => !used.has(o.id) && o.label.trim().toLowerCase() === c.label.toLowerCase())
    if (same) used.add(same.id)
    const data = { ...c }
    delete data.snapped
    return { id: same?.id ?? newId(), ...data, kind, pdf_sha256: sha, source: 'claude', sort_order: same ? same.sort_order : order++ }
  })
  return {
    upsert: rows,
    delete: old.filter(o => !used.has(o.id)).map(o => o.id),
  }
}

// ---- Status ----

// ledger: { [recipeId]: { sha, status, ... } } from scan; frames: every row of strikk_chart.
// The charts and the pieces of the key are counted apart. missing: the recipes with charts and
// no key for this version, with the reason (legends_none_reason) or that it is not read yet.
export function statusCounts(ledger, frames) {
  const byRecipe = groupByRecipe(frames)
  const out = { scanned: 0, withCharts: 0, withoutCharts: 0, needsYou: 0, olderPdf: 0, waiting: 0, withLegend: 0, legendsNeedYou: 0, noLegend: 0, legendWaiting: 0, missing: [] }
  for (const [id, e] of Object.entries(ledger)) {
    out.scanned++
    const all = byRecipe.get(id) ?? []
    const list = all.filter(c => kindOf(c) === 'chart')
    const current = list.filter(c => c.pdf_sha256 === e.sha)
    const legends = all.filter(c => kindOf(c) === 'legend' && c.pdf_sha256 === e.sha)
    if (current.length) out.withCharts++
    else if (list.length) out.olderPdf++
    else if (e.status === 'none' || e.status === 'no-charts') out.withoutCharts++
    else if (e.status === 'candidates') out.waiting++
    if (current.length) {
      if (legends.length) {
        out.withLegend++
        out.legendsNeedYou += legends.filter(c => c.review).length
      } else if (e.legend_status === 'none') {
        out.noLegend++
        out.missing.push({ id, title: e.title ?? id, reason: e.legends_none_reason || 'ingen grunn oppgitt' })
      } else {
        out.legendWaiting++
        out.missing.push({ id, title: e.title ?? id, reason: 'ikke lest ennå' })
      }
    }
    if ([...current, ...legends].some(c => c.review)) out.needsYou++
  }
  out.missing.sort((a, b) => a.title.localeCompare(b.title, 'nb'))
  return out
}
