'use client'

import { useEffect } from 'react'

// Keeps the knitting projects in progress on this device for use without a network:
// 3 s after any page opens (so the page itself loads first), and when the network comes back.
export function OfflineSync() {
  useEffect(() => {
    const sync = () => {
      void import('@/app/strikk/_lib/project-bundle')
        .then(m => m.runOfflineSync())
        .catch(err => console.error('[offline] sync', err))
    }
    const t = setTimeout(sync, 3000)
    window.addEventListener('online', sync)
    return () => { clearTimeout(t); window.removeEventListener('online', sync) }
  }, [])
  return null
}
