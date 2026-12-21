import { describe, it, expect } from 'vitest'
import { checkRowNumbers, findGrid, gridRegion, pageHasGrid, pageToRegion, regionToPage, type Box, type Grid, type Numeral, type Pixels } from './chart-grid'

// ---- A small drawing kit: the test images are drawn here, not taken from recipes ----

type RGB = [number, number, number]
const BLACK: RGB = [0, 0, 0]

function canvas(w: number, h: number): Pixels & { data: Uint8ClampedArray } {
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) }
}

// A rectangle in continuous pixels; pixels it covers in part are blended (anti-aliasing).
function fill(img: ReturnType<typeof canvas>, x0: number, y0: number, x1: number, y1: number, c: RGB) {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(img.height, Math.ceil(y1)); y++) {
    const cy = Math.min(y + 1, y1) - Math.max(y, y0)
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(img.width, Math.ceil(x1)); x++) {
      const a = (Math.min(x + 1, x1) - Math.max(x, x0)) * cy
      if (a <= 0) continue
      const i = (y * img.width + x) * 4
      for (let k = 0; k < 3; k++) img.data[i + k] = img.data[i + k] * (1 - a) + c[k] * a
    }
  }
}

const FONT: Record<string, string> = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
  A: '010101111101101', D: '110101101101110', G: '111100101101111', I: '111010010010111', M: '101111111101101',
  R: '110101110101101', E: '111100110100111', T: '111010010010010', V: '101101101101010', N: '101111111111101',
}

// Text with its top left at (x, y), each dot s pixels.
function text(img: ReturnType<typeof canvas>, x: number, y: number, str: string, s: number, c: RGB = BLACK) {
  ;[...str].forEach((ch, n) => {
    const bits = FONT[ch]
    if (!bits) return
    for (let i = 0; i < 15; i++) {
      if (bits[i] === '1') fill(img, x + n * 4 * s + (i % 3) * s, y + Math.floor(i / 3) * s, x + n * 4 * s + (i % 3 + 1) * s, y + (Math.floor(i / 3) + 1) * s, c)
    }
  })
}

interface Spec {
  x: number; y: number; cols: number; rows: number; cw: number; ch: number
  line?: number; color?: RGB
  // A thicker line every n rows and columns, counted from the bottom and the right.
  thickEvery?: number; thick?: number; outer?: number
  // Rows from the top whose cells only go from column a to b (stepped edges).
  span?: (row: number) => [number, number]
}

// Draws the grid and gives where its outer lines are.
function grid(img: ReturnType<typeof canvas>, s: Spec): Box {
  const { x, y, cols, rows, cw, ch, line = 1, color = BLACK, thickEvery, thick = 3, outer = line } = s
  const widthOf = (k: number, n: number) => (k === 0 || k === n ? outer : thickEvery && k % thickEvery === 0 ? thick : line)
  if (s.span) {
    for (let r = 0; r < rows; r++) {
      const [a, b] = s.span(r)
      for (let c = a; c < b; c++) {
        const top = y + r * ch, left = x + c * cw
        const wTop = widthOf(rows - r, rows), wBottom = widthOf(rows - r - 1, rows)
        const wLeft = widthOf(cols - c, cols), wRight = widthOf(cols - c - 1, cols)
        fill(img, left - wLeft / 2, top - wTop / 2, left + cw + wRight / 2, top + wTop / 2, color)
        fill(img, left - wLeft / 2, top + ch - wBottom / 2, left + cw + wRight / 2, top + ch + wBottom / 2, color)
        fill(img, left - wLeft / 2, top - wTop / 2, left + wLeft / 2, top + ch + wBottom / 2, color)
        fill(img, left + cw - wRight / 2, top - wTop / 2, left + cw + wRight / 2, top + ch + wBottom / 2, color)
      }
    }
  } else {
    for (let r = 0; r <= rows; r++) {
      const w = widthOf(rows - r, rows), yy = y + r * ch
      fill(img, x - outer / 2, yy - w / 2, x + cols * cw + outer / 2, yy + w / 2, color)
    }
    for (let c = 0; c <= cols; c++) {
      const w = widthOf(cols - c, cols), xx = x + c * cw
      fill(img, xx - w / 2, y - outer / 2, xx + w / 2, y + rows * ch + outer / 2, color)
    }
  }
  return { x, y, w: cols * cw, h: rows * ch }
}

// Seeded, so a failing image can be drawn again.
function random(seed: number) {
  let s = seed
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
}

const grow = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d })

function expectGrid(found: Grid | null, truth: Box, rows: number, cols: number) {
  expect(found).not.toBeNull()
  const g = found!
  expect(g.rows).toBe(rows)
  expect(g.cols).toBe(cols)
  expect(Math.abs(g.x - truth.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(g.y - truth.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(g.x + g.w - (truth.x + truth.w))).toBeLessThanOrEqual(1)
  expect(Math.abs(g.y + g.h - (truth.y + truth.h))).toBeLessThanOrEqual(1)
}

// ---- The cases ----

describe('findGrid', () => {
  it('finds a grid of thin lines', () => {
    const img = canvas(480, 420)
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12 })
    expectGrid(findGrid(img, grow(t, 6)), t, 24, 30)
  })

  it('keeps the row height with a thicker line every 5th row', () => {
    const img = canvas(480, 420)
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12, thickEvery: 5, outer: 2 })
    expectGrid(findGrid(img, grow(t, 6)), t, 24, 30)
  })

  it('keeps the row height with a thicker line every 10th row', () => {
    const img = canvas(560, 500)
    const t = grid(img, { x: 50.5, y: 60.5, cols: 40, rows: 32, cw: 11, ch: 11, thickEvery: 10, thick: 2 })
    expectGrid(findGrid(img, grow(t, 5)), t, 32, 40)
  })

  it('finds coloured cells without lines', () => {
    const img = canvas(480, 400)
    const rnd = random(7)
    const palette: RGB[] = [[200, 60, 60], [60, 120, 200], [240, 200, 60]]
    const x = 50, y = 60, cw = 14, ch = 12, cols = 26, rows = 22
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      fill(img, x + c * cw, y + r * ch, x + (c + 1) * cw, y + (r + 1) * ch, palette[Math.floor(rnd() * 3)])
    }
    expectGrid(findGrid(img, grow({ x, y, w: cols * cw, h: rows * ch }, 4)), { x, y, w: cols * cw, h: rows * ch }, rows, cols)
  })

  it('finds grey anti-aliased lines at a spacing that is not a whole pixel', () => {
    const img = canvas(400, 320)
    const t = grid(img, { x: 40.3, y: 37.8, cols: 28, rows: 20, cw: 11.37, ch: 11.37, color: [150, 150, 150] })
    expectGrid(findGrid(img, grow(t, 5)), t, 20, 28)
  })

  it('ignores row numbers, a title and a legend inside the frame', () => {
    const img = canvas(520, 460)
    const t = grid(img, { x: 60.5, y: 70.5, cols: 30, rows: 24, cw: 12, ch: 12 })
    text(img, 60, 40, 'DIAGRAM A', 3)
    for (let n = 1; n <= 24; n++) text(img, t.x + t.w + 6, t.y + t.h - n * 12 + 2.5, String(n), 1.5)
    fill(img, 60, 390, 72, 402, BLACK)
    text(img, 80, 392, 'VRANG', 2)
    expectGrid(findGrid(img, { x: 30, y: 30, w: 460, h: 390 }), t, 24, 30)
  })

  it('finds the grid in a frame dragged too large, with text and a box beside it', () => {
    const img = canvas(560, 520)
    const t = grid(img, { x: 100.5, y: 100.5, cols: 28, rows: 22, cw: 12, ch: 12 })
    text(img, 100, 60, 'RETT', 3)
    fill(img, 100, 400, 160, 440, [120, 120, 120])
    text(img, 180, 410, 'MAT', 2)
    expectGrid(findGrid(img, grow(t, 45)), t, 22, 28)
  })

  it('finds the whole grid in a frame dragged too small', () => {
    const img = canvas(480, 420)
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12 })
    expectGrid(findGrid(img, grow(t, -24)), t, 24, 30)
  })

  it('takes stepped edges, where the top rows are narrower', () => {
    const img = canvas(480, 420)
    const span = (r: number): [number, number] => (r < 2 ? [4, 26] : r < 4 ? [2, 28] : [0, 30])
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12, span })
    expectGrid(findGrid(img, grow(t, 6)), t, 24, 30)
  })

  it('is not led astray by symbols in the cells', () => {
    const img = canvas(480, 420)
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12 })
    const rnd = random(3)
    for (let r = 0; r < 24; r++) for (let c = 0; c < 30; c++) {
      const v = rnd(), cx = t.x + c * 12, cy = t.y + r * 12
      if (v < 0.25) for (let i = 2; i < 10; i++) { fill(img, cx + i, cy + i, cx + i + 1, cy + i + 1, BLACK); fill(img, cx + 11 - i, cy + i, cx + 12 - i, cy + i + 1, BLACK) }
      else if (v < 0.45) fill(img, cx + 4, cy + 4, cx + 8, cy + 8, BLACK)
    }
    expectGrid(findGrid(img, grow(t, 6)), t, 24, 30)
  })

  it('does not take a repeat bracket under the chart for a row', () => {
    const img = canvas(480, 440)
    const t = grid(img, { x: 60.5, y: 50.5, cols: 30, rows: 24, cw: 12, ch: 12 })
    const bottom = t.y + t.h
    fill(img, t.x + 60, bottom + 11.5, t.x + 300, bottom + 12.5, BLACK)
    fill(img, t.x + 59.5, bottom + 4, t.x + 60.5, bottom + 12.5, BLACK)
    fill(img, t.x + 299.5, bottom + 4, t.x + 300.5, bottom + 12.5, BLACK)
    expectGrid(findGrid(img, { ...grow(t, 6), h: t.h + 30 }), t, 24, 30)
  })

  it('gives null for a table with uneven row heights', () => {
    const img = canvas(440, 300)
    const ys = [0, 14, 36, 50, 80, 98, 124, 138, 158, 190, 204].map(v => v + 40.5)
    for (const y of ys) fill(img, 40, y - 0.5, 400, y + 0.5, BLACK)
    for (let c = 0; c <= 6; c++) fill(img, 40.5 + c * 60 - 0.5, ys[0], 40.5 + c * 60 + 0.5, ys[ys.length - 1], BLACK)
    expect(findGrid(img, { x: 34, y: 34, w: 372, h: 216 })).toBeNull()
  })

  it('gives null for a page with no grid', () => {
    const img = canvas(300, 200)
    text(img, 20, 20, 'RETT MAT', 3)
    text(img, 20, 80, 'VRANG', 3)
    expect(findGrid(img)).toBeNull()
  })
})

describe('checkRowNumbers', () => {
  const g: Grid = { x: 60, y: 50, w: 360, h: 288, rows: 24, cols: 30, rowPitch: 12, colPitch: 12, confidence: 1 }
  const at = (n: number, side: 'left' | 'right' = 'right'): Numeral =>
    ({ value: n, x: side === 'right' ? g.x + g.w + 10 : g.x - 10, y: g.y + g.h - (n - 0.5) * 12 })

  it('agrees with numbers on every row, every 5th row, or odd and even on each side', () => {
    expect(checkRowNumbers(Array.from({ length: 24 }, (_, i) => at(i + 1)), g)).toEqual({ agree: true, top: 24 })
    expect(checkRowNumbers([1, 5, 10, 15, 20].map(n => at(n)), g)).toEqual({ agree: true, top: 20 })
    const odd = Array.from({ length: 12 }, (_, i) => at(2 * i + 1, 'right'))
    const even = Array.from({ length: 12 }, (_, i) => at(2 * i + 2, 'left'))
    expect(checkRowNumbers([...odd, ...even], g)).toEqual({ agree: true, top: 24 })
  })

  it('says so when the numbers go past the grid or are not on its rows', () => {
    expect(checkRowNumbers(Array.from({ length: 30 }, (_, i) => at(i + 1)), g)).toEqual({ agree: false, text: 'radnumrene går til 30' })
    expect(checkRowNumbers(Array.from({ length: 20 }, (_, i) => at(i + 1)), g)).toEqual({ agree: false, text: 'radnumrene slutter på 20' })
    const shifted = Array.from({ length: 10 }, (_, i) => ({ ...at(i + 1), y: at(i + 1).y - 8 }))
    expect(checkRowNumbers(shifted, g)).toEqual({ agree: false, text: 'radnumrene står ikke på radene' })
  })

  it('gives null with too few numbers beside the grid', () => {
    expect(checkRowNumbers([at(5)], g)).toBeNull()
    expect(checkRowNumbers([{ value: 3, x: 10, y: 100 }, { value: 4, x: 10, y: 90 }], g)).toBeNull()
  })
})

// ---- Whole pages ----

// A line of width w from (x0, y0) to (x1, y1), stamped in small steps.
function line(img: ReturnType<typeof canvas>, x0: number, y0: number, x1: number, y1: number, w: number, c: RGB = BLACK) {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2)
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n
    fill(img, x - w / 2, y - w / 2, x + w / 2, y + w / 2, c)
  }
}

// Running text in a proportional style: words of random letters with uneven gaps, so the
// letters do not line up in columns the way a monospaced font would.
function prose(img: ReturnType<typeof canvas>, x0: number, y0: number, x1: number, y1: number, seed: number) {
  const rnd = random(seed)
  const letters = Object.keys(FONT)
  for (let y = y0; y + 10 < y1; y += 15) {
    let x = x0 + rnd() * 6
    while (x < x1 - 40) {
      const len = 2 + Math.floor(rnd() * 7)
      for (let i = 0; i < len && x < x1 - 8; i++) {
        text(img, x, y, letters[Math.floor(rnd() * letters.length)], 2)
        x += 6 + Math.floor(rnd() * 3) + (rnd() < 0.3 ? 1 : 0)
      }
      x += 5 + rnd() * 4
    }
  }
}

describe('pageHasGrid', () => {
  const page = () => canvas(707, 1000)

  it('finds a chart on a page of text', () => {
    const img = page()
    prose(img, 60, 60, 650, 380, 1)
    grid(img, { x: 120.5, y: 420.5, cols: 30, rows: 24, cw: 10, ch: 10 })
    prose(img, 60, 700, 650, 950, 2)
    expect(pageHasGrid(img).grid).toBe(true)
  })

  it('finds coloured cells without lines', () => {
    const img = page()
    const rnd = random(9)
    const pal: RGB[] = [[200, 60, 60], [60, 120, 200], [240, 200, 60]]
    for (let r = 0; r < 26; r++) for (let c = 0; c < 34; c++) fill(img, 100 + c * 12, 300 + r * 12, 100 + (c + 1) * 12, 300 + (r + 1) * 12, pal[Math.floor(rnd() * 3)])
    expect(pageHasGrid(img).grid).toBe(true)
  })

  it('finds a chart photographed 3° askew', () => {
    const img = page()
    const a = (3 * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
    const at = (gx: number, gy: number) => [150 + gx * 11 * cos - gy * 11 * sin, 300 + gx * 11 * sin + gy * 11 * cos]
    for (let r = 0; r <= 30; r++) { const [x0, y0] = at(0, r), [x1, y1] = at(36, r); line(img, x0, y0, x1, y1, 1.2, [70, 70, 70]) }
    for (let c = 0; c <= 36; c++) { const [x0, y0] = at(c, 0), [x1, y1] = at(c, 30); line(img, x0, y0, x1, y1, 1.2, [70, 70, 70]) }
    expect(pageHasGrid(img).grid).toBe(true)
  })

  it('leaves out a page of text and a page with a photo', () => {
    const textPage = page()
    prose(textPage, 60, 60, 650, 950, 3)
    expect(pageHasGrid(textPage).grid).toBe(false)
    const photo = page()
    const rnd = random(11)
    for (let i = 0; i < 4000; i++) {
      const x = 80 + rnd() * 520, y = 200 + rnd() * 520, s = 2 + rnd() * 14, v = rnd() * 255
      fill(photo, x, y, x + s, y + s * (0.5 + rnd()), [v, v * 0.9, v * 0.8])
    }
    expect(pageHasGrid(photo).grid).toBe(false)
  })
})

describe('gridRegion', () => {
  const size = { width: 595, height: 842 }
  it('draws a margin of at least 24 points, kept on the page', () => {
    const r = gridRegion({ x: 0.02, y: 0.5, w: 0.1, h: 0.05 }, size)
    expect(r.x).toBe(0)
    expect(r.y).toBeCloseTo(0.5 - 24 / 842)
    expect(r.y + r.h).toBeCloseTo(0.55 + 24 / 842)
  })
  it('turns pixels of the region into page fractions and back', () => {
    const region = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
    const b = { x: 0.15, y: 0.3, w: 0.2, h: 0.1 }
    const px = pageToRegion(b, region, 2.5, size)
    const back = regionToPage(px, region, 2.5, size)
    for (const k of ['x', 'y', 'w', 'h'] as const) expect(back[k]).toBeCloseTo(b[k], 12)
  })
})
