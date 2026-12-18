'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { signedIn } from '@/lib/signed-in'
import { currentMode } from '@/lib/mode'
import { hasIndexedDb, idbStore, offlineReady } from '@/app/strikk/_lib/offline'
import { pickStartProject, readLastPdf, START_DONE_KEY, startNavigation } from '@/app/strikk/_lib/last-pdf'
import { markInApp } from '@/lib/in-app-history'

// Reached only when the app is opened (start_url). The home-screen app on a phone, in
// knitting mode, opens the PDF last read on this device instead of Hjem.
function isPhoneApp(): boolean {
  const standalone = window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
  return standalone && window.matchMedia('(max-width: 767px)').matches
}

// From the copies on this device only, so it takes milliseconds and works without a network.
// A stuck IndexedDB must not hold the app: after 1 s it starts on Hjem.
async function startProject(): Promise<string | null> {
  if (!hasIndexedDb()) return null
  const pick = Promise.all([idbStore.listBundles(), offlineReady(idbStore)])
    .then(([bundles, ready]) => pickStartProject(readLastPdf(), bundles, ready))
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 1000))
  return Promise.race([pick, timeout]).catch(() => null)
}

function readStartDone(): boolean {
  try { return sessionStorage.getItem(START_DONE_KEY) === '1' } catch { return false }
}

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    void (async () => {
      const ok = await signedIn()
      const startDone = readStartDone()
      const phoneApp = ok && !startDone && isPhoneApp() && currentMode() === 'strikk'
      const projectId = phoneApp ? await startProject() : null
      const next = startNavigation({ signedIn: ok, phoneApp, mode: currentMode(), projectId, startDone })
      if (!next.push) { router.replace(next.path); return }
      // The PDF's back button returns here only if the page counts as an app page.
      markInApp()
      try { sessionStorage.setItem(START_DONE_KEY, '1') } catch { /* back would open the PDF again */ }
      router.push(next.path)
    })()
  }, [router])

  return null
}
