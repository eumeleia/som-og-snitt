// Søppelkurven fra nettleseren: flytt til kurven, angre, og meldingen «Slettet … Angre».
// Meldingen går via sessionStorage, så den vises også når slettingen fører til en annen side
// (et strikkeprosjekt slettes og lista åpnes).
import type { TrashKind } from './soppelkurv'

const KEY = 'som:soppelkurv-angre'
export const TRASH_EVENT = 'som:soppelkurv'
// How long «Angre» is offered after a delete.
export const UNDO_MS = 10_000

export interface Trashed { gruppe: string; title: string }

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Feilet (${res.status})`)
  return body as T
}

export async function moveToTrash(kind: TrashKind, id: string): Promise<Trashed> {
  const t = await call<Trashed>('/api/soppelkurv', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, id }),
  })
  announceTrash(t)
  return t
}

// «Angre importen»: everything one embroidery upload made, to the trash as one group.
export async function moveImportToTrash(importId: string): Promise<Trashed & { rows: number }> {
  const t = await call<Trashed & { rows: number }>('/api/soppelkurv/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ importId }),
  })
  announceTrash({ gruppe: t.gruppe, title: t.title })
  return t
}

export const restoreTrash = (gruppe: string) =>
  call<{ restored: number; skipped: string[] }>(`/api/soppelkurv/${gruppe}`, { method: 'POST' })

export async function purgeTrash(gruppe: string) {
  const r = await call<{ rows: number; files: number }>(`/api/soppelkurv/${gruppe}`, { method: 'DELETE' })
  // «Angre» for something that is gone for good would only fail.
  if (pendingUndo()?.gruppe === gruppe) { clearUndo(); window.dispatchEvent(new CustomEvent(TRASH_EVENT)) }
  return r
}

// For the strikk routes, which move to the trash themselves and answer with the group.
export function announceTrash(t: Trashed) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ ...t, at: Date.now() })) } catch { /* the event still shows it */ }
  window.dispatchEvent(new CustomEvent(TRASH_EVENT))
}

export function pendingUndo(now = Date.now()): Trashed | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const t = JSON.parse(raw) as Trashed & { at: number }
    return now - t.at < UNDO_MS ? t : null
  } catch { return null }
}

export function clearUndo() {
  try { sessionStorage.removeItem(KEY) } catch { /* nothing kept */ }
}
