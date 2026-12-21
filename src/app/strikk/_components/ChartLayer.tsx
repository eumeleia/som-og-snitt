'use client'

// The charts on one PDF page: the frame, the band for the row being knitted and a label.
// While a frame is being marked: the frame with its row lines and corner handles.
import { memo } from 'react'
import { rowBand, type ChartPosition } from '../_lib/chart-rows'
import type { FrameRect } from '../_lib/charts'

const VB = 1000
// Teal, which neither a marker colour nor the size mark (violet) is.
export const CHART_COLOR = '#0E7490'

export interface ChartItem {
  id: string
  frame: FrameRect
  rows: number
  // The label text, e.g. «Diagram A · rad 5 av 24».
  text: string
  // Null when the chart is not linked to a counter in this project.
  pos: ChartPosition | null
}

export interface FrameEdit { rect: FrameRect | null; rows: number }

interface Props {
  aspect: number
  items: ChartItem[]
  edit: FrameEdit | null
  onTap: (chartId: string) => void
}

function ChartLayer({ aspect, items, edit, onTap }: Props) {
  const Y = (v: number) => v * VB * aspect
  const X = (v: number) => v * VB
  return (
    <div data-chart-layer className="absolute inset-0 pointer-events-none">
      <svg viewBox={`0 0 ${VB} ${VB * aspect}`} className="absolute inset-0 w-full h-full">
        {items.map(({ id, frame: f, rows, pos }) => {
          const done = pos?.kind === 'done'
          const row = pos?.kind === 'row' ? pos.row : null
          const knitted = row !== null && row > 1 ? { top: rowBand(f, rows, row - 1).y, bottom: f.y + f.h } : null
          const band = row !== null ? rowBand(f, rows, row) : null
          return (
            <g key={id} data-chart={id}>
              {(done || knitted) && (
                <rect data-chart-knitted x={X(f.x)} width={X(f.w)}
                  y={Y(done ? f.y : knitted!.top)} height={Y(done ? f.h : knitted!.bottom - knitted!.top)}
                  fill="#FFFFFF" fillOpacity={0.6} />
              )}
              <rect x={X(f.x)} y={Y(f.y)} width={X(f.w)} height={Y(f.h)} fill="none"
                stroke={CHART_COLOR} strokeWidth={1.5} strokeOpacity={0.7} strokeDasharray={pos ? undefined : '6 4'} />
              {band && (
                <rect data-chart-band x={X(band.x) - 2} y={Y(band.y)} width={X(band.w) + 4} height={Y(band.h)}
                  fill={CHART_COLOR} fillOpacity={0.1} stroke={CHART_COLOR} strokeWidth={3} />
              )}
            </g>
          )
        })}
        {edit?.rect && (
          <g data-chart-edit>
            <rect x={X(edit.rect.x)} y={Y(edit.rect.y)} width={X(edit.rect.w)} height={Y(edit.rect.h)}
              fill={CHART_COLOR} fillOpacity={0.06} stroke={CHART_COLOR} strokeWidth={2} />
            {Array.from({ length: Math.max(0, edit.rows - 1) }, (_, i) => {
              const y = edit.rect!.y + (edit.rect!.h * (i + 1)) / edit.rows
              return <line key={i} x1={X(edit.rect!.x)} x2={X(edit.rect!.x + edit.rect!.w)} y1={Y(y)} y2={Y(y)}
                stroke={CHART_COLOR} strokeWidth={1} strokeOpacity={0.9} />
            })}
          </g>
        )}
      </svg>
      {edit?.rect && (['tl', 'tr', 'bl', 'br'] as const).map(c => (
        <span key={c} data-chart-corner={c} aria-hidden
          className="absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 bg-white shadow"
          style={{
            borderColor: CHART_COLOR,
            left: `${(c === 'tl' || c === 'bl' ? edit.rect!.x : edit.rect!.x + edit.rect!.w) * 100}%`,
            top: `${(c === 'tl' || c === 'tr' ? edit.rect!.y : edit.rect!.y + edit.rect!.h) * 100}%`,
          }} />
      ))}
      {items.map(({ id, frame: f, text }) => (
        // Above the frame, or just inside it when the frame starts at the top of the page.
        <button key={id} type="button" data-chart-label={id}
          onPointerDown={e => e.stopPropagation()}
          onClick={() => onTap(id)}
          className="absolute pointer-events-auto max-w-[90%] truncate px-2 py-0.5 rounded-full text-white text-[11px] leading-tight shadow"
          style={{
            backgroundColor: CHART_COLOR,
            left: `${f.x * 100}%`,
            top: `${f.y * 100}%`,
            transform: f.y > 0.03 ? 'translateY(calc(-100% - 2px))' : 'translateY(2px)',
          }}>
          {text}
        </button>
      ))}
    </div>
  )
}

export default memo(ChartLayer)
