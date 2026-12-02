'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { TRASH_EVENT, UNDO_MS, clearUndo, pendingUndo, restoreTrash, type Trashed } from '@/lib/soppelkurv-client'

// «… er lagt i søppelkurven. Angre» for 10 sekunder etter en sletting, på den siden man
// havner. Angre legger det tilbake og laster siden på nytt, så alle lister viser det igjen.
export default function UndoTrashToast() {
  const [shown, setShown] = useState<Trashed | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = () => {
      const t = pendingUndo()
      setShown(t)
      setError(null)
      clearTimeout(timer)
      if (t) timer = setTimeout(() => setShown(null), UNDO_MS)
    }
    show()
    window.addEventListener(TRASH_EVENT, show)
    return () => { window.removeEventListener(TRASH_EVENT, show); clearTimeout(timer) }
  }, [])

  if (!shown) return null

  async function undo(t: Trashed) {
    setBusy(true)
    try {
      const r = await restoreTrash(t.gruppe)
      clearUndo()
      if (r.skipped.length) window.alert(`Gjenopprettet, men noe kunne ikke legges tilbake:\n${r.skipped.join('\n')}`)
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Klarte ikke angre')
      setBusy(false)
    }
  }

  return (
    <div role="status" className="fixed left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-md rounded-xl bg-stone-800 text-white shadow-lg px-4 py-3 flex items-center gap-3"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 84px)' }}>
      <p className="text-sm flex-1 min-w-0">
        {error ?? <>«{shown.title}» er lagt i <Link href="/dashboard/soppelkurv" className="underline">søppelkurven</Link>.</>}
      </p>
      <button onClick={() => void undo(shown)} disabled={busy} className="shrink-0 text-sm font-medium text-amber-200 disabled:opacity-50">
        {busy ? 'Angrer …' : 'Angre'}
      </button>
    </div>
  )
}
