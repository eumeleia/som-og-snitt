'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { OPEN_SY_PROJECT_EVENT } from '@/lib/menu-pin'
import { MODES, currentMode, pathMode, setMode, useMode, type Mode } from '@/lib/mode'
import { sortByLastOpened } from '@/app/strikk/_lib/projects'
import { hasIndexedDb, idbStore } from '@/app/strikk/_lib/offline'
import { STRIKK_NAV, STRIKK_TOOLS } from '@/app/strikk/sections'
import OverviewButton from '@/app/strikk/_components/OverviewButton'
import { NavIcon, type IconName } from './DashboardIcons'

const MODE_LABEL: Record<Mode, string> = { strikk: 'Strikk', sy: 'Sying' }

interface Item { label: string; href: string; icon: IconName }

const STRIKK_ICONS: Record<string, IconName> = {
  '/strikk/oppskrifter': 'book', '/strikk/prosjekter': 'folder', '/strikk/garnlager': 'yarn',
}

// Teknikker is shared between the modes (pathMode gives null), so it is a tab in both rows and
// the row shown on it is the one of the mode Maria came from.
const TECHNIQUES_TAB = { label: 'Teknikker', href: '/dashboard/techniques' }

// Top tabs per mode. Tools sit behind «Verktøy»; sewing has none yet.
export const MODE_TABS: Record<Mode, { nav: { label: string; href: string }[]; tools: { label: string; href: string }[] }> = {
  strikk: { nav: [...STRIKK_NAV, TECHNIQUES_TAB], tools: STRIKK_TOOLS },
  sy: {
    nav: [
      { label: 'Oppskrifter', href: '/dashboard/recipes' },
      { label: 'Prosjekter', href: '/dashboard/projects' },
      { label: 'Lager', href: '/dashboard/inventory' },
      TECHNIQUES_TAB,
    ],
    tools: [],
  },
}

// The first place in the bottom bar is «Fortsett» (ContinueSlot); Hjem is the logo.
export const BOTTOM_BAR: Record<Mode, Item[]> = {
  strikk: [
    ...STRIKK_NAV.map(s => ({ ...s, icon: STRIKK_ICONS[s.href] ?? 'yarn' })),
  ],
  sy: [
    { label: 'Oppskrifter', href: '/dashboard/recipes', icon: 'book' },
    { label: 'Prosjekter', href: '/dashboard/projects', icon: 'folder' },
    { label: 'Lager', href: '/dashboard/inventory', icon: 'box' },
  ],
}

function matches(href: string, pathname: string): boolean {
  if (href === '/dashboard') return pathname === href
  return pathname === href || pathname.startsWith(href + '/')
}

// A page that belongs to one mode switches to it, before paint, so the menu never shows
// the other mode's items for the page you are on.
export function ModeRouteSync() {
  const pathname = usePathname()
  useLayoutEffect(() => {
    const m = pathMode(pathname)
    if (m && m !== currentMode()) setMode(m)
  }, [pathname])
  return null
}

// Active state comes from CSS (mode-* variants) so it is right on first paint.
export function ModeToggle({ className = '' }: { className?: string }) {
  const mode = useMode()
  return (
    <div role="tablist" aria-label="Strikk eller sying" className={`flex gap-1 bg-white rounded-xl p-1 border border-stone-200 shadow-sm ${className}`}>
      {MODES.map(m => (
        <button key={m} role="tab" aria-selected={mode === m} data-mode-button={m} onClick={() => setMode(m, { byUser: true })}
          className={`flex-1 h-9 rounded-lg text-sm font-medium transition-colors text-stone-500 ${
            m === 'strikk' ? 'mode-strikk:bg-stone-800 mode-strikk:text-white' : 'mode-sy:bg-stone-800 mode-sy:text-white'
          }`}>
          {MODE_LABEL[m]}
        </button>
      ))}
    </div>
  )
}

function ToolsMenu({ tools, pathname }: { tools: { label: string; href: string }[]; pathname: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const active = tools.find(t => matches(t.href, pathname))

  useEffect(() => {
    if (!open) return
    function onOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onEscape(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('keydown', onEscape)
    return () => { document.removeEventListener('mousedown', onOutside); document.removeEventListener('keydown', onEscape) }
  }, [open])

  return (
    <div ref={ref} className="relative shrink-0">
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="true"
        className={`flex items-center gap-1 px-1.5 sm:px-3 py-3 text-sm border-b-2 -mb-px transition-colors ${
          active ? 'border-[#8B6340] text-stone-800 font-medium' : 'border-transparent text-stone-500 hover:text-stone-700'
        }`}>
        Verktøy
        <NavIcon name="chevronDown" className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-xl border border-stone-200 shadow-lg py-1 z-30">
          <p className="px-4 pt-1.5 pb-1 text-[11px] uppercase tracking-wide text-stone-400">Verktøy</p>
          {tools.map(t => (
            <Link key={t.href} href={t.href} onClick={() => setOpen(false)}
              aria-current={matches(t.href, pathname) ? 'page' : undefined}
              className={`block px-4 py-2.5 text-sm transition-colors hover:bg-stone-50 ${matches(t.href, pathname) ? 'text-stone-900 font-medium' : 'text-stone-700'}`}>
              {t.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

// Tabs for the active mode, shown only on pages that are one of its tabs or tools.
export function ModeTabs() {
  const pathname = usePathname()
  return (
    <>
      {MODES.map(m => {
        const { nav, tools } = MODE_TABS[m]
        if (![...nav, ...tools].some(t => matches(t.href, pathname))) return null
        return (
          // Below 768 px the bottom bar is the navigation, so the tab row is hidden there.
          <div key={m} data-mode-only={m} className="hidden md:flex flex-wrap items-center gap-x-1 sm:gap-x-2 border-b border-stone-200 px-2 sm:px-8">
            <nav className="relative flex flex-1 min-w-0 sm:gap-1" aria-label={MODE_LABEL[m]}>
              {nav.map(s => {
                const active = matches(s.href, pathname)
                return (
                  <Link key={s.href} href={s.href} aria-current={active ? 'page' : undefined}
                    className={`shrink-0 px-1.5 sm:px-3 py-3 text-sm border-b-2 -mb-px transition-colors ${
                      active ? 'border-[#8B6340] text-stone-800 font-medium' : 'border-transparent text-stone-500 hover:text-stone-700'
                    }`}>
                    {s.label}
                  </Link>
                )
              })}
              {tools.length > 0 && <ToolsMenu tools={tools} pathname={pathname} />}
            </nav>
            {m === 'strikk' && <OverviewButton />}
          </div>
        )
      })}
    </>
  )
}

// The project last opened in a mode, for «Fortsett». pdf: a sewing project with a recipe
// PDF, opened in its PDF viewer.
type ContinueTarget = { id: string; pdf: boolean } | null
const CONTINUE_KEY = 'continue-target'

async function findContinueTarget(mode: Mode): Promise<ContinueTarget> {
  if (mode === 'strikk') {
    const { data, error } = await supabase.from('strikk_project')
      .select('id, created_at, updated_at, last_opened_at').eq('status', 'in_progress')
    if (!error) {
      const first = sortByLastOpened(data ?? [], p => p.updated_at)[0]
      return first ? { id: first.id, pdf: true } : null
    }
    // Without a network: the projects in progress stored on this device.
    if (!hasIndexedDb()) throw error
    const bundles = await idbStore.listBundles()
    const first = sortByLastOpened(bundles.map(b => b.project), p => p.updated_at)[0]
    return first ? { id: first.id, pdf: true } : null
  }
  const { data, error } = await supabase.from('projects')
    .select('id, created_at, last_opened_at, pdfs:data->pdfs').eq('data->>status', 'Aktiv').is('slettet_tid', null)
  if (error) throw error
  const rows = (data ?? []) as { id: string; created_at: string; last_opened_at: string | null; pdfs: { type?: string }[] | null }[]
  const first = sortByLastOpened(rows)[0]
  return first ? { id: first.id, pdf: (first.pdfs ?? []).some(p => (p.type ?? 'Annet') === 'Oppskrift') } : null
}

function readCached(mode: Mode): ContinueTarget | undefined {
  try {
    const raw = localStorage.getItem(`${CONTINUE_KEY}:${mode}`)
    return raw === null ? undefined : JSON.parse(raw)
  } catch { return undefined }
}

// Asked again on every page change, so a project opened in between is the one shown.
// The last answer is kept on the device, so the button does not flash Hjem first.
function useContinueTarget(mode: Mode, pathname: string): ContinueTarget {
  const [target, setTarget] = useState<ContinueTarget>(null)
  useEffect(() => {
    let alive = true
    const cached = readCached(mode)
    if (cached !== undefined) queueMicrotask(() => { if (alive) setTarget(cached) })
    findContinueTarget(mode)
      .then(t => {
        if (!alive) return
        setTarget(t)
        try { localStorage.setItem(`${CONTINUE_KEY}:${mode}`, JSON.stringify(t)) } catch { /* convenience only */ }
      })
      .catch(err => console.error('[bottombar] fortsett', err))
    return () => { alive = false }
  }, [mode, pathname])
  return target
}

const itemCls = (active: boolean) => `h-full flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
  active ? 'text-[#8B6340] font-medium' : 'text-stone-500'
}`

// «Fortsett»: one tap into the last opened project's recipe. With no project, Hjem.
function ContinueSlot({ mode, pathname }: { mode: Mode; pathname: string }) {
  const router = useRouter()
  const target = useContinueTarget(mode, pathname)
  if (!target) {
    return (
      <Link href="/dashboard" aria-current={pathname === '/dashboard' ? 'page' : undefined} className={itemCls(pathname === '/dashboard')}>
        <NavIcon name="home" className="w-5 h-5" />
        Hjem
      </Link>
    )
  }
  if (mode === 'strikk') {
    return (
      <Link href={`/strikk/prosjekt/${target.id}?view=pdf`} className={itemCls(false)}>
        <NavIcon name="play" className="w-5 h-5" />
        Fortsett
      </Link>
    )
  }
  // A sewing project opens inside the projects page, which reads these keys. A button, not
  // a link: it opens the recipe there, not the list that «Prosjekter» leads to.
  return (
    <button type="button" className={`w-full ${itemCls(false)}`}
      onClick={() => {
        sessionStorage.setItem(target.pdf ? 'openProjectPdfId' : 'openProjectId', target.id)
        if (pathname === '/dashboard/projects') window.dispatchEvent(new Event(OPEN_SY_PROJECT_EVENT))
        else router.push('/dashboard/projects')
      }}>
      <NavIcon name="play" className="w-5 h-5" />
      Fortsett
    </button>
  )
}

// Phone only (hidden from 768 px). Its height plus the safe area is --bottombar-space,
// which the layout adds as bottom padding.
export function MobileBottomBar() {
  const pathname = usePathname()
  return (
    <>
      {MODES.map(m => (
        <nav key={m} data-mode-only={m} data-bottombar aria-label={`${MODE_LABEL[m]}: hovedmeny`}
          className="md:hidden fixed inset-x-0 bottom-0 z-30 bg-[#FAF7F4]/95 backdrop-blur border-t border-stone-200 pb-[env(safe-area-inset-bottom)]">
          <ul className="flex h-14">
            <li className="flex-1"><ContinueSlot mode={m} pathname={pathname} /></li>
            {BOTTOM_BAR[m].map(item => {
              const active = matches(item.href, pathname)
              return (
                <li key={item.href} className="flex-1">
                  <Link href={item.href} aria-current={active ? 'page' : undefined} className={itemCls(active)}>
                    <NavIcon name={item.icon} className="w-5 h-5" />
                    {item.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      ))}
    </>
  )
}
