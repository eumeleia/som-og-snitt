// «Finn rutene»: draws the part of the page around a chart frame with pdf.js and finds the
// grid in it (chart-grid.ts), and reads the row numbers beside it from the text layer.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { checkRowNumbers, findGrid, type Numeral, type RowNumberCheck } from '../_lib/chart-grid'
import { quadFromRect, type Quad } from '../_lib/chart-quad'
import type { FrameRect } from '../_lib/charts'
import { CANVAS_BUDGET, DETAIL_MAX, cappedScale, pageCanvasPixels } from './usePdfRendering'
import { drawRegion, freeCanvas } from './pdfRegion'

const TAG = '[strikk-chart] grid'
// Device px per PDF point to start with; a row is then 10 px at a row height of 4 points.
const SCALE = 2.5
// A row should be at least this many px for the lines to stand apart.
const MIN_ROW_PX = 10
// Around the frame, in points or as a share of the frame, whichever is larger, so a grid
// reaching past a frame dragged too small is drawn whole.
const MARGIN_PT = 24
const MARGIN = 0.2
const MIN_PX = 300_000

export interface FoundGrid { quad: Quad; rows: number; check: RowNumberCheck | null }

interface Pass { scale: number; region: FrameRect }

async function pass(doc: PDFDocumentProxy, num: number, size: { width: number; height: number }, box: FrameRect, p: Pass) {
  const canvas = await drawRegion(doc, num, size, p.region, p.scale)
  if (!canvas) return null
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const px = (fx: number) => (fx - p.region.x) * size.width * p.scale
    const py = (fy: number) => (fy - p.region.y) * size.height * p.scale
    return findGrid(img, { x: px(box.x), y: py(box.y), w: box.w * size.width * p.scale, h: box.h * size.height * p.scale })
  } finally {
    freeCanvas(canvas)
  }
}

// box: the frame's bounding box, as page fractions. Null when no grid is found (or there is
// no room on the canvas budget to look).
export async function findChartGrid(doc: PDFDocumentProxy, num: number, size: { width: number; height: number }, box: FrameRect): Promise<FoundGrid | null> {
  const mx = Math.max(MARGIN_PT / size.width, box.w * MARGIN), my = Math.max(MARGIN_PT / size.height, box.h * MARGIN)
  const x = Math.max(0, box.x - mx), y = Math.max(0, box.y - my)
  const region = { x, y, w: Math.min(1, box.x + box.w + mx) - x, h: Math.min(1, box.y + box.h + my) - y }
  const room = Math.min(DETAIL_MAX, CANVAS_BUDGET - pageCanvasPixels())
  if (room < MIN_PX) { console.warn(TAG, 'no canvas room', room); return null }

  let scale = cappedScale(SCALE, size, region, room)
  let g = await pass(doc, num, size, box, { scale, region })
  if (g && g.rowPitch < MIN_ROW_PX) {
    const sharper = cappedScale(scale * (MIN_ROW_PX * 1.2) / g.rowPitch, size, region, room)
    if (sharper > scale * 1.05) {
      const again = await pass(doc, num, size, box, { scale: sharper, region })
      if (again) { g = again; scale = sharper }
    }
  }
  if (!g) return null

  const toX = (px: number) => region.x + px / (size.width * scale)
  const toY = (py: number) => region.y + py / (size.height * scale)
  const rect = { x: toX(g.x), y: toY(g.y), w: g.w / (size.width * scale), h: g.h / (size.height * scale) }

  let check: RowNumberCheck | null = null
  try {
    const page = await doc.getPage(num)
    const viewport = page.getViewport({ scale, offsetX: -region.x * size.width * scale, offsetY: -region.y * size.height * scale })
    const tc = await page.getTextContent()
    const numbers: Numeral[] = []
    for (const it of tc.items) {
      if (!('str' in it)) continue
      const s = it.str.trim()
      if (!/^\d{1,3}$/.test(s)) continue
      // The middle of the text; transform[4], [5] is where its baseline starts.
      const [vx, vy] = viewport.convertToViewportPoint(it.transform[4] + it.width / 2, it.transform[5] + it.height / 2) as [number, number]
      numbers.push({ value: Number(s), x: vx, y: vy })
    }
    check = checkRowNumbers(numbers, g)
  } catch (err) {
    console.warn(TAG, 'text layer', err)
  }
  return { quad: quadFromRect(rect), rows: g.rows, check }
}
