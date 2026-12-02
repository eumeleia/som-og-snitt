'use client'

import { useEffect, useState } from 'react'
import { chip } from '@/lib/chip'
import { DAGER_I_KURVEN, KIND_AREA, KIND_LABEL, daysLeft, type TrashEntry } from '@/lib/soppelkurv'
import { purgeTrash, restoreTrash } from '@/lib/soppelkurv-client'

type Area = 'alle' | 'strikk' | 'sy'

// Søppelkurven for hele appen (migrasjon 037). Det som er eldre enn 30 dager tømmes når
// siden åpnes; resten kan gjenopprettes eller slettes for godt.
export default function SoppelkurvPage() {
  const [entries, setEntries] = useState<TrashEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [area, setArea] = useState<Area>('alle')
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/soppelkurv', { cache: 'no-store' })
      .then(async res => {
        const body = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok) { setError(body.error ?? `Klarte ikke hente søppelkurven (${res.status})`); return }
        setEntries(body.entries)
        if (body.emptied) setNotice(`${body.emptied} ting eldre enn ${DAGER_I_KURVEN} dager ble slettet for godt.`)
      })
      .catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [])

  async function run(e: TrashEntry, what: 'restore' | 'purge') {
    if (what === 'purge' && !window.confirm(`Slette «${e.title}» for godt? Det kan ikke hentes tilbake etterpå.`)) return
    setBusy(e.gruppe)
    setError(null)
    try {
      if (what === 'restore') {
        const r = await restoreTrash(e.gruppe)
        setNotice(r.skipped.length
          ? `«${e.title}» er hentet tilbake, men dette kunne ikke legges tilbake: ${r.skipped.join('; ')}`
          : `«${e.title}» er hentet tilbake.`)
      } else {
        await purgeTrash(e.gruppe)
        setNotice(`«${e.title}» er slettet for godt.`)
      }
      setEntries(list => list?.filter(x => x.gruppe !== e.gruppe) ?? list)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const now = new Date()
  const shown = (entries ?? []).filter(e => area === 'alle' || KIND_AREA[e.kind] === area || KIND_AREA[e.kind] === 'felles')

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-8 py-4 sm:py-6 flex flex-col gap-4">
      <div>
        <h1 className="font-serif text-2xl text-stone-800">Søppelkurv</h1>
        <p className="text-sm text-stone-500 mt-1">Det du sletter, ligger her i {DAGER_I_KURVEN} dager før det slettes for godt.</p>
      </div>
      <div className="flex gap-2">
        {(['alle', 'strikk', 'sy'] as const).map(a => (
          <button key={a} onClick={() => setArea(a)} aria-pressed={area === a} className={chip(area === a)}>
            {a === 'alle' ? 'Alle' : a === 'strikk' ? 'Strikk' : 'Sying og broderi'}
          </button>
        ))}
      </div>
      {notice && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2 break-words">{notice}</p>}
      {error && <p className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2 break-words">{error}</p>}
      {entries === null && !error && <p className="text-sm text-stone-500">Henter søppelkurven …</p>}
      {entries !== null && shown.length === 0 && <p className="text-sm text-stone-500">Søppelkurven er tom.</p>}
      <ul className="flex flex-col gap-2">
        {shown.map(e => {
          const left = daysLeft(e.slettet_tid, now)
          return (
            <li key={e.gruppe} data-trash-entry className="rounded-xl border border-stone-200 bg-white p-3 flex flex-col gap-2">
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wide text-stone-500">{KIND_LABEL[e.kind]}</p>
                <p className="text-sm font-medium text-stone-800 break-words">
                  {e.title}{e.extra > 0 && <span className="font-normal text-stone-500"> · med {e.extra} motiv{e.extra === 1 ? '' : 'er'}</span>}
                </p>
                <p className="text-xs text-stone-500">
                  Slettet {new Date(e.slettet_tid).toLocaleDateString('nb-NO')} · slettes for godt om {left} dag{left === 1 ? '' : 'er'}
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => void run(e, 'restore')} disabled={busy !== null}
                  className="text-sm px-3 py-1.5 rounded-lg bg-stone-800 text-white disabled:opacity-50">
                  {busy === e.gruppe ? 'Arbeider …' : 'Gjenopprett'}
                </button>
                <button onClick={() => void run(e, 'purge')} disabled={busy !== null}
                  className="text-sm px-3 py-1.5 rounded-lg border border-stone-300 text-stone-700 disabled:opacity-50">
                  Slett for godt nå
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
