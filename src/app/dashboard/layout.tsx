'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { NavIcon } from './_shared/DashboardIcons'
import { SidebarContent } from './_shared/DashboardNav'
import { MobileBottomBar, ModeRouteSync, ModeTabs } from './_shared/ModeNav'
import { isMode, syncModeFromUser } from '@/lib/mode'
import { runOfflineSync } from '@/app/strikk/_lib/project-bundle'
import { useMarkInApp } from '@/lib/in-app-history'
import UndoTrashToast from '@/components/UndoTrashToast'

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const menuRef = useRef<HTMLDivElement>(null)
  useMarkInApp()

  const [userName, setUserName]     = useState<string>('Min konto')
  const [menuOpen, setMenuOpen]     = useState(false)
  // Persistent sidebar på desktop (lg+), overlegg på mobil — se DashboardNav.tsx.
  // Uavhengige tilstander: mobileOpen styrer bare overlegget (skjult over lg via
  // lg:hidden på selve elementet), desktopOpen bare den faste kolonnen (skjult
  // under lg). Hamburgerknappen i toppfeltet setter alltid begge til true —
  // riktig variant vises uansett fordi CSS-en over skjuler den andre.
  // The page the phone menu was opened on: it counts as open only there, so going to
  // another page (a link, the back gesture) never leaves the overlay behind.
  const pathname = usePathname()
  const [mobileOpenAt, setMobileOpenAt] = useState<string | null>(null)
  const mobileOpen = mobileOpenAt === pathname
  const setMobileOpen = (open: boolean) => setMobileOpenAt(open ? pathname : null)
  const [desktopOpen, setDesktopOpen] = useState(true)

  useEffect(() => {
    if (!mobileOpen) return
    function onEscape(e: KeyboardEvent) { if (e.key === 'Escape') setMobileOpenAt(null) }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [mobileOpen])

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const user = data.user
      if (!user) return
      const remote = user.user_metadata?.mode
      syncModeFromUser(isMode(remote) ? remote : null)
      const fullName: string = user.user_metadata?.full_name ?? user.user_metadata?.name ?? ''
      const firstName = fullName.split(' ')[0].trim()
      if (firstName) { setUserName(firstName); return }
      const emailPrefix = user.email?.split('@')[0] ?? ''
      if (emailPrefix) setUserName(emailPrefix)
    })
  }, [])

  // Keeps the knitting projects in progress on this device for use without a network:
  // when the app opens, and when the network comes back.
  useEffect(() => {
    void runOfflineSync()
    const again = () => { void runOfflineSync() }
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    function onOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [menuOpen])

  function handleLogout() {
    supabase.auth.signOut().then(() => { window.location.href = '/login' })
  }

  function closeMenus() { setMobileOpen(false) }

  return (
    <div className="has-bottombar min-h-screen overflow-x-hidden flex" style={{ backgroundColor: '#FAF7F4' }}>
      <ModeRouteSync />
      <UndoTrashToast />
      {/* Desktop persistent sidebar */}
      {desktopOpen && (
        <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:flex-shrink-0 lg:sticky lg:top-0 lg:h-screen border-r border-stone-200">
          <SidebarContent onNavigate={() => {}} onClose={() => setDesktopOpen(false)} />
        </aside>
      )}

      {/* Mobile overlay */}
      {mobileOpen && (
        <>
          {/* cursor-pointer: without it Safari on iPhone does not send the tap as a click. */}
          <div data-sidebar-backdrop aria-hidden className="fixed inset-0 bg-black/30 z-40 lg:hidden cursor-pointer" onClick={() => setMobileOpen(false)} />
          <aside className="fixed inset-y-0 left-0 w-72 max-w-[85vw] z-50 bg-[#FAF7F4] border-r border-stone-200 lg:hidden">
            <SidebarContent onNavigate={closeMenus} onClose={() => setMobileOpen(false)} />
          </aside>
        </>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="relative sticky top-0 z-20 bg-[#FAF7F4] border-b border-stone-200 h-[88px] flex-shrink-0">
          <div className="flex items-center justify-between h-full px-4 sm:px-8">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setMobileOpen(true)}
                aria-label="Åpne sidemeny"
                className="lg:hidden p-2 -ml-2 text-stone-600 hover:bg-stone-100 rounded-lg transition-colors"
              >
                <NavIcon name="menu" className="w-6 h-6" />
              </button>
              {!desktopOpen && (
                <button
                  onClick={() => setDesktopOpen(true)}
                  aria-label="Åpne sidemeny"
                  className="hidden lg:flex p-2 -ml-2 text-stone-600 hover:bg-stone-100 rounded-lg transition-colors"
                >
                  <NavIcon name="menu" className="w-6 h-6" />
                </button>
              )}
              <Link href="/dashboard" aria-label="Hjem" className="hidden lg:block ml-1">
                <Image src="/logo.png" alt="" width={0} height={0} sizes="100vw"
                  className="h-10 w-auto" priority />
              </Link>
            </div>

            {/* Account dropdown */}
            <div ref={menuRef} className="relative">
              <button
                onClick={() => setMenuOpen(o => !o)}
                aria-label="Konto"
                aria-expanded={menuOpen}
                aria-haspopup="true"
                className="flex items-center gap-1 px-2.5 py-1.5 text-xs sm:text-sm text-stone-500 hover:bg-stone-100 rounded-lg transition-colors min-h-[44px]"
              >
                {/* Person icon — shown on mobile in place of name */}
                <svg className="w-4 h-4 sm:hidden flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                    d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <span className="hidden sm:inline">{userName}</span>
                <svg className="w-3 h-3 flex-shrink-0 transition-transform duration-150"
                  style={{ transform: menuOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-xl border border-stone-200 shadow-lg py-1 z-30">
                  <p className="px-4 pt-2 pb-1.5 text-xs text-stone-400 truncate">Innlogget som {userName}</p>
                  <div className="border-t border-stone-100 my-1" />
                  <Link
                    href="/dashboard/settings"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center px-4 py-2.5 text-sm text-stone-700 hover:bg-stone-50 transition-colors"
                  >
                    Innstillinger
                  </Link>
                  <div className="border-t border-stone-100 my-1" />
                  <button
                    onClick={() => { setMenuOpen(false); handleLogout() }}
                    className="w-full text-left flex items-center px-4 py-2.5 text-sm text-stone-700 hover:bg-stone-50 transition-colors"
                  >
                    Logg ut
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Mobil: logo sentrert uavhengig av hamburger/kontomeny-bredden på sidene */}
          <Link href="/dashboard" aria-label="Hjem" className="lg:hidden absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <Image src="/logo.png" alt="" width={0} height={0} sizes="100vw"
              className="h-10 w-auto" priority />
          </Link>
        </header>

        <ModeTabs />
        <main className="flex-1 min-w-0 pb-[var(--bottombar-space)]">{children}</main>
        <MobileBottomBar />
      </div>
    </div>
  )
}
