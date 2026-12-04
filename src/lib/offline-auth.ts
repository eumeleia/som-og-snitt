import type { AuthError, Session } from '@supabase/supabase-js'

// Without a network an expired login cannot be renewed, and getSession then answers
// «no session» while the session is still stored. That must not send Maria to the login
// page when she opens a project offline: the stored project data is used instead.
export function signedInOrOffline(session: Session | null, error: AuthError | null): boolean {
  if (session) return true
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  return offline || error?.name === 'AuthRetryableFetchError'
}

// supabase-js' default storage key (SupabaseClient: `sb-${hostname.split('.')[0]}-auth-token`).
export function sessionStorageKey(url: string): string {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`
}

// A login is stored when the saved session has a refresh token. Read straight from
// localStorage, because getSession blocks for about 50 s offline with an expired token
// (two 25 s refresh attempts, auth-js 2.105.4).
export function hasStoredSession(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
  url: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): boolean {
  if (!storage || !url) return false
  try {
    const raw = storage.getItem(sessionStorageKey(url))
    if (!raw) return false
    const s = JSON.parse(raw) as { refresh_token?: unknown } | null
    return typeof s?.refresh_token === 'string' && s.refresh_token.length > 0
  } catch {
    return false
  }
}

export async function decideSignedIn({ online, stored, check, waitMs }: {
  online: boolean
  stored: boolean
  check: () => Promise<boolean>
  waitMs: number
}): Promise<boolean> {
  if (!online && stored) return true
  const checked = check().catch(() => stored)
  if (!stored) return checked
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), waitMs) })
  try {
    return await Promise.race([checked, late])
  } finally {
    clearTimeout(timer)
  }
}
