import { supabase } from '@/lib/supabase'

// «Fest til meny»: one knitting and one sewing project as shortcuts at the top of the
// side menu. Stored in menu_pin (migration 027), one row per kind.

export type PinKind = 'strikk' | 'sy'
export const PIN_KINDS: readonly PinKind[] = ['strikk', 'sy']

export interface MenuPin { kind: PinKind; projectId: string; name: string }

export const PIN_EVENT = 'menu-pin-changed'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parsePinBody(body: unknown): { kind: PinKind; projectId: string | null } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Mangler data' }
  const { kind, project_id } = body as Record<string, unknown>
  if (!PIN_KINDS.includes(kind as PinKind)) return { error: 'Ukjent type' }
  if (project_id === null) return { kind: kind as PinKind, projectId: null }
  if (typeof project_id !== 'string' || !UUID.test(project_id)) return { error: 'Ugyldig prosjekt-id' }
  return { kind: kind as PinKind, projectId: project_id }
}

// The pins last read from the database, so the menu shows them at once and without a network.
export const STORED_PINS_KEY = 'menu-pins'

export function parseStoredPins(raw: string | null): MenuPin[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as unknown
    if (!Array.isArray(v)) return []
    return v.filter((p): p is MenuPin => !!p && typeof p === 'object'
      && PIN_KINDS.includes((p as MenuPin).kind)
      && typeof (p as MenuPin).projectId === 'string' && UUID.test((p as MenuPin).projectId)
      && typeof (p as MenuPin).name === 'string')
  } catch {
    return []
  }
}

export function storedPins(): MenuPin[] {
  try {
    return parseStoredPins(window.localStorage.getItem(STORED_PINS_KEY))
  } catch {
    return []
  }
}

function storePins(pins: MenuPin[]) {
  try { window.localStorage.setItem(STORED_PINS_KEY, JSON.stringify(pins)) } catch { /* full or blocked */ }
}

const isMissingTable = (code: string | undefined) => code === '42P01' || code === 'PGRST205'

// Pins whose project still exists, with the name shown in the menu. Empty when the
// table does not exist yet (migration 027 not run); the stored pins when the database
// cannot be reached.
export async function loadPins(): Promise<MenuPin[]> {
  const { data, error } = await supabase.from('menu_pin').select('kind, project_id')
  if (error) return isMissingTable(error.code) ? [] : storedPins()
  if (!data) return storedPins()
  const out: MenuPin[] = []
  for (const row of data as { kind: PinKind; project_id: string }[]) {
    if (row.kind === 'strikk') {
      const { data: p, error: pErr } = await supabase.from('strikk_project')
        .select('id, name, strikk_oppskrift(title)').eq('id', row.project_id).maybeSingle()
      if (pErr) return storedPins()
      if (!p) continue
      const recipe = (p as unknown as { strikk_oppskrift: { title: string | null } | null }).strikk_oppskrift
      out.push({ kind: 'strikk', projectId: p.id, name: p.name || recipe?.title || 'Uten navn' })
    } else {
      const { data: p, error: pErr } = await supabase.from('projects').select('id, data->>name').eq('id', row.project_id).is('slettet_tid', null).maybeSingle()
      if (pErr) return storedPins()
      if (!p) continue
      out.push({ kind: 'sy', projectId: p.id, name: (p as { name: string | null }).name || 'Uten navn' })
    }
  }
  const sorted = out.sort((a, b) => PIN_KINDS.indexOf(a.kind) - PIN_KINDS.indexOf(b.kind))
  storePins(sorted)
  return sorted
}

export async function savePin(kind: PinKind, projectId: string | null): Promise<void> {
  const res = await fetch('/api/menu-pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, project_id: projectId }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error || `Feil ${res.status}`)
  }
  window.dispatchEvent(new Event(PIN_EVENT))
  void loadPins()
}

// The sewing projects page opens a project named in sessionStorage; this event tells an
// already-open page to look again.
export const OPEN_SY_PROJECT_EVENT = 'open-sy-project'
