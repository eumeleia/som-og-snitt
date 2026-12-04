// The reading position on this device, in localStorage, written every time the position
// is saved and when the page is hidden. It wins over the copy and the database when the
// project opens, so the PDF starts where Maria last was on this device even when the save
// to the database did not get through.

export interface LocalPosition { page: number; offset: number; at: string }

export const localPositionKey = (projectId: string) => `strikk-position:${projectId}`

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>
const local = (): Storage | null => (typeof window !== 'undefined' ? window.localStorage : null)

export function parseLocalPosition(raw: string | null): LocalPosition | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<LocalPosition> | null
    if (!v || !Number.isInteger(v.page) || (v.page as number) < 1) return null
    if (typeof v.offset !== 'number' || !Number.isFinite(v.offset)) return null
    return { page: v.page as number, offset: Math.min(1, Math.max(0, v.offset)), at: typeof v.at === 'string' ? v.at : '' }
  } catch {
    return null
  }
}

export function readLocalPosition(projectId: string, storage: Storage | null = local()): LocalPosition | null {
  try {
    return parseLocalPosition(storage?.getItem(localPositionKey(projectId)) ?? null)
  } catch {
    return null
  }
}

export function writeLocalPosition(projectId: string, p: { page: number; offset: number }, storage: Storage | null = local(), now = () => new Date().toISOString()) {
  try {
    storage?.setItem(localPositionKey(projectId), JSON.stringify({ page: p.page, offset: p.offset, at: now() }))
  } catch { /* full or blocked storage: the database still has the position */ }
}

// The project with the position from this device, when there is one.
export function withLocalPosition<T extends { last_page: number | null; last_offset: number | null }>(p: T, pos: LocalPosition | null): T {
  return pos ? { ...p, last_page: pos.page, last_offset: pos.offset } : p
}
