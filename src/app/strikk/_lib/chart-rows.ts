// Which row of a chart the knitter is on, from the counter it is linked to. Row 1 is the
// bottom row of the chart. Pure, so the band in the PDF and the chart view agree.
import type { ChartLink } from './markup-ops'
import type { FrameRect } from './charts'

export type Edge = 'right' | 'left'

export type ChartPosition =
  // The linked counter is deleted.
  | { kind: 'no-counter' }
  | { kind: 'before'; startsAt: number }
  // pass: which time through the chart, from 1.
  | { kind: 'row'; row: number; rows: number; pass: number; edge: Edge }
  | { kind: 'done'; rows: number }

// Knitting in the round, every row starts at the right edge of the chart. Back and forth,
// right side rows (odd) start at the right and wrong side rows (even) at the left.
export function rowEdge(row: number, flat: boolean): Edge {
  return flat && row % 2 === 0 ? 'left' : 'right'
}

export function chartPosition(
  link: Pick<ChartLink, 'start' | 'repeat' | 'flat'>,
  value: number | null | undefined,
  rows: number,
): ChartPosition {
  if (value === null || value === undefined) return { kind: 'no-counter' }
  const n = Math.max(1, Math.floor(rows))
  const raw = value - link.start + 1
  if (raw < 1) return { kind: 'before', startsAt: link.start }
  if (!link.repeat && raw > n) return { kind: 'done', rows: n }
  const row = ((raw - 1) % n) + 1
  const pass = Math.floor((raw - 1) / n) + 1
  return { kind: 'row', row, rows: n, pass, edge: rowEdge(row, link.flat) }
}

// Row k of n inside the frame, as a fraction of the page. Row 1 is at the bottom.
export function rowBand(frame: FrameRect, rows: number, row: number): FrameRect {
  const h = frame.h / rows
  return { x: frame.x, y: frame.y + frame.h - row * h, w: frame.w, h }
}

// «rad 5 av 24 · 2. gang», «starter når Bol står på 37», «ferdig».
export function positionText(pos: ChartPosition, counterName: string | null): string {
  switch (pos.kind) {
    case 'no-counter': return 'velg teller på nytt'
    case 'before': return `starter når ${counterName ?? 'telleren'} står på ${pos.startsAt}`
    case 'done': return 'ferdig'
    case 'row': return `rad ${pos.row} av ${pos.rows}${pos.pass > 1 ? ` · ${pos.pass}. gang` : ''}`
  }
}
