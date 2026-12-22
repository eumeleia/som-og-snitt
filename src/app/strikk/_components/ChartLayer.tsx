'use client'

// The charts on one PDF page: the frame, the chart darkened but for the row being knitted,
// and a label.
// While a frame is being marked: the frame with its row lines and corner handles.
import { memo } from 'react'
import type { ChartPosition } from '../_lib/chart-rows'
import type { FrameRect } from '../_lib/charts'
import { aboveQuad, belowQuad, pathAttr, pointsAttr, rowLines, type Quad } from '../_lib/chart-quad'

const VB = 1000
// Teal, which neither a marker colour nor the size mark (violet) is.
export const CHART_COLOR = '#0E7490'
// How dark everything but the row being knitted is: black at this opacity.
export const DIM_OPACITY = 0.35
// Corner handle on screen, CSS px at 100 % zoom.
const HANDLE_PX = 26

export interface ChartItem {
  id: string
  // The box around the frame, for the label.
  frame: FrameRect
  quad: Quad
  rows: number
  // The label text, e.g. «Diagram A · rad 5 av 24».
  text: string
  // Null when the chart is not linked to a counter in this project.
  pos: ChartPosition | null
}

// zoom: how much Safari has zoomed the page (visualViewport.scale), so the handles and lines
// of the frame being marked stay the same size on screen. lines: false for a piece of the
// symbol key, which has no rows.
export interface FrameEdit { quad: Quad | null; rows: number; lines?: boolean; zoom: number }

interface Props {
  aspect: number
  items: ChartItem[]
  edit: FrameEdit | null
  onTap: (chartId: string) => void
}

function ChartLayer({ aspect, items, edit, onTap }: Props) {
  const Y = (v: number) => v * VB * aspect
  const X = (v: number) => v * VB
  const pts = (q: Quad) => pointsAttr(q, X, Y)
  const px = edit ? 1 / edit.zoom : 1
  return (
    <div data-chart-layer className="absolute inset-0 pointer-events-none">
      <svg viewBox={`0 0 ${VB} ${VB * aspect}`} className="absolute inset-0 w-full h-full">
        {items.map(({ id, quad, rows, pos }) => {
          // Only within the frame, so the text around it reads as before. No line is drawn
          // then: the frame's would lie along the ends of the row.
          const dark = pos?.kind === 'done' ? [quad]
            : pos?.kind === 'row' ? [aboveQuad(quad, rows, pos.row), belowQuad(quad, rows, pos.row)].filter(q => q !== null)
            : null
          return (
            <g key={id} data-chart={id}>
              {dark ? (
                dark.length > 0 && <path data-chart-dim d={pathAttr(dark, X, Y)} fill="#000000" fillOpacity={DIM_OPACITY} />
              ) : (
                <polygon points={pts(quad)} fill="none"
                  stroke={CHART_COLOR} strokeWidth={1.5} strokeOpacity={0.7} strokeDasharray={pos ? undefined : '6 4'} />
              )}
            </g>
          )
        })}
        {edit?.quad && (
          <g data-chart-edit>
            <polygon points={pts(edit.quad)} fill={CHART_COLOR} fillOpacity={0.06}
              stroke={CHART_COLOR} strokeWidth={1.5 * px} vectorEffect="non-scaling-stroke" />
            {edit.lines !== false && rowLines(edit.quad, edit.rows).map(([a, b], i) => (
              <line key={i} x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)}
                stroke={CHART_COLOR} strokeWidth={px} strokeOpacity={0.9} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        )}
      </svg>
      {/* A ring with a cross in the middle, so the corner of the grid shows through. */}
      {edit?.quad && edit.quad.map((c, i) => (
        <span key={i} data-chart-corner={i} aria-hidden className="absolute rounded-full"
          style={{
            left: `${c.x * 100}%`, top: `${c.y * 100}%`,
            width: HANDLE_PX * px, height: HANDLE_PX * px, transform: 'translate(-50%, -50%)',
            border: `${2 * px}px solid ${CHART_COLOR}`, boxShadow: `0 0 0 ${px}px #FFFFFF`,
          }}>
          <span className="absolute left-1/2 top-0 bottom-0" style={{ width: px, marginLeft: -px / 2, backgroundColor: CHART_COLOR }} />
          <span className="absolute top-1/2 left-0 right-0" style={{ height: px, marginTop: -px / 2, backgroundColor: CHART_COLOR }} />
        </span>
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
