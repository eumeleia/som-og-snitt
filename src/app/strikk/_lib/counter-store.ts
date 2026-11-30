// Counters and row notes in their own tables (migration 034), for the op route and for
// loading a project. Until the migration has run the tables are missing, and the counters
// stay in strikk_project.counters (jsonb) as before.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Counter, CounterNote, Op } from './markup-ops'

export interface CounterRow {
  id: string
  project_id: string
  name: string
  current_row: number
  target_row: number | null
  sort_order: number
}

export interface NoteRow {
  id: string
  counter_id: string
  row_number: number
  note: string
}

export interface CounterSnapshot {
  counters: CounterRow[]
  notes: NoteRow[]
}

// What the op route needs from the database. Supabase below; an in-memory one in the tests.
export interface CounterDb {
  list(projectId: string): Promise<CounterSnapshot>
  // Does nothing when a counter with this id is there already.
  insertCounter(row: CounterRow): Promise<void>
  updateCounter(id: string, patch: Partial<Pick<CounterRow, 'name' | 'current_row' | 'target_row'>>): Promise<void>
  deleteCounter(id: string): Promise<void>
  // +1/−1, counted once per opId, never below 0.
  step(id: string, delta: number, opId: string): Promise<void>
  insertNote(row: NoteRow): Promise<void>
  updateNote(id: string, patch: Pick<NoteRow, 'row_number' | 'note'>): Promise<void>
  deleteNote(id: string): Promise<void>
}

const COUNTER_OP_TYPES = new Set<Op['type']>([
  'counter_add', 'counter_set', 'counter_step', 'counter_delete', 'counter_edit', 'note_add', 'note_edit', 'note_delete',
])

export function isCounterOp(op: Op): boolean {
  return COUNTER_OP_TYPES.has(op.type)
}

export function isNoteOp(op: Op): boolean {
  return op.type === 'note_add' || op.type === 'note_edit' || op.type === 'note_delete'
}

export function toState(s: CounterSnapshot): { counters: Counter[]; notes: CounterNote[] } {
  return {
    counters: [...s.counters].sort((a, b) => a.sort_order - b.sort_order)
      .map(c => ({ id: c.id, name: c.name, total: c.target_row, value: c.current_row })),
    notes: [...s.notes].sort((a, b) => a.row_number - b.row_number)
      .map(n => ({ id: n.id, counter_id: n.counter_id, row_number: n.row_number, note: n.note })),
  }
}

const whole = (n: number) => Math.max(0, Math.floor(n))
const target = (n: number | null) => (n !== null && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null)

// Applies the counter and note ops of one request to the tables, in order. Every op is
// idempotent, so a batch sent again after a lost response changes nothing, and an op for a
// counter or note of another project is ignored.
export async function applyCounterOps(db: CounterDb, projectId: string, ops: Op[]) {
  const snap = await db.list(projectId)
  const counter = (id: string) => snap.counters.find(c => c.id === id)
  const note = (id: string) => snap.notes.find(n => n.id === id)
  for (const op of ops) {
    switch (op.type) {
      case 'counter_add': {
        if (counter(op.counter.id)) break
        const row: CounterRow = {
          id: op.counter.id, project_id: projectId, name: op.counter.name.trim() || 'Bol',
          current_row: whole(op.counter.value), target_row: target(op.counter.total),
          sort_order: snap.counters.reduce((m, c) => Math.max(m, c.sort_order + 1), 0),
        }
        await db.insertCounter(row)
        snap.counters.push(row)
        break
      }
      case 'counter_set':
        if (counter(op.id)) await db.updateCounter(op.id, { current_row: whole(op.value) })
        break
      case 'counter_step':
        if (counter(op.id)) await db.step(op.id, op.delta, op.opId)
        break
      case 'counter_edit':
        if (counter(op.id)) await db.updateCounter(op.id, { name: op.name.trim() || 'Bol', target_row: target(op.total) })
        break
      case 'counter_delete':
        if (!counter(op.id)) break
        await db.deleteCounter(op.id)
        snap.counters = snap.counters.filter(c => c.id !== op.id)
        snap.notes = snap.notes.filter(n => n.counter_id !== op.id)
        break
      case 'note_add': {
        if (!counter(op.note.counter_id) || note(op.note.id) || !op.note.note.trim()) break
        const row: NoteRow = { id: op.note.id, counter_id: op.note.counter_id, row_number: whole(op.note.row_number), note: op.note.note.trim() }
        await db.insertNote(row)
        snap.notes.push(row)
        break
      }
      case 'note_edit':
        if (note(op.id) && op.note.trim()) await db.updateNote(op.id, { row_number: whole(op.row_number), note: op.note.trim() })
        break
      case 'note_delete':
        if (!note(op.id)) break
        await db.deleteNote(op.id)
        snap.notes = snap.notes.filter(n => n.id !== op.id)
        break
    }
  }
  return toState(await db.list(projectId))
}

// ── Supabase ─────────────────────────────────────────────────────────────────────────

const COUNTER_TABLE = 'strikk_project_counter'
const NOTE_TABLE = 'strikk_project_counter_note'

function missingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

// Counters and notes of a project, or null while migration 034 has not run.
export async function loadCounters(db: SupabaseClient, projectId: string): Promise<{ counters: Counter[]; notes: CounterNote[] } | null> {
  if (!(await counterTablesExist(db))) return null
  return toState(await supabaseCounterDb(db).list(projectId))
}

export function supabaseCounterDb(db: SupabaseClient): CounterDb {
  const check = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message) }
  return {
    async list(projectId) {
      const c = await db.from(COUNTER_TABLE).select('id, project_id, name, current_row, target_row, sort_order').eq('project_id', projectId)
      check(c)
      const counters = (c.data ?? []) as CounterRow[]
      if (!counters.length) return { counters, notes: [] }
      const n = await db.from(NOTE_TABLE).select('id, counter_id, row_number, note').in('counter_id', counters.map(r => r.id))
      check(n)
      return { counters, notes: (n.data ?? []) as NoteRow[] }
    },
    async insertCounter(row) {
      check(await db.from(COUNTER_TABLE).upsert(row, { onConflict: 'id', ignoreDuplicates: true }))
    },
    async updateCounter(id, patch) {
      check(await db.from(COUNTER_TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id))
    },
    async deleteCounter(id) {
      check(await db.from(COUNTER_TABLE).delete().eq('id', id))
    },
    async step(id, delta, opId) {
      check(await db.rpc('strikk_counter_step', { p_id: id, p_delta: delta, p_op: opId }))
    },
    async insertNote(row) {
      check(await db.from(NOTE_TABLE).upsert(row, { onConflict: 'id', ignoreDuplicates: true }))
    },
    async updateNote(id, patch) {
      check(await db.from(NOTE_TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id))
    },
    async deleteNote(id) {
      check(await db.from(NOTE_TABLE).delete().eq('id', id))
    },
  }
}

// Whether migration 034 has run.
export async function counterTablesExist(db: SupabaseClient): Promise<boolean> {
  const r = await db.from(COUNTER_TABLE).select('id').limit(1)
  if (missingTable(r.error)) return false
  if (r.error) throw new Error(r.error.message)
  return true
}
