import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ChartLayer, { type ChartItem } from './ChartLayer'
import { chartPosition } from '../_lib/chart-rows'
import { quadFromRect, type Quad } from '../_lib/chart-quad'

const frame = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }
const quad = quadFromRect(frame)
const item = (pos: ChartItem['pos'], text = 'Diagram A'): ChartItem => ({ id: 'ch1', frame, quad, rows: 4, text, pos })
const html = (items: ChartItem[], edit: { quad: Quad | null; rows: number; zoom: number } | null = null) =>
  renderToStaticMarkup(<ChartLayer aspect={1} items={items} edit={edit} onTap={() => {}} />)
// The y and height of a polygon, page ×1000.
const attr = (markup: string, tag: string, name: 'y' | 'height') => {
  const pts = new RegExp(`<polygon ${tag}[^>]* points="([^"]+)"`).exec(markup)?.[1]
  const ys = (pts ?? '').split(' ').map(p => Number(p.split(',')[1]))
  return name === 'y' ? Math.min(...ys) : Math.max(...ys) - Math.min(...ys)
}

describe('ChartLayer', () => {
  it('frames the current row, dims the rows knitted and leaves the rows above', () => {
    const link = { start: 10, repeat: false, flat: false }
    const out = html([item(chartPosition(link, 12, 4), 'Diagram A · rad 3 av 4')])
    // Row 3 of 4 is the second row from the top: y 0.3–0.4 of the page (×1000).
    expect(attr(out, 'data-chart-band="[^"]*"', 'y')).toBeCloseTo(300)
    expect(attr(out, 'data-chart-band="[^"]*"', 'height')).toBeCloseTo(100)
    // Rows 1 and 2 below it are dimmed: 0.4–0.6.
    expect(attr(out, 'data-chart-knitted="[^"]*"', 'y')).toBeCloseTo(400)
    expect(attr(out, 'data-chart-knitted="[^"]*"', 'height')).toBeCloseTo(200)
    expect(out).toContain('Diagram A · rad 3 av 4')
  })

  it('has no band before the start, and dims the whole chart when it is done', () => {
    const link = { start: 10, repeat: false, flat: false }
    const before = html([item(chartPosition(link, 9, 4))])
    expect(before).not.toContain('data-chart-band')
    expect(before).not.toContain('data-chart-knitted')
    const done = html([item(chartPosition(link, 14, 4))])
    expect(done).not.toContain('data-chart-band')
    expect(attr(done, 'data-chart-knitted="[^"]*"', 'height')).toBeCloseTo(400)
  })

  it('moves the band one row up when the counter goes one up', () => {
    const link = { start: 10, repeat: false, flat: false }
    const y = (v: number) => attr(html([item(chartPosition(link, v, 4))]), 'data-chart-band="[^"]*"', 'y')
    expect(y(11) - y(12)).toBeCloseTo(100)
  })

  it('draws the frame being marked with its row lines and four corners', () => {
    const out = html([], { quad, rows: 4, zoom: 1 })
    expect(out.match(/<line /g)).toHaveLength(3)
    expect(out.match(/data-chart-corner/g)).toHaveLength(4)
  })

  it('follows a slanted frame and keeps the handles the same size on screen when zoomed', () => {
    const slanted: Quad = [{ x: 0.1, y: 0.2 }, { x: 0.6, y: 0.25 }, { x: 0.6, y: 0.65 }, { x: 0.1, y: 0.6 }]
    const link = { start: 1, repeat: false, flat: false }
    const out = renderToStaticMarkup(<ChartLayer aspect={1} onTap={() => {}} edit={null}
      items={[{ ...item(chartPosition(link, 1, 4)), quad: slanted }]} />)
    // Row 1: the bottom quarter, from 0.5 to 0.6 on the left and 0.55 to 0.65 on the right.
    expect(out).toMatch(/data-chart-band="[^"]*" points="100,500 600,550 600,650 100,600"/)
    const zoomed = html([], { quad, rows: 4, zoom: 2 })
    expect(zoomed).toContain('width:13px')
  })
})
