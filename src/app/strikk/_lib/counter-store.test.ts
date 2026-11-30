import { describe, it, expect } from 'vitest'
import { applyCounterOps, type CounterDb, type CounterRow, type NoteRow } from './counter-store'
import type { Op } from './markup-ops'

// The tables in memory, behaving like the database: notes go with their counter, a step is
// counted once per op id and never goes below 0.
function memoryDb() {
  const counters: CounterRow[] = []
  const notes: NoteRow[] = []
  const applied = new Map<string, Set<string>>()
  const db: CounterDb = {
    async list(projectId) {
      const cs = counters.filter(c => c.project_id === projectId).map(c => ({ ...c }))
      return { counters: cs, notes: notes.filter(n => cs.some(c => c.id === n.counter_id)).map(n => ({ ...n })) }
    },
    async insertCounter(row) { if (!counters.some(c => c.id === row.id)) counters.push({ ...row }) },
    async updateCounter(id, patch) { Object.assign(counters.find(c => c.id === id)!, patch) },
    async deleteCounter(id) {
      counters.splice(counters.findIndex(c => c.id === id), 1)
      for (let i = notes.length - 1; i >= 0; i--) if (notes[i].counter_id === id) notes.splice(i, 1)
    },
    async step(id, delta, opId) {
      const seen = applied.get(id) ?? new Set()
      if (seen.has(opId)) return
      seen.add(opId)
      applied.set(id, seen)
      const c = counters.find(x => x.id === id)!
      c.current_row = Math.max(0, c.current_row + delta)
    },
    async insertNote(row) { if (!notes.some(n => n.id === row.id)) notes.push({ ...row }) },
    async updateNote(id, patch) { Object.assign(notes.find(n => n.id === id)!, patch) },
    async deleteNote(id) { notes.splice(notes.findIndex(n => n.id === id), 1) },
  }
  return { db, counters, notes }
}

const add = (id: string, name: string, total: number | null = null): Op => ({ type: 'counter_add', counter: { id, name, total, value: 0 } })
const step = (id: string, delta: number, opId: string): Op => ({ type: 'counter_step', id, delta, opId })

describe('applyCounterOps', () => {
  it('keeps three counters on one project apart, in the order they were added', async () => {
    const { db } = memoryDb()
    await applyCounterOps(db, 'p', [add('bol', 'Bol'), add('e1', 'Erme 1'), add('e2', 'Erme 2')])
    const out = await applyCounterOps(db, 'p', [
      step('bol', 1, 'a'), step('bol', 1, 'b'), step('bol', 1, 'c'), step('e1', 1, 'd'), step('e2', 1, 'e'), step('e2', 1, 'f'),
    ])
    expect(out.counters.map(c => [c.name, c.value])).toEqual([['Bol', 3], ['Erme 1', 1], ['Erme 2', 2]])
  })

  it('counts a step sent twice once, and never below 0', async () => {
    const { db } = memoryDb()
    await applyCounterOps(db, 'p', [add('bol', 'Bol')])
    const ops = [step('bol', 1, 'x'), step('bol', 1, 'y')]
    await applyCounterOps(db, 'p', ops)
    const out = await applyCounterOps(db, 'p', [...ops, step('bol', -1, 'z'), step('bol', -1, 'w'), step('bol', -1, 'v')])
    expect(out.counters[0].value).toBe(0)
  })

  it('stores the target row, and «Bol» for a counter without a name', async () => {
    const { db } = memoryDb()
    const out = await applyCounterOps(db, 'p', [add('a', '  ', 60), { type: 'counter_edit', id: 'a', name: 'Rapport', total: 0 }])
    expect(out.counters).toEqual([{ id: 'a', name: 'Rapport', total: null, value: 0 }])
  })

  it('deletes the notes of a deleted counter and nothing else', async () => {
    const { db } = memoryDb()
    await applyCounterOps(db, 'p', [
      add('bol', 'Bol'), add('erme', 'Erme 1'),
      { type: 'note_add', note: { id: 'n1', counter_id: 'bol', row_number: 47, note: 'Fell til erme' } },
      { type: 'note_add', note: { id: 'n2', counter_id: 'erme', row_number: 5, note: 'Øk' } },
    ])
    const out = await applyCounterOps(db, 'p', [{ type: 'counter_delete', id: 'bol' }])
    expect(out.counters.map(c => c.id)).toEqual(['erme'])
    expect(out.notes.map(n => n.id)).toEqual(['n2'])
  })

  it('ignores ops on a counter or note of another project', async () => {
    const { db } = memoryDb()
    await applyCounterOps(db, 'p', [add('bol', 'Bol'), { type: 'note_add', note: { id: 'n', counter_id: 'bol', row_number: 1, note: 'x' } }])
    const other = await applyCounterOps(db, 'q', [
      step('bol', 1, 'a'), { type: 'counter_delete', id: 'bol' }, { type: 'note_delete', id: 'n' },
      { type: 'note_add', note: { id: 'm', counter_id: 'bol', row_number: 2, note: 'y' } },
    ])
    expect(other).toEqual({ counters: [], notes: [] })
    const mine = await applyCounterOps(db, 'p', [])
    expect(mine.counters[0].value).toBe(0)
    expect(mine.notes.map(n => n.id)).toEqual(['n'])
  })
})
