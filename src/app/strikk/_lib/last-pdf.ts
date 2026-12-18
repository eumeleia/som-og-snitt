// The knitting project last shown in PDF view on this device, so the home-screen app on a
// phone can open straight into it. Kept apart from local-position, which is only written
// when the reading position is saved.
import { sortByLastOpened, type Project } from './projects'

export interface LastPdf { id: string; at: string }

export const LAST_PDF_KEY = 'strikk-last-pdf'

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
const local = (): Storage | null => (typeof window !== 'undefined' ? window.localStorage : null)

export function parseLastPdf(raw: string | null): LastPdf | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<LastPdf> | null
    if (!v || typeof v.id !== 'string' || v.id === '' || typeof v.at !== 'string') return null
    return { id: v.id, at: v.at }
  } catch {
    return null
  }
}

export function readLastPdf(storage: Storage | null = local()): LastPdf | null {
  try {
    return parseLastPdf(storage?.getItem(LAST_PDF_KEY) ?? null)
  } catch {
    return null
  }
}

export function writeLastPdf(id: string, storage: Storage | null = local(), now = () => new Date().toISOString()) {
  try {
    storage?.setItem(LAST_PDF_KEY, JSON.stringify({ id, at: now() }))
  } catch { /* full or blocked storage: the app then starts on Hjem */ }
}

export interface StoredProject {
  projectId: string
  project: Pick<Project, 'status' | 'last_opened_at' | 'created_at'>
}

// Only a project in progress with its PDF on the device: the start must work without a network.
export function pickStartProject(last: LastPdf | null, stored: StoredProject[], ready: Set<string>): string | null {
  const candidates = stored.filter(b => b.project.status === 'in_progress' && ready.has(b.projectId))
  if (last && candidates.some(b => b.projectId === last.id)) return last.id
  const newest = sortByLastOpened(candidates.map(b => ({ ...b.project, id: b.projectId })))[0]
  return newest?.id ?? null
}

export function startPath(o: { signedIn: boolean; phoneApp: boolean; mode: string; projectId: string | null }): string {
  if (!o.signedIn) return '/login'
  if (o.phoneApp && o.mode === 'strikk' && o.projectId) return `/strikk/prosjekt/${o.projectId}?view=pdf`
  return '/dashboard'
}

// Set when the start page has opened the PDF with push, so it lies behind the PDF. Back to
// it later in the same session goes on to Hjem, never into the PDF again.
export const START_DONE_KEY = 'som:startDone'

export function startNavigation(o: { signedIn: boolean; phoneApp: boolean; mode: string; projectId: string | null; startDone: boolean }): { path: string; push: boolean } {
  if (o.startDone) return { path: o.signedIn ? '/dashboard' : '/login', push: false }
  const path = startPath(o)
  return { path, push: path.startsWith('/strikk/prosjekt/') }
}
