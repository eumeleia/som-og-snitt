'use client'

import { useEffect } from 'react'

// Set by every page inside the app's shell, so a full-screen page (the recipe PDF) knows the
// tab has an app page behind it and «back» can return there with router.back() instead of a
// fixed list. Per tab: a recipe opened in a new tab or from outside the app has nothing behind it.
const KEY = 'som:inAppHistory'

export function useMarkInApp() {
  useEffect(() => {
    try { sessionStorage.setItem(KEY, '1') } catch { /* not kept: back uses the fallback */ }
  }, [])
}

export function hasAppPageBehind(): boolean {
  try { return sessionStorage.getItem(KEY) === '1' } catch { return false }
}
