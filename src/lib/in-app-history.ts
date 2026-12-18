'use client'

import { useEffect } from 'react'

// Set by every page inside the app's shell, so a full-screen page (the recipe PDF) knows the
// tab has an app page behind it and «back» can return there with history.back() instead of a
// fixed list. Per tab: a recipe opened in a new tab or from outside the app has nothing behind it.
const KEY = 'som:inAppHistory'

export function markInApp() {
  try { sessionStorage.setItem(KEY, '1') } catch { /* not kept: back uses the fallback */ }
}

export function useMarkInApp() {
  useEffect(() => { markInApp() }, [])
}

export function hasAppPageBehind(): boolean {
  try { return sessionStorage.getItem(KEY) === '1' } catch { return false }
}

export const BACK_FALLBACK_MS = 500

export interface BackEnv {
  hasAppPageBehind: () => boolean
  back: () => void
  replace: (href: string) => void
  // Where popstate and pagehide arrive: window in the app.
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
}

// history.back() does nothing when the entry behind belongs to no page (the first entry of a
// home-screen app), so the button would be dead: without popstate or pagehide soon after, the
// fallback is opened instead.
export function goBackWith(env: BackEnv, fallback: string) {
  if (!env.hasAppPageBehind()) { env.replace(fallback); return }
  const left = () => cleanup()
  const timer = env.setTimeout(() => { cleanup(); env.replace(fallback) }, BACK_FALLBACK_MS)
  function cleanup() {
    env.clearTimeout(timer)
    env.target.removeEventListener('popstate', left)
    env.target.removeEventListener('pagehide', left)
  }
  env.target.addEventListener('popstate', left)
  env.target.addEventListener('pagehide', left)
  env.back()
}

export function goBackInApp(router: { replace: (href: string) => void }, fallback: string) {
  goBackWith({
    hasAppPageBehind,
    back: () => window.history.back(),
    replace: href => router.replace(href),
    target: window,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: id => window.clearTimeout(id as number),
  }, fallback)
}
