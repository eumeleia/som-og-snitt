'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { STATUS_LABEL, type ProjectStatus } from '../_lib/projects'
import { activeAllocations, skeinsText, type StashRow } from '../_lib/stash'

interface ProjectOption { id: string; name: string; status: ProjectStatus }

const toNumber = (s: string) => {
  const n = Number(s.replace(',', '.'))
  return s.trim() === '' || !Number.isFinite(n) ? null : n
}

export async function patchStash(id: string, body: Record<string, unknown>): Promise<StashRow> {
  const res = await fetch(`/api/strikk/garnlager/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error ?? `Lagring feilet (${res.status})`)
  return j as StashRow
}

// Editing one stash row: how many skeins and grams there are, and which projects (planned
// or in progress) get how many of the skeins. The row stays together; the rest are free.
// An empty count is the whole row, a leftover included; only one project can have that.
interface ShareDraft { project_id: string; name: string; status: string; skeins: string }

export default function StashRowEditor({ row, onSaved, onClose }: {
  row: StashRow
  onSaved: (row: StashRow) => void
  onClose: () => void
}) {
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [skeins, setSkeins] = useState(String(row.skein_count).replace('.', ','))
  const [grams, setGrams] = useState(row.leftover_g ? String(row.leftover_g).replace('.', ',') : '')
  const [shares, setShares] = useState<ShareDraft[]>(() => activeAllocations(row).map(a => ({
    project_id: a.project_id, name: a.strikk_project?.name ?? 'Prosjekt', status: a.strikk_project?.status ?? 'planned',
    skeins: a.skeins === null ? '' : String(a.skeins).replace('.', ','),
  })))
  const [adding, setAdding] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    supabase.from('strikk_project').select('id, name, status').in('status', ['planned', 'in_progress']).order('name')
      .then(({ data }) => { if (alive) setProjects((data ?? []) as ProjectOption[]) })
    return () => { alive = false }
  }, [])

  const total = toNumber(skeins)
  const counts = shares.map(s => toNumber(s.skeins))
  const whole = shares.some(s => s.skeins.trim() === '')
  const free = total === null ? null : whole ? 0 : total - counts.reduce<number>((n, c) => n + (c ?? 0), 0)

  function addShare(projectId: string) {
    const p = projects.find(x => x.id === projectId)
    if (!p) return
    const rest = free !== null && free > 0 ? free : 0
    setShares(s => [...s, { project_id: p.id, name: p.name, status: p.status, skeins: rest ? String(rest).replace('.', ',') : '' }])
    setAdding('')
  }

  async function save() {
    setError(null)
    if (total === null || total < 0) { setError('Skriv inn antall nøster i lageret'); return }
    if (counts.some((c, i) => shares[i].skeins.trim() !== '' && (c === null || c <= 0))) {
      setError('Antall nøster til et prosjekt må være mer enn 0'); return
    }
    if (whole && shares.length > 1) { setError('Tomt antall betyr hele raden, og det kan bare ett prosjekt ha'); return }
    if (free !== null && free < 0) {
      setError(`Prosjektene får flere nøster enn de ${String(total).replace('.', ',')} i lageret`); return
    }
    setSaving(true)
    try {
      const saved = await patchStash(row.id, {
        skein_count: total,
        leftover_g: toNumber(grams),
        allocations: shares.map((s, i) => ({ project_id: s.project_id, skeins: counts[i] })),
      })
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Noe gikk galt')
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full px-2 py-1.5 rounded-md border border-stone-200 bg-white text-sm'
  const addable = projects.filter(p => !shares.some(s => s.project_id === p.id))
  return (
    <div data-stash-editor className="rounded-lg border border-stone-200 bg-stone-50 p-3 flex flex-col gap-2 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-stone-500">Nøster i lageret
          <input className={input} inputMode="decimal" value={skeins} onChange={e => setSkeins(e.target.value)} />
        </label>
        <label className="text-xs text-stone-500">Rest (gram)
          <input className={input} inputMode="decimal" value={grams} onChange={e => setGrams(e.target.value)} />
        </label>
      </div>
      {shares.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-stone-500">Nøster til prosjekter</p>
          {shares.map((s, i) => (
            <div key={s.project_id} className="flex items-center gap-2">
              <span className="flex-1 min-w-0 truncate text-stone-700">
                {s.name} <span className="text-stone-400">({STATUS_LABEL[s.status as ProjectStatus]?.toLowerCase() ?? s.status})</span>
              </span>
              <input aria-label={`Nøster til ${s.name}`} className="w-20 px-2 py-1.5 rounded-md border border-stone-200 bg-white text-sm"
                inputMode="decimal" placeholder="Alt" value={s.skeins}
                onChange={e => setShares(list => list.map((x, k) => (k === i ? { ...x, skeins: e.target.value } : x)))} />
              <button onClick={() => setShares(list => list.filter((_, k) => k !== i))} title={`Fjern ${s.name}`}
                className="min-w-8 min-h-8 text-stone-300 hover:text-red-500">✕</button>
            </div>
          ))}
          {free !== null && (
            <span className={`text-xs ${free < 0 ? 'text-red-600' : 'text-stone-500'}`}>
              {free < 0 ? `${skeinsText(-free)} for mye` : `${skeinsText(free)} ${free === 1 ? 'blir ledig' : 'blir ledige'} i lageret`}
            </span>
          )}
        </div>
      )}
      {addable.length > 0 && (
        <label className="text-xs text-stone-500">{shares.length ? 'Legg til et prosjekt til' : 'Prosjekt'}
          <select className={input} value={adding} onChange={e => addShare(e.target.value)}>
            <option value="">{shares.length ? 'Velg prosjekt …' : 'Ingen (ledig)'}</option>
            {addable.map(p => <option key={p.id} value={p.id}>{p.name} ({STATUS_LABEL[p.status].toLowerCase()})</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button onClick={() => void save()} disabled={saving} className="px-3 py-1.5 rounded-md bg-stone-800 text-white text-sm disabled:opacity-40">
          {saving ? 'Lagrer …' : 'Lagre'}
        </button>
        <button onClick={onClose} className="px-3 py-1.5 text-sm text-stone-500">Avbryt</button>
      </div>
    </div>
  )
}
