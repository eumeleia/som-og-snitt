'use client'

import { useEffect, useState } from 'react'
import { NavIcon } from '@/app/dashboard/_shared/DashboardIcons'
import { onOverviewResult, refreshOverview, refreshOverviewOnOpen, type OverviewResult } from '../_lib/overview-client'

export default function OverviewButton() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<OverviewResult | null>(null)

  useEffect(() => {
    const off = onOverviewResult(setResult)
    refreshOverviewOnOpen()
    return off
  }, [])

  // On a phone the button is only ↻ (the sheet is also written when Strikk opens), and a
  // message gets its own line under the menu.
  return (
    <>
      <button
        disabled={busy}
        onClick={async () => { setBusy(true); try { await refreshOverview(true) } finally { setBusy(false) } }}
        aria-label="Oppdater oversikten i Drive"
        className="shrink-0 my-2 h-9 w-9 sm:w-auto sm:px-3 rounded-full border border-stone-300 bg-white text-sm text-stone-700 whitespace-nowrap disabled:opacity-50 sm:order-last"
      >
        {busy ? <><span className="sm:hidden">…</span><span className="hidden sm:inline">Oppdaterer …</span></> : <><span className="sm:hidden" aria-hidden>↻</span><span className="hidden sm:inline">Oppdater oversikten i Drive</span></>}
      </button>
      {result && !busy && (
        <span className={`basis-full sm:basis-auto pb-2 sm:pb-0 text-xs ${result.ok ? 'hidden sm:inline text-stone-500' : 'text-red-700'}`}>{result.message}</span>
      )}
    </>
  )
}

// The same action as a row in the side menu on a phone, where the tab row is hidden.
export function OverviewMenuRow() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<OverviewResult | null>(null)
  useEffect(() => onOverviewResult(setResult), [])
  return (
    <div>
      <button disabled={busy}
        onClick={async () => { setBusy(true); try { await refreshOverview(true) } finally { setBusy(false) } }}
        className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left text-stone-600 hover:bg-stone-100 transition-colors disabled:opacity-60">
        <NavIcon name="refresh" className="w-5 h-5 flex-shrink-0" />
        <span className="text-sm font-medium truncate">{busy ? 'Oppdaterer …' : 'Oppdater oversikten i Drive'}</span>
      </button>
      {result && !busy && (
        <p role="status" className={`px-3 pt-0.5 pb-1 text-xs ${result.ok ? 'text-stone-500' : 'text-red-700'}`}>{result.message}</p>
      )}
    </div>
  )
}
