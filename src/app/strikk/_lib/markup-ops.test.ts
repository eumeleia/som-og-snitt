import { describe, it, expect } from 'vitest'
import { applyOps, atTarget, notesOnRow, undoOps, type DocState, type Op, type Stroke } from './markup-ops'
import { popStep, pushStep, type UndoStep } from './undo-stack'

const stroke = (id: string, points = [0.1, 0.1, 0.5, 0.5]): Stroke => ({ id, page: 1, tool: 'pen', color: '#000', width: 0.003, points })
const empty: DocState = { strokes: [], counters: [] }

// Does an action, remembers how to undo it, as the project view does.
function act(state: DocState, stack: UndoStep[], ops: Op[]) {
  return { state: applyOps(state, ops), stack: pushStep(stack, undoOps(state, ops)) }
}
function undo(state: DocState, stack: UndoStep[]) {
  const { step, stack: rest } = popStep(stack)
  return { state: step ? applyOps(state, step) : state, stack: rest }
}
const ids = (s: DocState) => s.strokes.map(x => x.id)

describe('undo', () => {
  it('takes away the last stroke', () => {
    let r = act(empty, [], [{ type: 'stroke_add', stroke: stroke('a') }])
    expect(ids(r.state)).toEqual(['a'])
    r = undo(r.state, r.stack)
    expect(ids(r.state)).toEqual([])
    expect(r.stack).toEqual([])
  })

  it('brings back what the eraser took, also a stroke erased completely, in its old place', () => {
    const start: DocState = { strokes: [stroke('a'), stroke('b'), stroke('c')], counters: [] }
    // One drag cuts a in two and erases c completely.
    const r = act(start, [], [
      { type: 'stroke_split', id: 'a', parts: [stroke('a1', [0.1, 0.1, 0.2, 0.2]), stroke('a2', [0.4, 0.4, 0.5, 0.5])] },
      { type: 'stroke_split', id: 'c', parts: [] },
    ])
    expect(ids(r.state)).toEqual(['a1', 'a2', 'b'])
    expect(r.stack).toHaveLength(1)
    const back = undo(r.state, r.stack)
    expect(back.state.strokes).toEqual(start.strokes)
  })

  it('goes back several steps in order', () => {
    let r = act(empty, [], [{ type: 'stroke_add', stroke: stroke('a') }])
    r = act(r.state, r.stack, [{ type: 'stroke_add', stroke: stroke('b') }])
    r = act(r.state, r.stack, [{ type: 'stroke_split', id: 'a', parts: [stroke('a1')] }])
    expect(ids(r.state)).toEqual(['a1', 'b'])
    r = undo(r.state, r.stack)
    expect(ids(r.state)).toEqual(['a', 'b'])
    r = undo(r.state, r.stack)
    expect(ids(r.state)).toEqual(['a'])
    r = undo(r.state, r.stack)
    expect(ids(r.state)).toEqual([])
    r = undo(r.state, r.stack)
    expect(ids(r.state)).toEqual([])
  })

  it('gives the same result when the undo ops are sent twice, as after a lost response', () => {
    const start: DocState = { strokes: [stroke('a'), stroke('b')], counters: [] }
    const ops: Op[] = [{ type: 'stroke_split', id: 'a', parts: [stroke('a1')] }]
    const step = undoOps(start, ops)
    const once = applyOps(applyOps(start, ops), step)
    expect(applyOps(once, step)).toEqual(once)
    expect(once.strokes).toEqual(start.strokes)
  })

  it('remembers nothing for counters, or an erase of a stroke that was not there', () => {
    expect(undoOps(empty, [{ type: 'counter_add', counter: { id: 'c', name: 'Omganger', total: null, value: 0 } }])).toEqual([])
    expect(undoOps(empty, [{ type: 'stroke_split', id: 'x', parts: [] }])).toEqual([])
    expect(pushStep([], [])).toEqual([])
  })

  it('keeps the newest steps when there are too many', () => {
    let stack: UndoStep[] = []
    for (let i = 0; i < 5; i++) stack = pushStep(stack, [{ type: 'stroke_delete', id: `s${i}` }], 3)
    expect(stack.map(s => (s[0] as { id: string }).id)).toEqual(['s2', 's3', 's4'])
  })
})

describe('counter_edit', () => {
  const start = { strokes: [], counters: [{ id: 'c1', name: 'Rundeteller', total: 20, value: 7, applied: ['op1'] }] }
  it('changes the name and the total, and keeps the count', () => {
    const next = applyOps(start, [{ type: 'counter_edit', id: 'c1', name: 'Bol', total: 40 }])
    expect(next.counters).toEqual([{ id: 'c1', name: 'Bol', total: 40, value: 7, applied: ['op1'] }])
  })
  it('can remove the total', () => {
    expect(applyOps(start, [{ type: 'counter_edit', id: 'c1', name: 'Bol', total: null }]).counters[0].total).toBeNull()
  })
  it('leaves other counters alone when the id is unknown', () => {
    expect(applyOps(start, [{ type: 'counter_edit', id: 'x', name: 'Bol', total: 1 }])).toEqual(start)
  })
})

describe('row notes and target row', () => {
  const two: DocState = {
    strokes: [],
    counters: [{ id: 'bol', name: 'Bol', total: 60, value: 46 }, { id: 'erme', name: 'Erme 1', total: null, value: 3 }],
  }
  const note = (id: string, counter_id: string, row_number: number) => ({ id, counter_id, row_number, note: `notat ${id}` })

  it('says the target is reached on the target row only', () => {
    expect(atTarget({ value: 59, total: 60 })).toBe(false)
    expect(atTarget({ value: 60, total: 60 })).toBe(true)
    expect(atTarget({ value: 61, total: 60 })).toBe(false)
    expect(atTarget({ value: 60, total: null })).toBe(false)
  })

  it('shows a note when the counter is on its row, and again after counting back to it', () => {
    let s = applyOps(two, [{ type: 'note_add', note: note('n47', 'bol', 47) }])
    const on = (st: DocState) => notesOnRow(st.notes ?? [], st.counters[0]).map(n => n.id)
    expect(on(s)).toEqual([])
    s = applyOps(s, [{ type: 'counter_step', id: 'bol', delta: 1, opId: 'a' }])
    expect(on(s)).toEqual(['n47'])
    s = applyOps(s, [{ type: 'counter_step', id: 'bol', delta: 1, opId: 'b' }])
    expect(on(s)).toEqual([])
    s = applyOps(s, [{ type: 'counter_step', id: 'bol', delta: -1, opId: 'c' }])
    expect(on(s)).toEqual(['n47'])
  })

  it('edits and deletes notes, and ignores a note for a counter that is gone', () => {
    let s = applyOps(two, [{ type: 'note_add', note: note('n1', 'bol', 10) }])
    s = applyOps(s, [{ type: 'note_edit', id: 'n1', row_number: 12, note: 'ny tekst' }])
    expect(s.notes).toEqual([{ id: 'n1', counter_id: 'bol', row_number: 12, note: 'ny tekst' }])
    s = applyOps(s, [{ type: 'note_delete', id: 'n1' }, { type: 'note_add', note: note('n2', 'borte', 1) }])
    expect(s.notes).toEqual([])
  })

  it('deletes the notes of a deleted counter and leaves the other counters and their notes', () => {
    let s = applyOps(two, [{ type: 'note_add', note: note('a', 'bol', 47) }, { type: 'note_add', note: note('b', 'erme', 3) }])
    s = applyOps(s, [{ type: 'counter_delete', id: 'bol' }])
    expect(s.counters.map(c => [c.id, c.value])).toEqual([['erme', 3]])
    expect(s.notes?.map(n => n.id)).toEqual(['b'])
  })
})

describe('chart links', () => {
  const link = { id: 'l1', chart_id: 'ch1', counter_id: 'c1', start: 37, repeat: false, flat: false }

  it('adds a link, replaces it on the same id, and a retried set changes nothing', () => {
    let s = applyOps(empty, [{ type: 'chart_link_set', link }])
    expect(s.links).toEqual([link])
    s = applyOps(s, [{ type: 'chart_link_set', link: { ...link, start: 40, repeat: true } }])
    expect(s.links).toEqual([{ ...link, start: 40, repeat: true }])
    expect(applyOps(s, [{ type: 'chart_link_set', link: { ...link, start: 40, repeat: true } }])).toEqual(s)
  })

  it('deletes a link, also when it is already gone', () => {
    const s = applyOps({ ...empty, links: [link] }, [{ type: 'chart_link_delete', id: 'l1' }])
    expect(s.links).toEqual([])
    expect(applyOps(s, [{ type: 'chart_link_delete', id: 'l1' }])).toEqual(s)
  })

  it('keeps the shape of a state from before links', () => {
    expect(applyOps(empty, [{ type: 'stroke_add', stroke: stroke('a') }])).not.toHaveProperty('links')
    expect(applyOps({ ...empty, links: [] }, [])).toHaveProperty('links', [])
  })
})
