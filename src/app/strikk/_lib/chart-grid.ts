// Strikk › Diagrammer › «Finn rutene»: finds the grid of a knitting chart in an image of the
// part of the page around a frame. No imports, so the tests, the browser and Node scripts can
// all load it (like extraction.ts).
//
// Coordinates are continuous pixels: pixel (x, y) covers [x, x+1) × [y, y+1). A grid line is
// at the middle of the drawn line, or at the border between two cells of different colour.
//
// How: an edge is a colour step between neighbouring pixels. Per axis, the spacing of the
// lines comes from the autocorrelation of the edge count per pixel row (or column); from a
// line near the middle of the frame the lines are then followed outward one step at a time.
// Only long runs of edge pixels count as line, so text, row numbers and symbols in the cells
// do not. A row only counts when lines cross it, so a repeat bracket under the chart does
// not either. Anything uncertain gives null.

export interface Pixels { width: number; height: number; data: ArrayLike<number> }
export interface Box { x: number; y: number; w: number; h: number }
export interface Grid extends Box {
  rows: number
  cols: number
  rowPitch: number
  colPitch: number
  // 0–1; below 0.5 the answer is null instead.
  confidence: number
}

// Colour step that is an edge: the largest difference of R, G and B, 0–255.
const EDGE = 20
const MIN_PITCH = 5
// How many lines the grid may reach past the frame (a frame dragged a little too small).
// Further out, the frame is taken to mean part of a larger grid.
const REACH = 3
// Largest spread of the lines around even spacing, as a share of the spacing.
const MAX_RESID = 0.08
const MIN_ACF = 0.2
// Share of the lines inside the grid that must be found (cells without lines lack a border
// where two neighbouring cells have the same colour).
const MIN_STRONG = 0.7
// Share of the crossing lines a row or column must have to count, and the share of inner
// rows and columns allowed below it.
const MIN_BAND = 0.25
const MAX_WEAK_BANDS = 0.3
// Where a line crosses another, the colour does not change across it, so the edge along a
// line breaks at every crossing. Breaks up to this many pixels do not end a run.
const GAP = 3

interface Edges { w: number; h: number; hor: Uint8Array; ver: Uint8Array }

// hor[y·w + x]: an edge between (x, y−1) and (x, y), that is at y. ver: between (x−1, y) and (x, y).
function edges(img: Pixels): Edges {
  const { width: w, height: h, data: d } = img
  const hor = new Uint8Array(w * h)
  const ver = new Uint8Array(w * h)
  const diff = (a: number, b: number) =>
    Math.max(Math.abs(d[a] - d[b]), Math.abs(d[a + 1] - d[b + 1]), Math.abs(d[a + 2] - d[b + 2]))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (y > 0 && diff(i, i - w * 4) > EDGE) hor[y * w + x] = 1
      if (x > 0 && diff(i, i - 4) > EDGE) ver[y * w + x] = 1
    }
  }
  return { w, h, hor, ver }
}

// Lines across one axis: n boundaries along it, cross pixels across it.
interface Axis { n: number; cross: number; at: (i: number, c: number) => number }
const rowsAxis = (e: Edges): Axis => ({ n: e.h, cross: e.w, at: (i, c) => e.hor[i * e.w + c] })
const colsAxis = (e: Edges): Axis => ({ n: e.w, cross: e.h, at: (i, c) => e.ver[c * e.w + i] })

// The spacing of the lines and how clearly it repeats. Thicker lines every 5th or 10th row
// make 5 or 10 times the spacing repeat best, so the smallest spacing that fits into the
// best one is taken.
function pitchOf(prof: Float64Array): { p: number; r: number } | null {
  const n = prof.length
  // Smoothed, so lines at a spacing that is not a whole pixel still line up at the spacing.
  const sm = prof.map((v, i) => (2 * v + (prof[i - 1] ?? v) + (prof[i + 1] ?? v)) / 4)
  let mean = 0
  for (const v of sm) mean += v
  mean /= n
  const f = sm.map(v => v - mean)
  let r0 = 0
  for (const v of f) r0 += v * v
  const maxL = Math.floor(n / 2)
  if (r0 === 0 || maxL < MIN_PITCH + 1) return null
  const r = new Float64Array(maxL + 2)
  for (let L = MIN_PITCH - 1; L <= maxL + 1; L++) {
    let s = 0
    for (let i = 0; i + L < n; i++) s += f[i] * f[i + L]
    r[L] = s / r0
  }
  const peaks: number[] = []
  for (let L = MIN_PITCH; L <= maxL; L++) if (r[L] > 0 && r[L] > r[L - 1] && r[L] >= r[L + 1]) peaks.push(L)
  if (!peaks.length) return null
  const best = peaks.reduce((a, b) => (r[b] > r[a] ? b : a))
  let p = best
  for (const L of peaks) {
    if (L >= best) break
    const k = Math.round(best / L)
    if (k >= 2 && Math.abs(best / k - L) <= 1 && r[L] >= 0.5 * r[best]) { p = L; break }
  }
  const den = r[p - 1] - 2 * r[p] + r[p + 1]
  const d = den < 0 ? (r[p - 1] - r[p + 1]) / (2 * den) : 0
  return { p: p + Math.max(-0.5, Math.min(0.5, d)), r: r[p] }
}

interface Line { pos: number; s: number }

interface AxisFit {
  // Line positions, first to last, evenly spaced from the fit.
  lines: number[]
  p: number
  acf: number
  resid: number
  strong: number
}

// One axis: the lines between cross pixels c0–c1, followed out from the middle of the frame
// (along h0–h1). minRun: shortest run of edge pixels that is line, not text.
function fitAxis(ax: Axis, cross: [number, number], along: [number, number], minRun: number | ((p: number) => number),
  forced?: { p: number; r: number }): AxisFit | null {
  const c0 = Math.max(0, Math.floor(cross[0])), c1 = Math.min(ax.cross, Math.ceil(cross[1]))
  const len = c1 - c0
  if (len < 2) return null
  let pitch = forced ?? null
  if (!pitch) {
    const prof = new Float64Array(ax.n)
    for (let i = 1; i < ax.n; i++) {
      let s = 0
      for (let c = c0; c < c1; c++) s += ax.at(i, c)
      prof[i] = s
    }
    pitch = pitchOf(prof)
  }
  if (!pitch) return null
  const p = pitch.p
  const run = typeof minRun === 'number' ? minRun : minRun(p)

  const memo = new Map<number, number>()
  const count = (i: number) => {
    if (i < 1 || i >= ax.n) return 0
    const hit = memo.get(i)
    if (hit !== undefined) return hit
    let total = 0, cur = 0, gap = 0
    for (let c = c0; c <= c1; c++) {
      if (c < c1 && ax.at(i, c)) { cur += 1 + (cur > 0 ? gap : 0); gap = 0; continue }
      if (cur > 0 && c < c1 && ++gap <= GAP) continue
      if (cur >= run) total += cur
      cur = 0
      gap = 0
    }
    memo.set(i, total)
    return total
  }
  const locate = (pred: number, step = p): Line => {
    let sum = 0, at = 0, max = 0
    for (let i = Math.ceil(pred - step / 4); i <= Math.floor(pred + step / 4); i++) {
      const v = count(i)
      sum += v; at += v * i; max = Math.max(max, v)
    }
    const s = max / len
    return s < 0.05 ? { pos: pred, s } : { pos: at / sum, s }
  }

  const [h0, h1] = along
  let anchor = -1, best = 0
  for (let i = Math.ceil(h0 + 0.2 * (h1 - h0)); i <= Math.floor(h1 - 0.2 * (h1 - h0)); i++) {
    const v = count(i)
    if (v > best) { best = v; anchor = i }
  }
  if (anchor < 0 || best / len < 0.1) return null

  // Every step out from the anchor, the found lines tell the spacing better than the
  // autocorrelation, so small errors in it do not add up.
  const lines = new Map<number, Line>([[0, locate(anchor)]])
  const start = lines.get(0)!.pos
  for (const dir of [1, -1]) {
    let k = 0, pos = start, pc = p, weak = 0
    for (;;) {
      k += dir
      const pred = pos + dir * pc
      if (pred < 0.5 || pred > ax.n - 0.5) break
      const l = locate(pred)
      lines.set(k, l)
      if (l.s >= 0.05) { pc = Math.abs(l.pos - start) / Math.abs(k); weak = 0 } else if (++weak > 6) break
      pos = l.pos
    }
  }

  const inside = [...lines.values()].filter(l => l.pos >= h0 && l.pos <= h1 && l.s > 0.05).map(l => l.s).sort((a, b) => a - b)
  if (!inside.length) return null
  const tau = Math.max(0.1, 0.3 * inside[Math.floor(inside.length / 2)])
  const lo0 = h0 - REACH * p - p / 4, hi0 = h1 + REACH * p + p / 4
  const ends: number[] = []
  for (const dir of [-1, 1]) {
    let k = 0, last = 0, weak = 0
    while (lines.has(k + dir)) {
      k += dir
      const l = lines.get(k)!
      if (l.pos < lo0 || l.pos > hi0) break
      if (l.s >= tau) { last = k; weak = 0 } else if (++weak >= 3) break
    }
    ends.push(last)
  }
  const [lo, hi] = ends
  const ks: number[] = [], ps: number[] = []
  for (let k = lo; k <= hi; k++) {
    const l = lines.get(k)!
    if (l.s >= tau) { ks.push(k); ps.push(l.pos) }
  }
  if (ks.length < 2) return null
  const m = ks.length
  const mk = ks.reduce((a, b) => a + b, 0) / m, mp = ps.reduce((a, b) => a + b, 0) / m
  let sxy = 0, sxx = 0
  for (let i = 0; i < m; i++) { sxy += (ks[i] - mk) * (ps[i] - mp); sxx += (ks[i] - mk) ** 2 }
  const b = sxy / sxx, a = mp - b * mk
  let ss = 0
  for (let i = 0; i < m; i++) ss += (ps[i] - (a + b * ks[i])) ** 2
  if (!forced) {
    // Lines between the lines found: the spacing found was a multiple of the real one (a
    // thicker line every 5th or 10th row repeats more clearly than the rows themselves).
    // Largest split first: a line 2½ rows from another sits between two lines.
    const own = ks.reduce((t, k) => t + lines.get(k)!.s, 0) / m
    for (const n of [10, 5, 4, 3, 2]) {
      if (b / n < MIN_PITCH) continue
      let mid = 0, cnt = 0, off = 0
      for (let k = lo; k < hi; k++) for (let j = 1; j < n; j++) {
        const pred = a + b * (k + j / n), l = locate(pred, b / n)
        mid += l.s; off = Math.max(off, l.s >= 0.05 ? Math.abs(l.pos - pred) : 0); cnt++
      }
      if (cnt && mid / cnt >= 0.5 * own && off <= b / n / 8) return fitAxis(ax, cross, along, minRun, { p: b / n, r: pitch.r })
    }
  }
  return {
    lines: Array.from({ length: hi - lo + 1 }, (_, i) => a + b * (lo + i)),
    p: b,
    acf: pitch.r,
    resid: Math.sqrt(ss / m),
    strong: m / (hi - lo + 1),
  }
}

// The share of the crossing lines (cross, at spacing q) that run through the band between
// two lines (a, b) along one axis, for most of its length (text beside the grid only reaches part way).
function bandCover(e: Edges, horizontalBand: boolean, a: number, b: number, cross: number[], q: number): number {
  const from = Math.ceil(a) + 1, to = Math.floor(b) - 1
  const span = to - from + 1
  if (span < 1) return 0
  let crossed = 0
  for (const c of cross) {
    const lo = Math.max(1, Math.round(c - q / 4)), hi = Math.round(c + q / 4)
    let hits = 0
    for (let t = from; t <= to; t++) {
      let any = false
      for (let i = lo; i <= hi && !any; i++) {
        any = horizontalBand
          ? i < e.w && t >= 0 && t < e.h && e.ver[t * e.w + i] === 1
          : i < e.h && t >= 0 && t < e.w && e.hor[i * e.w + t] === 1
      }
      if (any) hits++
    }
    if (hits >= 0.8 * span) crossed++
  }
  return crossed / cross.length
}

export function findGrid(img: Pixels, hint?: Box): Grid | null {
  const e = edges(img)
  const hb = hint ?? { x: 0, y: 0, w: img.width, h: img.height }
  const hx: [number, number] = [Math.max(0, hb.x), Math.min(img.width, hb.x + hb.w)]
  const hy: [number, number] = [Math.max(0, hb.y), Math.min(img.height, hb.y + hb.h)]
  const R = rowsAxis(e), C = colsAxis(e)

  // Rows first with the frame's width; then columns within the rows found, and both again
  // within each other, so row numbers and text beside the grid drop out.
  let ys = fitAxis(R, hx, hy, p => 0.6 * p)
  if (!ys) return null
  let xs = fitAxis(C, [ys.lines[0], ys.lines[ys.lines.length - 1]], hx, 0.8 * ys.p)
  if (!xs) return null
  ys = fitAxis(R, [xs.lines[0], xs.lines[xs.lines.length - 1]], hy, 0.8 * xs.p)
  if (!ys) return null
  xs = fitAxis(C, [ys.lines[0], ys.lines[ys.lines.length - 1]], hx, 0.8 * ys.p)
  if (!xs) return null

  let Y = ys.lines, X = xs.lines
  const rowCover = (r: number) => bandCover(e, true, Y[r], Y[r + 1], X, xs!.p)
  const colCover = (c: number) => bandCover(e, false, X[c], X[c + 1], Y, ys!.p)
  for (let round = 0; round < 2; round++) {
    while (Y.length > 2 && rowCover(0) < MIN_BAND) Y = Y.slice(1)
    while (Y.length > 2 && rowCover(Y.length - 2) < MIN_BAND) Y = Y.slice(0, -1)
    while (X.length > 2 && colCover(0) < MIN_BAND) X = X.slice(1)
    while (X.length > 2 && colCover(X.length - 2) < MIN_BAND) X = X.slice(0, -1)
  }
  const rows = Y.length - 1, cols = X.length - 1
  if (rows < 2 || cols < 2) return null
  let weak = 0
  for (let r = 1; r < rows - 1; r++) if (rowCover(r) < MIN_BAND) weak++
  for (let c = 1; c < cols - 1; c++) if (colCover(c) < MIN_BAND) weak++
  if (weak > MAX_WEAK_BANDS * Math.max(1, rows + cols - 4)) return null

  if (ys.resid > MAX_RESID * ys.p || xs.resid > MAX_RESID * xs.p) return null
  if (ys.strong < MIN_STRONG || xs.strong < MIN_STRONG) return null
  if (ys.acf < MIN_ACF || xs.acf < MIN_ACF) return null
  // An outer line at the edge of the image: the grid may go on past it.
  if (Y[0] < ys.p / 2 || Y[rows] > img.height - ys.p / 2 || X[0] < xs.p / 2 || X[cols] > img.width - xs.p / 2) return null

  const confidence = Math.min(1, ys.acf / 0.4, xs.acf / 0.4)
    * (1 - Math.max(ys.resid / ys.p, xs.resid / xs.p) / (2 * MAX_RESID))
    * Math.min(ys.strong, xs.strong)
  if (confidence < 0.5) return null
  return {
    x: X[0], y: Y[0], w: X[cols] - X[0], h: Y[rows] - Y[0],
    rows, cols, rowPitch: ys.p, colPitch: xs.p, confidence,
  }
}

// ---- Row numbers beside the grid ----

// A number from the text layer: its value and the middle of the text, same pixels as the grid.
export interface Numeral { value: number; x: number; y: number }

export type RowNumberCheck =
  | { agree: true; top: number }
  | { agree: false; text: string }

// Whether row numbers beside the grid (1 at the bottom row) agree with it. Null when there
// are too few to tell. Back and forth, odd rows are often numbered on one side and even rows
// on the other; each side is read on its own.
export function checkRowNumbers(numbers: Numeral[], g: Grid): RowNumberCheck | null {
  const p = g.rowPitch, q = g.colPitch
  const near = (n: Numeral, side: 'left' | 'right') =>
    // Above the grid as well: numbers that go on past its top row are the sign of a frame too small.
    n.y >= g.y - 8 * p && n.y <= g.y + g.h + p
    && (side === 'left' ? n.x < g.x && n.x >= g.x - 4 * q : n.x > g.x + g.w && n.x <= g.x + g.w + 4 * q)
  const sides = (['left', 'right'] as const)
    .map(side => numbers.filter(n => near(n, side) && Number.isInteger(n.value) && n.value > 0))
    .filter(list => new Set(list.map(n => n.value)).size >= 2)
  if (!sides.length) return null
  const bottom = g.y + g.h
  let top = 0
  for (const list of sides) {
    const m = list.length
    const mv = list.reduce((a, n) => a + n.value, 0) / m, my = list.reduce((a, n) => a + n.y, 0) / m
    let sxy = 0, sxx = 0
    for (const n of list) { sxy += (n.value - mv) * (n.y - my); sxx += (n.value - mv) ** 2 }
    const b = sxy / sxx, a = my - b * mv
    const off = Math.max(...list.map(n => Math.abs(n.y - (a + b * n.value))))
    // Row n is centred at bottom − (n − ½)·p.
    const onRows = Math.abs(b + p) <= 0.1 * p && off <= 0.3 * p && Math.abs(a - (bottom + p / 2)) <= 0.5 * p
    if (!onRows) return { agree: false, text: 'radnumrene står ikke på radene' }
    const values = [...new Set(list.map(n => n.value))].sort((x, y) => x - y)
    // The widest gap: numbered 1, 5, 10, 15, the step is 5.
    let step = 0
    for (let i = 1; i < values.length; i++) step = Math.max(step, values[i] - values[i - 1])
    const max = values[values.length - 1]
    if (max > g.rows) return { agree: false, text: `radnumrene går til ${max}` }
    // Numbered every `step` rows, the top one should be within a step of the top row.
    if (max + step <= g.rows) return { agree: false, text: `radnumrene slutter på ${max}` }
    top = Math.max(top, max)
  }
  return { agree: true, top }
}

// ---- Whole pages: is there a grid on it? ----

// A page is a candidate when, somewhere on it, lines repeat at an even spacing both down and
// across. Looked for in narrow strips, so a chart photographed a little askew still counts
// (over a strip 80 px wide a line at 3° moves 4 px). Lenient by design: a table or a grid
// that is not a chart may count; the reader sorts them out. Lines of text repeat down the
// page but not across it, so a page of text does not count.
const STRIP = 80
const STRIP_LEN = 240
const STRIP_STEP = 40
const MIN_PERIODS = 6
const PAGE_ACF = 0.3
// Only stretches of line this long count: the strokes of letters and the specks of a photo
// are shorter, the lines of a grid and the borders of coloured cells longer. A line at 3°
// still runs about 19 px along one pixel row.
const PAGE_RUN = 14

export interface PageGrid { grid: boolean; score: number; at: { x: number; y: number } | null }

// How clearly the strip's lines repeat (the autocorrelation at their spacing), or 0. The
// repeat must hold at twice the spacing too, which chance alignments do not.
function stripRepeat(ax: Axis, along: number, cross: number): number {
  const prof = new Float64Array(STRIP_LEN)
  for (let i = 0; i < STRIP_LEN; i++) {
    let total = 0, cur = 0, gap = 0
    for (let c = cross; c <= cross + STRIP; c++) {
      if (c < cross + STRIP && ax.at(along + i, c)) { cur += 1 + (cur > 0 ? gap : 0); gap = 0; continue }
      if (cur > 0 && c < cross + STRIP && ++gap <= GAP) continue
      if (cur >= PAGE_RUN) total += cur
      cur = 0
      gap = 0
    }
    prof[i] = total
  }
  const pitch = pitchOf(prof)
  if (!pitch || pitch.p > STRIP_LEN / MIN_PERIODS) return 0
  let mean = 0
  for (const v of prof) mean += v
  mean /= STRIP_LEN
  const acf = (lag: number) => {
    let s = 0, s0 = 0
    for (let i = 0; i < STRIP_LEN; i++) {
      const a = prof[i] - mean
      s0 += a * a
      if (i + lag < STRIP_LEN) s += a * (prof[i + lag] - mean)
    }
    return s0 ? s / s0 : 0
  }
  const twice = Math.max(acf(Math.floor(2 * pitch.p)), acf(Math.ceil(2 * pitch.p)))
  return twice >= 0.5 * pitch.r ? pitch.r : 0
}

export function pageHasGrid(img: Pixels): PageGrid {
  const e = edges(img)
  const R = rowsAxis(e), C = colsAxis(e)
  let best = 0
  let at: { x: number; y: number } | null = null
  // (x, y): the top left of a square of STRIP_LEN; lines across are looked for in a strip
  // down its middle, lines down in a strip across its middle.
  for (let y = 1; y + STRIP_LEN <= e.h; y += STRIP_STEP) {
    for (let x = 1; x + STRIP_LEN <= e.w; x += STRIP_STEP) {
      const mid = (STRIP_LEN - STRIP) / 2
      const down = stripRepeat(R, y, x + mid)
      if (down < PAGE_ACF) continue
      const score = Math.min(down, stripRepeat(C, x, y + mid))
      if (score > best) { best = score; at = { x: x + STRIP_LEN / 2, y: y + STRIP_LEN / 2 } }
    }
  }
  return { grid: best >= PAGE_ACF, score: best, at: best >= PAGE_ACF ? at : null }
}

// ---- Looking for the grid around a frame: what to draw, and back to the page ----

// The part of the page drawn around a frame (page fractions): the frame and a margin of
// 24 points or a fifth of the frame, whichever is larger, so a grid reaching past a frame
// dragged too small is drawn whole.
export function gridRegion(box: Box, size: { width: number; height: number }): Box {
  const mx = Math.max(24 / size.width, box.w * 0.2), my = Math.max(24 / size.height, box.h * 0.2)
  const x = Math.max(0, box.x - mx), y = Math.max(0, box.y - my)
  return { x, y, w: Math.min(1, box.x + box.w + mx) - x, h: Math.min(1, box.y + box.h + my) - y }
}

// A box in the pixels of the region drawn at `scale` px per point, as page fractions.
export function regionToPage(b: Box, region: Box, scale: number, size: { width: number; height: number }): Box {
  return {
    x: region.x + b.x / (size.width * scale), y: region.y + b.y / (size.height * scale),
    w: b.w / (size.width * scale), h: b.h / (size.height * scale),
  }
}

// The other way: page fractions in the pixels of the region.
export function pageToRegion(b: Box, region: Box, scale: number, size: { width: number; height: number }): Box {
  return {
    x: (b.x - region.x) * size.width * scale, y: (b.y - region.y) * size.height * scale,
    w: b.w * size.width * scale, h: b.h * size.height * scale,
  }
}
