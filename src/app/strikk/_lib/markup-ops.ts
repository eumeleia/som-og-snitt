// Shared by the page (to apply queued ops on top of server state) and by the op route
// (to merge them into the row). Every op is idempotent, so a retry after a lost response
// never changes the result.

export type Tool = 'marker' | 'pen' | 'eraser'

export interface Stroke {
  id: string
  page: number // 1-based
  tool: 'marker' | 'pen'
  color: string
  // Fraction of page width.
  width: number
  // Flat [x0, y0, x1, y1, ...], both relative to the page (0–1).
  points: number[]
}

export interface Counter {
  id: string
  name: string
  // Target row (målrad): the counter says so when value reaches exactly this row.
  total: number | null
  value: number
  // Recent counter_step op ids, so a retried step is counted once.
  applied?: string[]
}

// A note bound to a row of one counter, shown when the counter is on that row.
export interface CounterNote {
  id: string
  counter_id: string
  row_number: number
  note: string
}

// A chart (strikk_chart) linked to a counter in one project. The chart row is counter value
// − start + 1 (chart-rows.ts). flat: knitted back and forth, so even rows start at the left.
export interface ChartLink {
  id: string
  chart_id: string
  counter_id: string
  start: number
  repeat: boolean
  flat: boolean
}

// How many step ids each counter remembers. A retry only arrives after a lost response,
// long before this many newer steps could have landed on the same counter.
const APPLIED_LIMIT = 200

export type Op =
  | { type: 'stroke_add'; stroke: Stroke }
  // Kept so ops still queued on a device from before the partial eraser can be applied.
  | { type: 'stroke_delete'; id: string }
  // Replaces a stroke with what the eraser left of it (empty = fully erased).
  | { type: 'stroke_split'; id: string; parts: Stroke[] }
  // Undoes an erase: takes away what the eraser left (parts, by id) and puts the whole
  // stroke back where it was. Nothing happens if the stroke is already there.
  | { type: 'stroke_restore'; stroke: Stroke; parts: string[] }
  | { type: 'counter_add'; counter: Counter }
  | { type: 'counter_set'; id: string; value: number }
  // +1/−1 from a tap. Steps from two devices add up, unlike counter_set where the last
  // write wins.
  | { type: 'counter_step'; id: string; delta: number; opId: string }
  | { type: 'counter_delete'; id: string }
  // New name and total from «Endre»; the count itself is left as it is.
  | { type: 'counter_edit'; id: string; name: string; total: number | null }
  | { type: 'note_add'; note: CounterNote }
  | { type: 'note_edit'; id: string; row_number: number; note: string }
  | { type: 'note_delete'; id: string }
  // Adds the link, or replaces the one with the same id.
  | { type: 'chart_link_set'; link: ChartLink }
  | { type: 'chart_link_delete'; id: string }

export interface DocState {
  strokes: Stroke[]
  counters: Counter[]
  // Missing in a state from before row notes (and from a server without the note table).
  notes?: CounterNote[]
  // Missing in a state from before chart links (and from a server without the column).
  links?: ChartLink[]
}

export function applyOps(state: DocState, ops: Op[]): DocState {
  let strokes = state.strokes
  let counters = state.counters
  let notes = state.notes ?? []
  let links = state.links ?? []
  for (const op of ops) {
    switch (op.type) {
      case 'stroke_add':
        strokes = [...strokes.filter(s => s.id !== op.stroke.id), op.stroke]
        break
      case 'stroke_delete':
        strokes = strokes.filter(s => s.id !== op.id)
        break
      case 'stroke_split': {
        // Only while the stroke is still there: a retry after a lost response finds the
        // parts already in place, and a split from another device cannot bring erased
        // ink back.
        const i = strokes.findIndex(s => s.id === op.id)
        if (i === -1) break
        strokes = [...strokes.slice(0, i), ...op.parts, ...strokes.slice(i + 1)]
        break
      }
      case 'stroke_restore': {
        if (strokes.some(s => s.id === op.stroke.id)) break
        const drop = new Set(op.parts)
        const at = strokes.findIndex(s => drop.has(s.id))
        const rest = strokes.filter(s => !drop.has(s.id))
        strokes = at === -1 ? [...rest, op.stroke] : [...rest.slice(0, at), op.stroke, ...rest.slice(at)]
        break
      }
      case 'counter_add':
        if (!counters.some(c => c.id === op.counter.id)) counters = [...counters, op.counter]
        break
      case 'counter_set':
        counters = counters.map(c => (c.id === op.id ? { ...c, value: op.value } : c))
        break
      case 'counter_step':
        counters = counters.map(c => {
          if (c.id !== op.id || c.applied?.includes(op.opId)) return c
          return {
            ...c,
            value: Math.max(0, c.value + op.delta),
            applied: [...(c.applied ?? []), op.opId].slice(-APPLIED_LIMIT),
          }
        })
        break
      case 'counter_delete':
        counters = counters.filter(c => c.id !== op.id)
        notes = notes.filter(n => n.counter_id !== op.id)
        break
      case 'counter_edit':
        counters = counters.map(c => (c.id === op.id ? { ...c, name: op.name, total: op.total } : c))
        break
      case 'note_add':
        // Only on a counter that is still there, so a note queued for a deleted counter
        // does not come back.
        if (counters.some(c => c.id === op.note.counter_id) && !notes.some(n => n.id === op.note.id)) {
          notes = [...notes, op.note]
        }
        break
      case 'note_edit':
        notes = notes.map(n => (n.id === op.id ? { ...n, row_number: op.row_number, note: op.note } : n))
        break
      case 'note_delete':
        notes = notes.filter(n => n.id !== op.id)
        break
      case 'chart_link_set': {
        const i = links.findIndex(l => l.id === op.link.id)
        links = i === -1 ? [...links, op.link] : [...links.slice(0, i), op.link, ...links.slice(i + 1)]
        break
      }
      case 'chart_link_delete':
        links = links.filter(l => l.id !== op.id)
        break
    }
  }
  // A state without notes or links (the jsonb row, older stored projects) keeps its shape.
  const out: DocState = { strokes, counters }
  if (state.notes !== undefined || notes.length > 0) out.notes = notes
  if (state.links !== undefined || links.length > 0) out.links = links
  return out
}

export function isChartLinkOp(op: Op): boolean {
  return op.type === 'chart_link_set' || op.type === 'chart_link_delete'
}

// The counter is on its target row: exactly the target, not before and not after.
export function atTarget(c: Pick<Counter, 'value' | 'total'>): boolean {
  return c.total !== null && c.value === c.total
}

// Notes on the row a counter is on now, oldest first.
export function notesOnRow(notes: CounterNote[], counter: Pick<Counter, 'id' | 'value'>): CounterNote[] {
  return notes.filter(n => n.counter_id === counter.id && n.row_number === counter.value)
}

// The ops that undo one action (one stroke, or one eraser drag that may cut several
// strokes), worked out from the state just before it. Applied in order, they bring the
// strokes back to that state. Counters are not undone.
export function undoOps(before: DocState, ops: Op[]): Op[] {
  const undo: Op[] = []
  for (const op of ops) {
    if (op.type === 'stroke_add') {
      undo.unshift({ type: 'stroke_delete', id: op.stroke.id })
    } else if (op.type === 'stroke_split' || op.type === 'stroke_delete') {
      const stroke = before.strokes.find(s => s.id === op.id)
      if (!stroke) continue
      const parts = op.type === 'stroke_split' ? op.parts.map(p => p.id) : []
      undo.unshift({ type: 'stroke_restore', stroke, parts })
    }
  }
  return undo
}
