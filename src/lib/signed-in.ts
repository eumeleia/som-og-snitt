import { supabase } from '@/lib/supabase'
import { decideSignedIn, hasStoredSession, signedInOrOffline } from '@/lib/offline-auth'

// Whether to show the app or the login page, without waiting on a token refresh that
// cannot finish on a weak or missing network.
export function signedIn(): Promise<boolean> {
  return decideSignedIn({
    online: navigator.onLine,
    stored: hasStoredSession(),
    check: () => supabase.auth.getSession().then(({ data, error }) => signedInOrOffline(data.session, error)),
    waitMs: 2500,
  })
}
