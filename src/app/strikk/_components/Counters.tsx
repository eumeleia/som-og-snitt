'use client'

import { useEffect, useRef, useState } from 'react'
import { atTarget, notesOnRow, type Counter, type CounterNote } from '../_lib/markup-ops'

interface Props {
  counters: Counter[]
  notes: CounterNote[]
  // Row notes need the counter tables (migration 034); until then the note actions are hidden.
  notesEnabled: boolean
  onAdd: (name: string, total: number | null) => void
  onSet: (id: string, value: number) => void
  onStep: (id: string, delta: number) => void
  onDelete: (id: string) => void
  onEdit: (id: string, name: string, total: number | null) => void
  onNoteAdd: (counterId: string, row: number, text: string) => void
  onNoteEdit: (id: string, row: number, text: string) => void
  onNoteDelete: (id: string) => void
  onHeight: (px: number) => void
}

type Sheet =
  | { kind: 'add' }
  | { kind: 'edit'; counter: Counter }
  | { kind: 'note'; counter: Counter; note?: CounterNote }
  | { kind: 'notes'; counter: Counter }

export default function Counters(props: Props) {
  const { counters, notes, notesEnabled, onHeight } = props
  const barRef = useRef<HTMLDivElement>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  // Counter id → the row whose notes were closed. Cleared when the counter moves, so the
  // note is back when the counter returns to that row.
  const [closed, setClosed] = useState<Record<string, number>>({})

  useEffect(() => {
    const el = barRef.current
    if (!el) return
    const ro = new ResizeObserver(() => onHeight(el.getBoundingClientRect().height))
    ro.observe(el)
    return () => {
      ro.disconnect()
      onHeight(0)
    }
  }, [onHeight])

  function forget(id: string) {
    setClosed(c => {
      if (!(id in c)) return c
      const next = { ...c }
      delete next[id]
      return next
    })
  }

  function step(id: string, delta: number) {
    forget(id)
    props.onStep(id, delta)
  }

  function set(id: string, value: number) {
    forget(id)
    props.onSet(id, value)
  }

  const showing = notesEnabled
    ? counters.flatMap(c => (closed[c.id] === c.value ? [] : notesOnRow(notes, c).length ? [{ counter: c, notes: notesOnRow(notes, c) }] : []))
    : []

  return (
    <>
      <div
        ref={barRef}
        className="absolute inset-x-0 bottom-0 pointer-events-auto border-t border-stone-300 bg-[#FAF7F4]/95 backdrop-blur"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 8px)' }}
      >
        {showing.length > 0 && (
          <div className="px-3 pt-2 flex flex-col gap-1.5" data-row-notes>
            {showing.map(({ counter, notes: rowNotes }) => (
              <div key={counter.id} role="status" data-row-note={counter.id}
                className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-amber-900">{counter.name} · rad {counter.value}</div>
                  {rowNotes.map(n => (
                    <p key={n.id} className="text-base leading-snug text-stone-900 whitespace-pre-wrap break-words">{n.note}</p>
                  ))}
                </div>
                <button aria-label={`Lukk notatet på rad ${counter.value}`}
                  onClick={() => setClosed(c => ({ ...c, [counter.id]: counter.value }))}
                  className="shrink-0 -mr-1 w-10 h-10 flex items-center justify-center rounded-full text-amber-900 text-xl">
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory px-3 pt-2 pb-1"
          style={{ scrollPaddingInline: 12 }}>
          {counters.map(c => (
            <CounterCard key={c.id} counter={c} noteCount={notes.filter(n => n.counter_id === c.id).length}
              notesEnabled={notesEnabled} onSet={set} onStep={step} onDelete={props.onDelete}
              onEdit={() => setSheet({ kind: 'edit', counter: c })}
              onNewNote={() => setSheet({ kind: 'note', counter: c })}
              onNotes={() => setSheet({ kind: 'notes', counter: c })} />
          ))}
          <button
            onClick={() => setSheet({ kind: 'add' })}
            className="snap-start shrink-0 w-[44vw] max-w-[220px] min-h-[164px] rounded-2xl border-2 border-dashed border-stone-300 text-stone-500 text-sm"
          >
            Legg til teller
          </button>
        </div>
      </div>

      {sheet?.kind === 'add' && (
        <CounterSheet onCancel={() => setSheet(null)}
          onSave={(name, total) => { props.onAdd(name, total); setSheet(null) }} />
      )}
      {sheet?.kind === 'edit' && (
        <CounterSheet initial={sheet.counter} onCancel={() => setSheet(null)}
          onSave={(name, total) => { props.onEdit(sheet.counter.id, name, total); setSheet(null) }} />
      )}
      {sheet?.kind === 'note' && (
        <NoteSheet counter={sheet.counter} initial={sheet.note}
          onCancel={() => setSheet(sheet.note ? { kind: 'notes', counter: sheet.counter } : null)}
          onSave={(row, text) => {
            if (sheet.note) props.onNoteEdit(sheet.note.id, row, text)
            else props.onNoteAdd(sheet.counter.id, row, text)
            setSheet(sheet.note ? { kind: 'notes', counter: sheet.counter } : null)
          }} />
      )}
      {sheet?.kind === 'notes' && (
        <NotesSheet counter={sheet.counter}
          notes={notes.filter(n => n.counter_id === sheet.counter.id).sort((a, b) => a.row_number - b.row_number)}
          onClose={() => setSheet(null)}
          onAdd={() => setSheet({ kind: 'note', counter: sheet.counter })}
          onEdit={note => setSheet({ kind: 'note', counter: sheet.counter, note })}
          onDelete={note => { if (window.confirm(`Slette notatet på rad ${note.row_number}?`)) props.onNoteDelete(note.id) }} />
      )}
    </>
  )
}

function CounterCard({ counter, noteCount, notesEnabled, onSet, onStep, onDelete, onEdit, onNewNote, onNotes }: {
  counter: Counter
  noteCount: number
  notesEnabled: boolean
  onSet: (id: string, value: number) => void
  onStep: (id: string, delta: number) => void
  onDelete: (id: string) => void
  onEdit: () => void
  onNewNote: () => void
  onNotes: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const hit = atTarget(counter)

  const item = 'px-4 py-3 text-sm text-left whitespace-nowrap'
  return (
    <div
      data-counter={counter.id}
      className={`relative snap-start shrink-0 w-[44vw] max-w-[220px] rounded-2xl border p-3 flex flex-col transition-colors ${
        hit ? 'bg-[#B9CBB0] border-[#8FA886]' : 'bg-white border-stone-200'
      }`}
    >
      <div className="flex items-start gap-1">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-stone-800 truncate">{counter.name}</div>
          {hit
            ? <div role="status" data-target-hit className="text-xs font-medium text-[#2E5339]">Mål nådd: rad {counter.total}</div>
            : counter.total !== null && <div className="text-xs text-stone-500">mål {counter.total}</div>}
        </div>
        <button
          aria-label={`Meny for ${counter.name}`}
          onClick={() => setMenuOpen(o => !o)}
          className="-mr-1 -mt-1 w-10 h-10 flex items-center justify-center rounded-full text-stone-500"
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
            <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </div>

      <div data-counter-value className="text-4xl font-semibold text-center text-stone-900 tabular-nums my-1">{counter.value}</div>

      <div className="flex gap-2">
        <button
          aria-label={`Minus på ${counter.name}`}
          onClick={() => onStep(counter.id, -1)}
          className="flex-1 h-14 rounded-xl bg-stone-100 active:bg-stone-200 text-3xl text-stone-800 touch-manipulation"
        >
          −
        </button>
        <button
          aria-label={`Pluss på ${counter.name}`}
          onClick={() => onStep(counter.id, 1)}
          className="flex-1 h-14 rounded-xl bg-[#2E5339] active:bg-[#244230] text-3xl text-white touch-manipulation"
        >
          +
        </button>
      </div>
      <button
        onClick={() => { if (window.confirm(`Nullstille «${counter.name}»?`)) onSet(counter.id, 0) }}
        className="mt-1.5 text-xs text-stone-500 self-center py-1"
      >
        Nullstill
      </button>

      {menuOpen && (
        <div className="absolute right-2 top-10 z-10 bg-white border border-stone-200 rounded-xl shadow-lg py-1 flex flex-col">
          {notesEnabled && (
            <>
              <button onClick={() => { setMenuOpen(false); onNewNote() }} className={`${item} text-stone-800`}>Nytt notat</button>
              <button onClick={() => { setMenuOpen(false); onNotes() }} className={`${item} text-stone-800`}>Notater ({noteCount})</button>
            </>
          )}
          <button onClick={() => { setMenuOpen(false); onEdit() }} className={`${item} text-stone-800`}>Endre</button>
          <button
            onClick={() => {
              setMenuOpen(false)
              const also = noteCount > 0 ? ` ${noteCount === 1 ? 'Notatet' : `De ${noteCount} notatene`} på telleren slettes også.` : ''
              if (window.confirm(`Slette «${counter.name}»?${also}`)) onDelete(counter.id)
            }}
            className={`${item} text-red-700`}
          >
            Slett
          </button>
        </div>
      )}
    </div>
  )
}

function Sheet({ title, onCancel, onSubmit, children }: {
  title: string
  onCancel: () => void
  onSubmit?: () => void
  children: React.ReactNode
}) {
  return (
    <div className="absolute inset-0 pointer-events-auto z-30 flex flex-col justify-end bg-black/30" onClick={onCancel}>
      <form
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); onSubmit?.() }}
        className="bg-[#FAF7F4] rounded-t-2xl p-4 flex flex-col gap-3 max-h-[85%] overflow-y-auto"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 16px)' }}
      >
        <div className="text-base font-medium text-stone-800">{title}</div>
        {children}
      </form>
    </div>
  )
}

const inputCls = 'h-11 px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900'
const cancelCls = 'flex-1 h-11 rounded-xl border border-stone-300 text-stone-700'
const saveCls = 'flex-1 h-11 rounded-xl bg-[#2E5339] text-white disabled:opacity-40'

// «Ny teller», or «Endre teller» with the counter's name and target row filled in.
function CounterSheet({ initial, onSave, onCancel }: {
  initial?: Counter
  onSave: (name: string, total: number | null) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [total, setTotal] = useState(initial?.total != null ? String(initial.total) : '')
  const parsedTotal = total.trim() === '' ? null : Number.parseInt(total, 10)
  const valid = name.trim() !== '' && (parsedTotal === null || (Number.isFinite(parsedTotal) && parsedTotal > 0))

  return (
    <Sheet title={initial ? 'Endre teller' : 'Ny teller'} onCancel={onCancel}
      onSubmit={() => { if (valid) onSave(name.trim(), parsedTotal) }}>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Navn
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Bol, Erme 1, Rapport …" className={inputCls} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Målrad (valgfritt)
        <input inputMode="numeric" pattern="[0-9]*" value={total}
          onChange={e => setTotal(e.target.value.replace(/\D/g, ''))} className={inputCls} />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={cancelCls}>Avbryt</button>
        <button type="submit" disabled={!valid} className={saveCls}>{initial ? 'Lagre' : 'Legg til'}</button>
      </div>
    </Sheet>
  )
}

// «Nytt notat» on the counter's current row (or a row typed in), or «Endre notat».
function NoteSheet({ counter, initial, onSave, onCancel }: {
  counter: Counter
  initial?: CounterNote
  onSave: (row: number, text: string) => void
  onCancel: () => void
}) {
  const [row, setRow] = useState(String(initial?.row_number ?? counter.value))
  const [text, setText] = useState(initial?.note ?? '')
  const parsedRow = row.trim() === '' ? NaN : Number.parseInt(row, 10)
  const valid = Number.isFinite(parsedRow) && parsedRow >= 0 && text.trim() !== ''

  return (
    <Sheet title={`${initial ? 'Endre notat' : 'Nytt notat'} · ${counter.name}`} onCancel={onCancel}
      onSubmit={() => { if (valid) onSave(parsedRow, text.trim()) }}>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Rad
        <input inputMode="numeric" pattern="[0-9]*" value={row}
          onChange={e => setRow(e.target.value.replace(/\D/g, ''))} className={inputCls} />
      </label>
      <label className="flex flex-col gap-1 text-sm text-stone-600">
        Notat
        <textarea autoFocus value={text} onChange={e => setText(e.target.value)} rows={3}
          className="px-3 py-2 rounded-lg border border-stone-300 bg-white text-base text-stone-900" />
      </label>
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={cancelCls}>Avbryt</button>
        <button type="submit" disabled={!valid} className={saveCls}>{initial ? 'Lagre' : 'Legg til'}</button>
      </div>
    </Sheet>
  )
}

// All notes of one counter, by row, with edit and delete.
function NotesSheet({ counter, notes, onClose, onAdd, onEdit, onDelete }: {
  counter: Counter
  notes: CounterNote[]
  onClose: () => void
  onAdd: () => void
  onEdit: (note: CounterNote) => void
  onDelete: (note: CounterNote) => void
}) {
  return (
    <Sheet title={`Notater · ${counter.name}`} onCancel={onClose}>
      {notes.length === 0 && <p className="text-sm text-stone-500">Ingen notater ennå.</p>}
      <ul className="flex flex-col divide-y divide-stone-200" data-notes-list>
        {notes.map(n => (
          <li key={n.id} className="py-2 flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-medium text-stone-500">Rad {n.row_number}</div>
              <p className="text-sm text-stone-900 whitespace-pre-wrap break-words">{n.note}</p>
            </div>
            <button type="button" onClick={() => onEdit(n)} className="shrink-0 h-10 px-3 rounded-lg border border-stone-300 text-sm text-stone-700">Endre</button>
            <button type="button" onClick={() => onDelete(n)} className="shrink-0 h-10 px-3 rounded-lg border border-stone-300 text-sm text-red-700">Slett</button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button type="button" onClick={onClose} className={cancelCls}>Lukk</button>
        <button type="button" onClick={onAdd} className={saveCls}>Nytt notat</button>
      </div>
    </Sheet>
  )
}
