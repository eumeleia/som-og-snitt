import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ChartLayer, { type ChartItem } from './ChartLayer'
import { chartPosition } from '../_lib/chart-rows'
import { quadFromRect, type Quad } from '../_lib/chart-quad'

const frame = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
const quad = quadFromRect(frame)
const item = (pos: ChartItem['pos'], text = 'Diagram A'): ChartItem => ({ id: 'ch1', frame, quad, rows: 4, text, pos })
const html = (items: ChartItem[], edit: { quad: Quad | null; rows: number; lines?: boolean; zoom: number } | null = null) =>
  renderToStaticMarkup(<ChartLayer aspect={1} items={items} edit={edit} onTap={() => {}} />)
// Whether a point is darkened: inside the dim path by the even-odd rule, read from its
// d attribute (sub-paths «Mx,y Lx,y … Z»), apart from the code that builds it.
const dimAt = (markup: string, tag: string, x: number, y: number) => {
  const d = new RegExp(`<path ${tag}[^>]* d="([^"]+)"`).exec(markup)?.[1]
  if (!d) return false
  let inside = false
  for (const sub of d.split('Z').filter(t => t.trim())) {
    const pts = sub.replace(/[ML]/g, ' ').trim().split(/\s+/).map(p => p.split(',').map(Number))
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j]
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}
const dim = (markup: string, x: number, y: number) => dimAt(markup, 'data-chart-dim', x, y)
const link = { start: 10, repeat: false, flat: false }

describe('ChartLayer', () => {
  it('darkens the chart but the row being knitted, and nothing outside the frame', () => {
    const out = html([item(chartPosition(link, 12, 4), 'Diagram A · rad 3 av 4')])
    // Row 3 of 4 is the second row from the top: y 300–400 (page ×1000), x 100–600.
    expect(dim(out, 350, 350)).toBe(false)
    expect(dim(out, 350, 250)).toBe(true)
    expect(dim(out, 350, 500)).toBe(true)
    // The text around the frame stays as it is.
    expect(dim(out, 50, 350)).toBe(false)
    expect(dim(out, 350, 650)).toBe(false)
    expect(out).toContain('fill-opacity="0.35"')
    // No line or colour over the row: the band and the frame's line are gone.
    expect(out).not.toContain('data-chart-band')
    expect(out).not.toMatch(/<polygon[^>]*stroke=/)
    expect(out).toContain('Diagram A · rad 3 av 4')
  })

  it('darkens nothing before the start, and the whole chart when it is done', () => {
    const before = html([item(chartPosition(link, 9, 4))])
    expect(before).not.toContain('data-chart-dim')
    expect(before).toMatch(/<polygon[^>]*stroke=/)
    const done = html([item(chartPosition(link, 14, 4))])
    for (const y of [250, 350, 450, 550]) expect(dim(done, 350, y)).toBe(true)
    expect(dim(done, 50, 350)).toBe(false)
  })

  it('moves the hole one row up when the counter goes one up, also on the first and top rows', () => {
    const at = (v: number, y: number) => dim(html([item(chartPosition(link, v, 4))]), 350, y)
    expect(at(10, 550)).toBe(false)
    expect(at(10, 450)).toBe(true)
    expect(at(11, 450)).toBe(false)
    expect(at(11, 550)).toBe(true)
    expect(at(13, 250)).toBe(false)
    expect(at(13, 350)).toBe(true)
  })

  it('draws the frame being marked with its row lines and four corners', () => {
    const out = html([], { quad, rows: 4, zoom: 1 })
    expect(out.match(/<line /g)).toHaveLength(3)
    expect(out.match(/data-chart-corner/g)).toHaveLength(4)
  })

  it('draws a piece of the symbol key being marked with its corners and no row lines', () => {
    const out = html([], { quad, rows: 1, lines: false, zoom: 1 })
    expect(out).not.toContain('<line ')
    expect(out.match(/data-chart-corner/g)).toHaveLength(4)
    expect(out).toContain('data-chart-edit')
  })

  it('follows a slanted frame and keeps the handles the same size on screen when zoomed', () => {
    const slanted: Quad = [{ x: 0.1, y: 0.2 }, { x: 0.6, y: 0.25 }, { x: 0.6, y: 0.65 }, { x: 0.1, y: 0.6 }]
    const out = renderToStaticMarkup(<ChartLayer aspect={1} onTap={() => {}} edit={null}
      items={[{ ...item(chartPosition({ ...link, start: 1 }, 1, 4)), quad: slanted }]} />)
    // Row 1: the bottom quarter, from 0.5 to 0.6 on the left and 0.55 to 0.65 on the right,
    // so 0.525 to 0.625 in the middle.
    expect(dim(out, 350, 575)).toBe(false)
    expect(dim(out, 350, 510)).toBe(true)
    expect(dim(out, 350, 640)).toBe(false)
    const zoomed = html([], { quad, rows: 4, zoom: 2 })
    expect(zoomed).toContain('width:13px')
  })
})
