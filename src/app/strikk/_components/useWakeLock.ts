'use client'

import { useEffect, useState } from 'react'

// Keeps the screen on while active: the PDF of a project, and the chart view. Asked for
// again when the page is shown again and on a tap, since Safari lets the lock go when the
// page is hidden. null until known; false when the browser refuses or has no wake lock.
export function useWakeLock(active: boolean) {
  const [got, setGot] = useState<boolean | null>(null)
  useEffect(() => {
    if (!active) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    async function request() {
      if (cancelled || document.visibilityState !== 'visible' || (lock && !lock.released)) return
      if (!('wakeLock' in navigator)) { setGot(false); return }
      try {
        lock = await navigator.wakeLock.request('screen')
        setGot(true)
        lock.addEventListener('release', () => setGot(false))
      } catch {
        setGot(false)
      }
    }
    void request()
    document.addEventListener('visibilitychange', request)
    document.addEventListener('pointerdown', request)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', request)
      document.removeEventListener('pointerdown', request)
      void lock?.release()
    }
  }, [active])
  return got
}
