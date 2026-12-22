// Claude Code finds the charts and the symbol keys in the recipes and marks them in
// strikk_chart.
// See docs/strikk-diagrammer.md.
//   node --no-warnings --env-file=.env.local scripts/strikk/charts.mjs <command>
//
//   scan                       every recipe: pages with a grid → strikk/diagrammer/skann.json
//   scan --legends             recipes with charts and no symbol key for that PDF: the pages
//                              to read the key on → skann.json (legend_status, legend_pages)
//   prepare [--size 20]        the next round → strikk/diagrammer/runde-N/
//   prepare --legends          the next round of those → strikk/diagrammer/forklaring-N/
//   snap runde-N [id]          frames in svar.json fastened to the grid, with control images
//   save runde-N [--dry-run]   the round into strikk_chart, as source 'claude'
//   status                     how far it has come
//
// Writes strikk_chart only. Maria's own frames (source 'manual') are never changed. No
// Claude API.
import { createHash, randomUUID } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createClient } from '@supabase/supabase-js'
import { checkRowNumbers, findGrid, gridRegion, pageHasGrid, pageToRegion, regionToPage } from '../../src/app/strikk/_lib/chart-grid.ts'
import { normalizePageText } from '../../src/app/strikk/_lib/extraction.ts'
import { APP_URL } from './lib.mjs'
import { OUT, ROUND_SIZE, answerErrors, candidatePages, chartKey, cutSides, finalCharts, finalLegends, firstSnapHit, kindOf, legendKey, legendPages, legendPlace, legendPlan, nextLegendRound, nextRound, partOf, planFor, statusCounts, touchesOnly, writePlan } from './charts-lib.mjs'

const LEDGER = join(OUT, 'skann.json')
const PDFS = join(OUT, 'pdf')
// Page images: the longest side, enough to see the cells without spending more.
const IMAGE_PX = 1400
// Snap: px per point to look for the grid at; a row should be at least 10 px.
const SNAP_SCALE = 2.5
const MIN_ROW_PX = 10
const SNAP_MAX_PX = 20_000_000

const [cmd, arg, arg2] = process.argv.slice(2)
const dry = process.argv.includes('--dry-run')
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')

const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d)
const writeJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 1))
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const missingColumn = e => e?.code === '42703'
const MIGRATION_043 = 'Migrering 043 er ikke kjørt (supabase/migrations/043_strikk_chart_kind.sql): strikk_chart mangler kolonnen kind, så symbolforklaringer kan ikke skilles fra diagrammer. Ingenting er lagret.'

async function allCharts() {
  // Supabase gives at most 1000 rows at a time.
  const all = []
  for (;;) {
    const { data, error } = await sb.from('strikk_chart').select('*').order('id').range(all.length, all.length + 999)
    if (error) throw new Error(`strikk_chart: ${error.message}`)
    all.push(...data)
    if (data.length < 1000) return all
  }
}

async function columnExists(col) {
  const { error } = await sb.from('strikk_chart').select(col).limit(1)
  if (missingColumn(error)) return false
  if (error) throw new Error(error.message)
  return true
}

// ---- Drive: the same short-lived token as the app and prepare.mjs ----

let token = null
async function driveFetch(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!token) {
      const t = await fetch(`${APP_URL}/api/strikk/token`, { cache: 'no-store' })
      const body = await t.json().catch(() => ({}))
      if (!t.ok || !body.accessToken) throw new Error(body.error ?? `Token feilet (${t.status})`)
      token = body.accessToken
    }
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (res.status !== 401) return res
    token = null
  }
  throw new Error('Disk-tokenet ble avvist')
}

// The checksum the app sees (Drive's sha256Checksum, or that of the bytes).
async function driveSha(fileId) {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=sha256Checksum`)
  if (!res.ok) throw new Error(`Disk svarte ${res.status}`)
  const body = await res.json()
  return body.sha256Checksum ?? null
}

// The PDF with that checksum, from the cache or from Drive.
async function pdfBytes(fileId, sha) {
  mkdirSync(PDFS, { recursive: true })
  if (sha && existsSync(join(PDFS, `${sha}.pdf`))) return { bytes: new Uint8Array(readFileSync(join(PDFS, `${sha}.pdf`))), sha }
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`)
  if (!res.ok) throw new Error(`Henting fra Disk feilet (${res.status})`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const got = sha256(bytes)
  if (sha && got !== sha) throw new Error('Sjekksummen stemmer ikke med Disk')
  writeFileSync(join(PDFS, `${got}.pdf`), bytes)
  return { bytes, sha: got }
}

const openPdf = bytes => pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise

async function pageText(page) {
  const c = await page.getTextContent()
  return normalizePageText(c.items.map(it => (it.str ?? '') + (it.hasEOL ? '\n' : ' ')).join(''))
}

// A page or a part of it (rect: page fractions) drawn at scale px per point.
async function render(doc, page, scale, rect = { x: 0, y: 0, w: 1, h: 1 }) {
  const base = page.getViewport({ scale: 1 })
  const w = Math.max(1, Math.round(rect.w * base.width * scale)), h = Math.max(1, Math.round(rect.h * base.height * scale))
  const viewport = page.getViewport({ scale, offsetX: -rect.x * base.width * scale, offsetY: -rect.y * base.height * scale })
  const { canvas, context } = doc.canvasFactory.create(w, h)
  await page.render({ canvas, canvasContext: context, viewport, background: 'white' }).promise
  return { canvas, context, width: w, height: h, viewport }
}

// ---- scan ----

async function scan() {
  if (process.argv.includes('--legends')) return scanLegends()
  mkdirSync(OUT, { recursive: true })
  const ledger = readJson(LEDGER, {})
  const { data: recipes, error } = await sb.from('strikk_oppskrift').select('id, title, designer, file_name, drive_file_id')
  if (error) throw new Error(error.message)
  const charts = await allCharts()
  let fresh = 0
  for (const [i, r] of recipes.entries()) {
    const tag = `[${i + 1}/${recipes.length}] ${r.title}`
    try {
      if (!r.drive_file_id) throw new Error('mangler fil i Disk')
      let sha = await driveSha(r.drive_file_id)
      const own = charts.filter(c => c.oppskrift_id === r.id)
      const prev = ledger[r.id]
      if (sha && prev?.sha === sha && prev.status !== 'error') {
        // Scanned before for this version; only Maria's frames since then change anything.
        const plan = planFor(own, sha)
        if (plan.action === 'skip' && plan.reason === 'manual' && prev.status === 'candidates') {
          ledger[r.id] = { ...prev, status: 'skip-manual' }
          writeJson(LEDGER, ledger)
        }
        continue
      }
      let bytes = null
      if (!sha) ({ bytes, sha } = await pdfBytes(r.drive_file_id, null))
      const plan = planFor(own, sha)
      const base = { sha, title: r.title, designer: r.designer, file_id: r.drive_file_id, scanned_at: new Date().toISOString() }
      if (plan.action === 'skip') {
        ledger[r.id] = { ...base, status: plan.reason === 'manual' ? 'skip-manual' : 'saved' }
        writeJson(LEDGER, ledger)
        console.log(`${tag}: hoppet over (${plan.reason === 'manual' ? 'egne rammer' : 'allerede lagret'})`)
        continue
      }
      bytes ??= (await pdfBytes(r.drive_file_id, sha)).bytes
      const doc = await openPdf(bytes)
      const pages = []
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p)
        const base1 = page.getViewport({ scale: 1 })
        const img = await render(doc, page, IMAGE_PX / Math.max(base1.width, base1.height))
        const data = img.context.getImageData(0, 0, img.width, img.height)
        pages.push({ page: p, grid: pageHasGrid(data).grid, text: await pageText(page) })
      }
      await doc.destroy()
      const cand = candidatePages(pages)
      ledger[r.id] = { ...base, status: cand.length ? 'candidates' : 'none', pages: cand, page_count: pages.length, replace: plan.replace }
      writeJson(LEDGER, ledger)
      fresh++
      console.log(`${tag}: ${cand.length ? `kandidatsider ${cand.join(', ')}` : 'ingen kandidatsider'}`)
    } catch (e) {
      ledger[r.id] = { ...(ledger[r.id] ?? {}), title: r.title, status: 'error', error: e.message }
      writeJson(LEDGER, ledger)
      console.log(`${tag}: FEIL ${e.message}`)
    }
  }
  const entries = Object.values(ledger)
  const cand = entries.filter(e => e.status === 'candidates')
  console.log(`\nSkannet nå: ${fresh}. Kandidater: ${cand.length} oppskrifter, ${cand.reduce((s, e) => s + e.pages.length, 0)} sider.`)
  console.log(`Uten kandidatsider: ${entries.filter(e => e.status === 'none').length}. Hoppet over (egne rammer): ${entries.filter(e => e.status === 'skip-manual').length}. Feil: ${entries.filter(e => e.status === 'error').length}.`)
}

// ---- scan --legends ----

const LEGEND_SKIP = { manual: 'Maria har markert forklaringen selv', done: 'forklaringen er lagret', read: 'lest før', waiting: 'venter allerede på en runde', 'no-charts': 'ingen diagrammer for denne PDF-en', 'no-sha': 'ikke skannet' }

const legendDirs = () => dirsNamed(/^forklaring-\d+$/)
const legendTaken = () => new Set(legendDirs().flatMap(d => readdirSync(join(OUT, d)).map(f => readJson(join(OUT, d, f, 'meta.json'), null)).filter(Boolean).map(m => `${m.id} ${m.sha}`)))

async function scanLegends() {
  if (!(await columnExists('kind'))) throw new Error(MIGRATION_043)
  const ledger = readJson(LEDGER, null)
  if (!ledger) throw new Error('Kjør scan først')
  const frames = await allCharts()
  const { data: recipes, error } = await sb.from('strikk_oppskrift').select('id, drive_file_id')
  if (error) throw new Error(error.message)
  const fileOf = new Map(recipes.map(r => [r.id, r.drive_file_id]))
  const skipped = {}
  let fresh = 0, newer = 0, failed = 0
  for (const [id, e] of Object.entries(ledger)) {
    const own = frames.filter(c => c.oppskrift_id === id)
    const plan = legendPlan(e, own)
    if (plan.action === 'skip') {
      skipped[plan.reason] = (skipped[plan.reason] ?? 0) + 1
      // Marked by Maria since the entry was put in the queue: out of it.
      if (plan.reason === 'manual' && e.legend_status !== 'manual') { ledger[id] = { ...e, legend_status: 'manual' }; writeJson(LEDGER, ledger) }
      continue
    }
    const tag = e.title ?? id
    try {
      const fileId = e.file_id ?? fileOf.get(id)
      if (!fileId) throw new Error('mangler fil i Disk')
      const sha = await driveSha(fileId)
      if (sha && sha !== e.sha) { newer++; console.log(`${tag}: ny versjon av PDF-en; kjør scan først`); continue }
      const { bytes } = await pdfBytes(fileId, e.sha)
      const doc = await openPdf(bytes)
      const texts = []
      for (let p = 1; p <= doc.numPages; p++) texts.push(await pageText(await doc.getPage(p)))
      await doc.destroy()
      const chartPages = own.filter(c => kindOf(c) === 'chart' && c.pdf_sha256 === e.sha).map(c => c.page)
      const pages = legendPages(texts, chartPages, e.pages ?? [])
      ledger[id] = { ...e, file_id: fileId, legend_status: 'candidates', legend_pages: pages }
      writeJson(LEDGER, ledger)
      fresh++
      console.log(`${tag}: sider ${pages.join(', ')}`)
    } catch (err) {
      failed++
      console.log(`${tag}: FEIL ${err.message}`)
    }
  }
  const taken = legendTaken()
  const waiting = Object.entries(ledger).filter(([id, e]) => e.legend_status === 'candidates' && !taken.has(`${id} ${e.sha}`))
  const pages = waiting.reduce((s, [, e]) => s + e.legend_pages.length, 0)
  console.log(`\nFunnet nå: ${fresh}. Venter på lesing av symbolforklaringen: ${waiting.length} oppskrifter, ${pages} sider, ${Math.ceil(waiting.length / ROUND_SIZE)} runder på ${ROUND_SIZE}.`)
  console.log(`Hoppet over: ${Object.entries(skipped).map(([k, n]) => `${n} ${LEGEND_SKIP[k] ?? k}`).join(', ') || 'ingen'}. Ny PDF-versjon: ${newer}. Feil: ${failed}.`)
}

// ---- prepare ----

const dirsNamed = re => (existsSync(OUT) ? readdirSync(OUT).filter(d => re.test(d)) : [])
const roundDirs = () => dirsNamed(/^runde-\d+$/)

// One recipe's folder in a round: every page as text, the given pages as images.
async function writeRecipe(dir, r, pages, extra = {}) {
  const rdir = join(dir, r.id)
  mkdirSync(rdir)
  const { bytes } = await pdfBytes(r.file_id, r.sha)
  const doc = await openPdf(bytes)
  const texts = [], images = {}, sizes = {}
  for (let p = 1; p <= doc.numPages; p++) texts.push(await pageText(await doc.getPage(p)))
  for (const p of pages) {
    const page = await doc.getPage(p)
    const base = page.getViewport({ scale: 1 })
    const img = await render(doc, page, IMAGE_PX / Math.max(base.width, base.height))
    writeFileSync(join(rdir, `side-${p}.png`), await img.canvas.encode('png'))
    images[p] = { width: img.width, height: img.height }
    sizes[p] = { width: base.width, height: base.height }
  }
  const page_count = doc.numPages
  await doc.destroy()
  writeFileSync(join(rdir, 'tekst.txt'), texts.map((t, i) => `--- Side ${i + 1} ---\n${t}`).join('\n\n'))
  writeJson(join(rdir, 'meta.json'), { id: r.id, title: r.title, designer: r.designer, sha: r.sha, file_id: r.file_id, page_count, pages, images, sizes, ...extra })
}

function newRound(name, intro = '') {
  const dir = join(OUT, name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'INSTRUKS.md'), intro + readFileSync('scripts/strikk/chart-reading.md', 'utf8').replaceAll('runde-N', name))
  return dir
}

async function prepare() {
  const ledger = readJson(LEDGER, null)
  if (!ledger) throw new Error('Kjør scan først')
  const sizeArg = process.argv.indexOf('--size')
  const size = sizeArg > 0 ? Number(process.argv[sizeArg + 1]) : ROUND_SIZE
  if (process.argv.includes('--legends')) return prepareLegends(ledger, size)
  const taken = new Set(roundDirs().flatMap(d => readdirSync(join(OUT, d)).filter(f => ledger[f])))
  const round = nextRound(ledger, taken, size)
  if (!round.length) { console.log('Ingenting igjen: ingen oppskrifter med kandidatsider utenfor en runde.'); return }
  const dir = newRound(`runde-${roundDirs().length + 1}`)
  for (const r of round) await writeRecipe(dir, r, r.pages, { read_legends: true })
  const inRound = new Set(round.map(r => r.id))
  const left = Object.entries(ledger).filter(([id, e]) => e.status === 'candidates' && !taken.has(id) && !inRound.has(id)).length
  console.log(`${dir}: ${round.length} oppskrifter klare. ${Math.max(0, left)} med kandidatsider igjen etter denne runden.`)
}

const LEGEND_INTRO = `**I denne runden skal bare symbolforklaringen leses.** Diagrammene er lagret fra før og står i
\`charts\` i \`meta.json\` (navn, side og hva oppskriften sier om dem). Skriv \`svar.json\` med bare
\`legends\` og \`legends_none_reason\`, uten \`charts\`: diagrammene røres ikke. Det som står under om
å finne og snappe diagrammer, gjelder ikke her.

`

async function prepareLegends(ledger, size) {
  const all = nextLegendRound(ledger, legendTaken(), Infinity)
  if (!all.length) { console.log('Ingenting igjen: ingen oppskrifter fra scan --legends utenfor en runde.'); return }
  const charts = await allCharts()
  const round = all.slice(0, size)
  const dir = newRound(`forklaring-${legendDirs().length + 1}`, LEGEND_INTRO)
  for (const r of round) {
    const own = charts.filter(c => c.oppskrift_id === r.id && kindOf(c) === 'chart' && c.pdf_sha256 === r.sha)
    await writeRecipe(dir, r, r.legend_pages, { legends_only: true, charts: own.map(c => ({ label: c.label, page: c.page, note: c.note ?? null })) })
  }
  console.log(`${dir}: ${round.length} oppskrifter klare. ${all.length - round.length} igjen etter denne runden (${Math.ceil((all.length - round.length) / ROUND_SIZE)} runder).`)
}

// ---- snap ----

// The row numbers in the text layer, in the pixels of a drawn region.
async function numbersIn(page, viewport) {
  const tc = await page.getTextContent()
  const out = []
  for (const it of tc.items) {
    const s = (it.str ?? '').trim()
    if (!/^\d{1,3}$/.test(s)) continue
    const [x, y] = viewport.convertToViewportPoint(it.transform[4] + it.width / 2, it.transform[5] + it.height / 2)
    out.push({ value: Number(s), x, y })
  }
  return out
}

async function findAround(doc, page, size, box) {
  const region = gridRegion(box, size)
  const cap = s => Math.min(s, Math.sqrt(SNAP_MAX_PX / (region.w * size.width * region.h * size.height)))
  let scale = cap(SNAP_SCALE)
  const look = async s => {
    const img = await render(doc, page, s, region)
    const g = findGrid(img.context.getImageData(0, 0, img.width, img.height), pageToRegion(box, region, s, size))
    return g ? { g, viewport: img.viewport } : null
  }
  let hit = await look(scale)
  if (hit && hit.g.rowPitch < MIN_ROW_PX) {
    const sharper = cap(scale * (MIN_ROW_PX * 1.2) / hit.g.rowPitch)
    if (sharper > scale * 1.05) {
      const again = await look(sharper)
      if (again) { hit = again; scale = sharper }
    }
  }
  if (!hit) return null
  return { frame: regionToPage(hit.g, region, scale, size), rows: hit.g.rows, cols: hit.g.cols, check: checkRowNumbers(await numbersIn(page, hit.viewport), hit.g) }
}

// The control image: the part of the page around the frame, with the frame and its row lines.
async function controlImage(doc, page, size, frame, rows, agentFrame, file) {
  const region = gridRegion({
    x: Math.min(frame.x, agentFrame.x), y: Math.min(frame.y, agentFrame.y),
    w: Math.max(frame.x + frame.w, agentFrame.x + agentFrame.w) - Math.min(frame.x, agentFrame.x),
    h: Math.max(frame.y + frame.h, agentFrame.y + agentFrame.h) - Math.min(frame.y, agentFrame.y),
  }, size)
  const scale = IMAGE_PX / Math.max(region.w * size.width, region.h * size.height)
  const img = await render(doc, page, scale, region)
  const ctx = img.context
  const px = b => pageToRegion(b, region, scale, size)
  const a = px(agentFrame)
  ctx.setLineDash([8, 6])
  ctx.strokeStyle = 'rgba(230, 120, 0, 0.9)'
  ctx.lineWidth = 2
  ctx.strokeRect(a.x, a.y, a.w, a.h)
  ctx.setLineDash([])
  const f = px(frame)
  ctx.strokeStyle = 'rgba(0, 150, 160, 0.9)'
  ctx.lineWidth = 1
  for (let i = 1; i < rows; i++) {
    const y = f.y + (f.h * i) / rows
    ctx.beginPath(); ctx.moveTo(f.x, y); ctx.lineTo(f.x + f.w, y); ctx.stroke()
  }
  ctx.lineWidth = 2
  ctx.strokeRect(f.x, f.y, f.w, f.h)
  writeFileSync(file, await img.canvas.encode('png'))
}

// A piece of the symbol key: the page around the box, and which sides of the box cut through
// something.
async function legendControl(doc, page, size, frame, file) {
  const region = gridRegion(frame, size)
  const scale = IMAGE_PX / Math.max(region.w * size.width, region.h * size.height)
  const img = await render(doc, page, scale, region)
  const f = pageToRegion(frame, region, scale, size)
  const cuts = cutSides(img.context.getImageData(0, 0, img.width, img.height), f)
  img.context.strokeStyle = 'rgba(0, 150, 160, 0.9)'
  img.context.lineWidth = 2
  img.context.strokeRect(f.x, f.y, f.w, f.h)
  writeFileSync(file, await img.canvas.encode('png'))
  return cuts
}

async function snapRecipe(rdir) {
  const meta = readJson(join(rdir, 'meta.json'))
  const answer = readJson(join(rdir, 'svar.json'))
  const errors = answerErrors(answer, meta)
  if (errors.length) { console.log(`${meta.title}: svar.json har feil: ${errors.join('; ')}`); return }
  const { bytes } = await pdfBytes(meta.file_id, meta.sha)
  const doc = await openPdf(bytes)
  const out = []
  for (const [i, c] of (meta.legends_only ? [] : answer.charts).entries()) {
    const page = await doc.getPage(c.page)
    const size = meta.sizes[c.page]
    const img = meta.images[c.page]
    const pts = c.corners ?? [[c.box[0], c.box[1]], [c.box[2], c.box[3]]]
    const xs = pts.map(p => p[0] / img.width), ys = pts.map(p => p[1] / img.height)
    const agentFrame = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    let found = await findAround(doc, page, size, agentFrame)
    // Part of a larger grid (the bottom 12 rounds of a chart that is also used whole): snap
    // grows the frame by up to 3 rows. When the reader's box itself spans the rows the answer
    // gives, the frame is cut to those rows on the grid's own lines.
    if (found && c.rows < found.rows) found = partOf(found, agentFrame, c.rows) ?? found
    const image = `kontroll-${i + 1}.png`
    await controlImage(doc, page, size, found?.frame ?? agentFrame, found?.rows ?? c.rows, agentFrame, join(rdir, image))
    out.push({ key: chartKey(c), label: c.label.trim(), page: c.page, found: !!found, frame: found?.frame ?? null, rows: found?.rows ?? null, cols: found?.cols ?? null, check: found?.check ?? null, image })
    const what = found
      ? `fant ${found.rows} rader${found.rows !== c.rows ? ` (svaret sier ${c.rows})` : ''}${found.check && !found.check.agree ? `, ${found.check.text}` : ''}`
      : 'fant ikke rutenettet'
    console.log(`${meta.title} · ${c.label}: ${what} → ${image}`)
  }
  // The key is not fastened to anything: the control image shows the box as it stands.
  for (const [i, l] of (answer.legends ?? []).entries()) {
    const image = `kontroll-forklaring-${i + 1}.png`
    const cuts = await legendControl(doc, await doc.getPage(l.page), meta.sizes[l.page], legendPlace(l, meta.images[l.page]).frame, join(rdir, image))
    out.push({ key: legendKey(l), label: l.label.trim(), page: l.page, cuts, image })
    console.log(`${meta.title} · ${l.label.trim()}: ${cuts.length ? `rammen går gjennom noe ${cuts.join(', ')}` : 'rammen går klar av alt'} → ${image}`)
  }
  await doc.destroy()
  writeJson(join(rdir, 'snap.json'), out)
  if (!existsSync(join(rdir, 'snap-1.json'))) writeJson(join(rdir, 'snap-1.json'), out)
}

async function snap() {
  if (!arg || !existsSync(join(OUT, arg))) throw new Error('Oppgi runden, f.eks. runde-1 eller forklaring-1')
  const dir = join(OUT, arg)
  const ids = arg2 ? [arg2] : readdirSync(dir).filter(d => existsSync(join(dir, d, 'svar.json')) && !existsSync(join(dir, d, 'lagret.json')))
  for (const id of ids) await snapRecipe(join(dir, id))
}

// ---- save ----

async function save() {
  if (!arg || !existsSync(join(OUT, arg))) throw new Error('Oppgi runden, f.eks. runde-1 eller forklaring-1')
  const dir = join(OUT, arg)
  const hasSource = await columnExists('source')
  const hasQuad = await columnExists('quad')
  if (!hasSource && !dry) throw new Error('Migrering 042 er ikke kjørt (supabase/migrations/042_strikk_chart_source.sql). Ingenting er lagret.')
  const hasKind = await columnExists('kind')
  if (!hasKind && !dry) throw new Error(MIGRATION_043)
  if (hasSource && !hasKind) console.log('Migrering 043 er ikke kjørt: bare sjekk, ingenting kan lagres ennå.')
  if (!hasSource) console.log('Migrering 042 er ikke kjørt: bare sjekk, ingenting kan lagres ennå.')
  const ledger = readJson(LEDGER, {})
  const charts = await allCharts()
  const totals = { recipes: 0, charts: 0, legends: 0, noLegends: 0, firstHits: 0, needsYou: 0, none: 0, skipped: 0, invalid: 0 }
  for (const id of readdirSync(dir).filter(d => existsSync(join(dir, d, 'meta.json')))) {
    const rdir = join(dir, id)
    const meta = readJson(join(rdir, 'meta.json'))
    if (existsSync(join(rdir, 'lagret.json'))) continue
    if (!existsSync(join(rdir, 'svar.json'))) { console.log(`${meta.title}: mangler svar.json`); totals.invalid++; continue }
    const answer = readJson(join(rdir, 'svar.json'))
    const errors = answerErrors(answer, meta)
    const snaps = readJson(join(rdir, 'snap.json'), [])
    const only = meta.legends_only === true
    const final = errors.length ? { errors } : only ? { charts: [] } : finalCharts(answer, snaps, meta, { quad: hasQuad })
    const key = errors.length ? { legends: null } : finalLegends(answer, snaps, meta, { quad: hasQuad })
    const wrong = [...(final.errors ?? []), ...(key.errors ?? [])]
    if (wrong.length) { console.log(`${meta.title}: FEIL ${wrong.join('; ')}`); totals.invalid++; continue }
    const existing = charts.filter(c => c.oppskrift_id === id)
    const plan = only ? { skip: 'legends-only' } : writePlan(existing, meta.sha, final.charts, randomUUID)
    const keyPlan = key.legends ? writePlan(existing, meta.sha, key.legends, randomUUID, 'legend', plan.upsert?.length ?? 0) : { skip: 'not-read' }
    if (!touchesOnly(plan, existing, 'chart') || !touchesOnly(keyPlan, existing, 'legend')) {
      console.log(`${meta.title}: FEIL planen ville endre en ramme som ikke er Claude Codes egen av samme sort; ingenting lagret`)
      totals.invalid++
      continue
    }
    const why = { manual: 'Maria har egne rammer for denne versjonen', done: 'allerede lagret' }
    if (plan.skip && !only) { console.log(`${meta.title}: diagrammene hoppet over (${why[plan.skip]})`); totals.skipped++ }
    if (keyPlan.skip === 'not-read') console.log(`${meta.title}: svaret har ingen legends; symbolforklaringen tas med scan --legends`)
    else if (keyPlan.skip) console.log(`${meta.title}: symbolforklaringen hoppet over (${why[keyPlan.skip]})`)
    const saved = plan.skip ? [] : final.charts
    const savedKey = keyPlan.skip ? [] : key.legends
    const firstSnaps = readJson(join(rdir, 'snap-1.json'), [])
    const hits = saved.filter(c => firstSnapHit(c, firstSnaps)).length
    const unsure = [...saved, ...savedKey].filter(c => c.review)
    const remove = [...(plan.delete ?? []), ...(keyPlan.delete ?? [])]
    const removeOf = { chart: plan.delete ?? [], legend: keyPlan.delete ?? [] }
    if (!plan.skip || !keyPlan.skip) totals.recipes++
    totals.charts += saved.length; totals.legends += savedKey.length; totals.firstHits += hits; totals.needsYou += unsure.length
    if (!plan.skip && !saved.length) totals.none++
    if (!keyPlan.skip && !savedKey.length && (only || saved.length)) totals.noLegends++
    console.log(`${meta.title}: ${only ? '' : `${saved.length} diagrammer, ${hits} traff ved første snap, `}${savedKey.length} symbolforklaringer, ${unsure.length} «Trenger deg»${remove.length ? `, erstatter ${remove.length} eldre` : ''}`)
    for (const c of unsure) console.log(`  «${c.label}»: ${c.review}`)
    for (const s of snaps.filter(s => s.cuts?.length)) console.log(`  ${s.image}: rammen går gjennom noe ${s.cuts.join(', ')}`)
    if (dry) continue
    const now = new Date().toISOString()
    const rows = [...(plan.upsert ?? []), ...(keyPlan.upsert ?? [])].map(r => {
      const { quad, ...rest } = r
      return { ...rest, ...(hasQuad ? { quad } : {}), oppskrift_id: id, updated_at: now }
    })
    if (rows.length) {
      const { error } = await sb.from('strikk_chart').upsert(rows, { onConflict: 'id' })
      if (error) { console.log(`${meta.title}: lagring feilet: ${error.message}`); totals.invalid++; continue }
    }
    for (const [kind, ids] of Object.entries(removeOf)) {
      if (!ids.length) continue
      // Only Claude Code's own frames of this kind are ever in the plan; the filters make sure.
      const { error } = await sb.from('strikk_chart').delete().in('id', ids).eq('source', 'claude').eq('kind', kind)
      if (error) console.log(`${meta.title}: sletting av eldre rammer feilet: ${error.message}`)
    }
    writeJson(join(rdir, 'lagret.json'), { charts: rows.filter(r => r.kind === 'chart').map(r => r.id), legends: rows.filter(r => r.kind === 'legend').map(r => r.id), ...(plan.skip ? { skipped: plan.skip } : {}), first_snap_hits: hits, needs_you: unsure.length, at: now })
    const entry = { ...ledger[id] }
    if (!only) entry.status = plan.skip === 'manual' ? 'skip-manual' : plan.skip || saved.length ? 'saved' : 'no-charts'
    // Read for this version of the PDF; a new version is scanned again, and then this is gone.
    if (keyPlan.skip !== 'not-read' && entry.sha === meta.sha) {
      entry.legend_status = keyPlan.skip === 'manual' ? 'manual' : keyPlan.skip || savedKey.length ? 'saved' : 'none'
      entry.legends_none_reason = entry.legend_status === 'none' ? (answer.legends_none_reason?.trim() || null) : null
    }
    ledger[id] = entry
  }
  if (!dry) writeJson(LEDGER, ledger)
  console.log(`\n${dry ? 'Sjekk (ingenting lagret)' : 'Lagret'}: ${totals.recipes} oppskrifter, ${totals.charts} diagrammer, ${totals.firstHits} traff ved første snap, ${totals.legends} symbolforklaringer, ${totals.noLegends} med diagram uten symbolforklaring, ${totals.needsYou} «Trenger deg», ${totals.none} uten diagram, ${totals.skipped} hoppet over, ${totals.invalid} med feil.`)
}

// ---- status ----

async function status() {
  const ledger = readJson(LEDGER, {})
  const s = statusCounts(ledger, await allCharts())
  const taken = new Set(roundDirs().flatMap(d => readdirSync(join(OUT, d))))
  const left = Object.entries(ledger).filter(([id, e]) => e.status === 'candidates' && !taken.has(id)).length
  console.log(`Skannet: ${s.scanned}. Med diagram: ${s.withCharts}. Uten diagram: ${s.withoutCharts}. «Trenger deg»: ${s.needsYou}. Rammer fra en eldre PDF: ${s.olderPdf}.`)
  console.log(`Venter på lesing: ${s.waiting}, av dem ${left} utenfor en runde (${Math.ceil(left / ROUND_SIZE)} runder på ${ROUND_SIZE} igjen).`)
  const legendTakenNow = legendTaken()
  const legendLeft = Object.entries(ledger).filter(([id, e]) => e.legend_status === 'candidates' && !legendTakenNow.has(`${id} ${e.sha}`)).length
  console.log(`\nMed symbolforklaring: ${s.withLegend} oppskrifter, ${s.legendsNeedYou} forklaringer med «Trenger deg». Uten symbolforklaring i PDF-en: ${s.noLegend}. Ikke lest ennå: ${s.legendWaiting}, av dem ${legendLeft} klare for prepare --legends (${Math.ceil(legendLeft / ROUND_SIZE)} runder).`)
  if (s.missing.length) {
    console.log('Mangler symbolforklaring:')
    for (const m of s.missing) console.log(`  ${m.title}: ${m.reason}`)
  }
}

const commands = { scan, prepare, snap, save, status }
if (!commands[cmd]) throw new Error(`Ukjent kommando. Bruk: ${Object.keys(commands).join(', ')}`)
await commands[cmd]()
