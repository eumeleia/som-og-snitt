// Drawing a part of a PDF page on a canvas of its own: the chart view and «Finn rutene».
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { FrameRect } from '../_lib/charts'

const TAG = '[strikk-chart] render'

export function freeCanvas(c: HTMLCanvasElement) {
  // Zeroing the size is what makes Safari give the backing memory back.
  c.width = 0
  c.height = 0
  c.remove()
}

// rect: page fractions. scale: device px per PDF point.
export async function drawRegion(doc: PDFDocumentProxy, num: number, size: { width: number; height: number }, rect: FrameRect, scale: number,
  onTask?: (t: RenderTask) => void): Promise<HTMLCanvasElement | null> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(rect.w * size.width * scale))
  canvas.height = Math.max(1, Math.round(rect.h * size.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) { freeCanvas(canvas); return null }
  try {
    const page = await doc.getPage(num)
    const viewport = page.getViewport({ scale, offsetX: -rect.x * size.width * scale, offsetY: -rect.y * size.height * scale })
    const task = page.render({ canvas, canvasContext: ctx, viewport })
    onTask?.(task)
    await task.promise
    return canvas
  } catch (err) {
    freeCanvas(canvas)
    if ((err as { name?: string })?.name !== 'RenderingCancelledException') console.error(TAG, num, err)
    return null
  }
}
