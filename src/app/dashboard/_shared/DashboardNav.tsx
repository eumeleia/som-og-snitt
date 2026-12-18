'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { loadPins, OPEN_SY_PROJECT_EVENT, PIN_EVENT, storedPins, type MenuPin } from '@/lib/menu-pin'
import { NavIcon, type IconName } from './DashboardIcons'
import { STRIKK_NAV, STRIKK_TOOLS } from '@/app/strikk/sections'
import { OverviewMenuRow } from '@/app/strikk/_components/OverviewButton'
import type { Mode } from '@/lib/mode'
import { ModeToggle } from './ModeNav'

interface NavLeaf {
  label: string
  href: string
  icon?: IconName
  // Nøkkel/verdi i søkestrengen som gjør akkurat DENNE undermenylenken aktiv —
  // for Prosjekter (status) og Lager (kategori), som styrer fane via URL i stedet
  // for egen rute. Path-baserte undersider (Broderi) trenger ikke dette.
  activeQuery?: { key: string; value: string }
}

// A leaf without activeQuery is its own page: active on exactly its path.
function isLeafActive(leaf: NavLeaf, pathname: string, search: URLSearchParams | null): boolean {
  if (leaf.activeQuery) return search?.get(leaf.activeQuery.key) === leaf.activeQuery.value
  return pathname === leaf.href
}

interface NavSection {
  label: string
  icon: IconName
  href?: string
  exact?: boolean
  // The submenu stands open unless Maria closes it.
  openByDefault?: boolean
  children?: NavLeaf[]
}

// Modusbryteren øverst, så «Festet», Hjem og bare den aktive modusens punkter. Begge
// modusene rendres og den inaktive skjules med CSS (data-mode-only), se src/lib/mode.ts.
// Prosjekter og Lager i sy har egne undermenyer (status og kategori styres via søkestrengen).
const HOME: NavSection = { label: 'Hjem', icon: 'home', href: '/dashboard' }

const STRIKK_ICONS: Record<string, IconName> = {
  '/strikk/oppskrifter': 'book', '/strikk/prosjekter': 'folder', '/strikk/garnlager': 'yarn', '/strikk/teknikker': 'thread',
}

// Behind «Verktøy» in the tab row on a wider screen; here on a phone, where that row is hidden.
const TOOL_ICONS: Record<string, IconName> = { '/strikk/gjennomgang': 'check', '/strikk/okefelle': 'plusminus' }
const STRIKK_TOOL_SECTIONS: NavSection[] = STRIKK_TOOLS.map(t => ({ label: t.label, href: t.href, icon: TOOL_ICONS[t.href] ?? 'gear' }))

// Sewing techniques; the knitting ones are /strikk/teknikker in STRIKK_NAV.
const TECHNIQUES: NavSection = { label: 'Teknikker', icon: 'scissors', href: '/dashboard/techniques' }
// One wish list page; it shows the wishes of the mode Maria is in.
const WISHLIST: NavSection = { label: 'Ønskeliste', icon: 'heart', href: '/dashboard/onskeliste' }
// One trash for both modes (strikk, sying, teknikker, broderi).
const TRASH: NavSection = { label: 'Søppelkurv', icon: 'trash', href: '/dashboard/soppelkurv' }

// label: null = no heading (the toggle above already says which mode this is).
const GROUPS: { mode: Mode; label: string | null; sections: NavSection[] }[] = [
  {
    mode: 'strikk',
    label: null,
    sections: [
      ...STRIKK_NAV.map(s => ({ label: s.label, href: s.href, icon: STRIKK_ICONS[s.href] ?? 'yarn' as IconName })),
      WISHLIST,
    ],
  },
  {
    mode: 'sy',
    label: null,
    sections: [
      { label: 'Oppskrifter', icon: 'book', href: '/dashboard/recipes' },
      {
        label: 'Prosjekter', icon: 'folder', href: '/dashboard/projects',
        children: [
          { label: 'Planlagt', href: '/dashboard/projects?status=Planlagt', activeQuery: { key: 'status', value: 'Planlagt' } },
          { label: 'Aktiv',    href: '/dashboard/projects?status=Aktiv',    activeQuery: { key: 'status', value: 'Aktiv' } },
          { label: 'Fullført', href: '/dashboard/projects?status=Fullført', activeQuery: { key: 'status', value: 'Fullført' } },
        ],
      },
      TECHNIQUES,
      {
        label: 'Lager', icon: 'box', href: '/dashboard/inventory',
        children: [
          { label: 'Stoff',    href: '/dashboard/inventory?kategori=Stoff',    icon: 'fabric', activeQuery: { key: 'kategori', value: 'Stoff' } },
          { label: 'Tilbehør', href: '/dashboard/inventory?kategori=Tilbehør', icon: 'button', activeQuery: { key: 'kategori', value: 'Tilbehør' } },
          { label: 'Utstyr',   href: '/dashboard/inventory?kategori=Utstyr',   icon: 'sewingfoot', activeQuery: { key: 'kategori', value: 'Utstyr' } },
        ],
      },
      WISHLIST,
    ],
  },
  {
    mode: 'sy',
    label: 'Broderi',
    sections: [
      // Exact match, so the pages below do not light up Bibliotek too.
      { label: 'Bibliotek',          icon: 'leaf',  href: '/dashboard/embroidery', exact: true },
      {
        label: 'Broderikomposisjon', icon: 'hoop', href: '/dashboard/embroidery/arranger', exact: true, openByDefault: true,
        children: [{ label: 'Lagrede komposisjoner', href: '/dashboard/embroidery/arranger/lagrede' }],
      },
      { label: 'Bilde til broderi',  icon: 'photo', href: '/dashboard/embroidery/bilde-til-broderi' },
    ],
  },
  { mode: 'strikk', label: null, sections: [TRASH] },
  { mode: 'sy', label: null, sections: [TRASH] },
]

function isSectionActive(section: NavSection, pathname: string): boolean {
  if (!section.href) return false
  if (section.href === '/dashboard' || section.exact) return pathname === section.href
  return pathname === section.href || pathname.startsWith(section.href + '/')
}

// Leser søkestrengen for å utheve riktig undermenypunkt (Prosjekter/Lager) — egen,
// liten komponent slik at bare DENNE pakkes i Suspense (useSearchParams krever det
// ved statisk prerendering, se node_modules/next/dist/docs sin use-search-params.md).
function ActiveQuery({ render }: { render: (search: URLSearchParams) => React.ReactNode }) {
  const searchParams = useSearchParams()
  return <>{render(searchParams)}</>
}

function NavRow({ section, pathname, isActive, isOpen, onToggle, onNavigate, search }: {
  section: NavSection
  pathname: string
  isActive: boolean
  isOpen: boolean
  onToggle: () => void
  onNavigate: () => void
  search: URLSearchParams | null
}) {
  const hasChildren = !!section.children?.length
  return (
    <div>
      <div className={`flex items-center rounded-xl transition-colors ${isActive ? 'bg-[#F5EFE6] text-stone-800' : 'text-stone-600 hover:bg-stone-100'}`}>
        <Link
          href={section.href ?? '#'}
          onClick={onNavigate}
          className="flex-1 flex items-center gap-3 px-3 py-2 min-w-0"
        >
          <NavIcon name={section.icon} className="w-5 h-5 flex-shrink-0" />
          <span className="text-sm font-medium truncate">{section.label}</span>
        </Link>
        {hasChildren && (
          <button
            onClick={onToggle}
            aria-expanded={isOpen}
            aria-label={`${isOpen ? 'Skjul' : 'Vis'} undermeny for ${section.label}`}
            className="px-2.5 py-2 text-stone-400 hover:text-stone-600 flex-shrink-0"
          >
            <NavIcon name="chevronDown" className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      {hasChildren && isOpen && (
        <div className="mt-0.5 ml-4 pl-4 border-l border-stone-200 space-y-0.5">
          {section.children!.map(leaf => {
            const leafActive = isLeafActive(leaf, pathname, search)
            return (
              <Link
                key={leaf.href}
                href={leaf.href}
                onClick={onNavigate}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                  leafActive ? 'bg-[#F5EFE6] text-stone-800 font-medium' : 'text-stone-500 hover:bg-stone-100 hover:text-stone-700'
                }`}
              >
                {leaf.icon && <NavIcon name={leaf.icon} className="w-4 h-4 flex-shrink-0" />}
                <span className="truncate">{leaf.label}</span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}

// «Fest til meny»: the pinned project of the active mode, at the top of the menu. A pin of
// the other mode is hidden by CSS, and so is the heading when no pin matches.
function PinnedShortcuts({ onNavigate }: { onNavigate: () => void }) {
  const router = useRouter()
  const pathname = usePathname()
  const [pins, setPins] = useState<MenuPin[]>([])

  useEffect(() => {
    let alive = true
    // The stored pins at once, also without a network. Not in the first render: the
    // server has no localStorage, and the markup would not match when hydrating.
    queueMicrotask(() => { if (alive) setPins(p => (p.length ? p : storedPins())) })
    const read = () => { void loadPins().then(p => { if (alive) setPins(p) }) }
    read()
    window.addEventListener(PIN_EVENT, read)
    return () => { alive = false; window.removeEventListener(PIN_EVENT, read) }
  }, [])

  // The pinned knitting project's page is fetched ahead, so it opens at once.
  const strikkPin = pins.find(p => p.kind === 'strikk')?.projectId
  useEffect(() => {
    if (strikkPin) router.prefetch(`/strikk/prosjekt/${strikkPin}?view=pdf`)
  }, [strikkPin, router])

  if (!pins.length) return null

  function open(pin: MenuPin) {
    onNavigate()
    if (pin.kind === 'strikk') {
      router.push(`/strikk/prosjekt/${pin.projectId}?view=pdf`)
      return
    }
    sessionStorage.setItem('openProjectId', pin.projectId)
    if (pathname === '/dashboard/projects') window.dispatchEvent(new Event(OPEN_SY_PROJECT_EVENT))
    else router.push('/dashboard/projects')
  }

  const kinds = new Set(pins.map(p => p.kind))
  return (
    <div data-pinned-shortcuts data-mode-only={kinds.size === 1 ? pins[0].kind : undefined}
      className="pb-2 mb-2 border-b border-stone-200 space-y-1">
      <p className="px-3 pt-1 text-[11px] uppercase tracking-wide text-stone-400">Festet</p>
      {pins.map(pin => (
        <button key={pin.kind} data-mode-only={pin.kind} onClick={() => open(pin)}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left text-stone-700 hover:bg-stone-100 transition-colors">
          <NavIcon name={pin.kind === 'strikk' ? 'yarn' : 'scissors'} className="w-5 h-5 flex-shrink-0 text-[#8B6340]" />
          <span className="text-sm font-medium truncate">{pin.name}</span>
        </button>
      ))}
    </div>
  )
}

export function SidebarContent({ onNavigate, onClose }: {
  onNavigate: () => void
  onClose: () => void
}) {
  const pathname = usePathname()
  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>({})

  function isOpen(section: NavSection) {
    if (section.label in manualOpen) return manualOpen[section.label]
    return !!section.openByDefault || isSectionActive(section, pathname)
      || !!section.children?.some(c => !c.activeQuery && isLeafActive(c, pathname, null))
  }

  const row = (section: NavSection, search: URLSearchParams | null) => (
    <NavRow key={section.href ?? section.label} section={section} pathname={pathname} isActive={isSectionActive(section, pathname)}
      isOpen={isOpen(section)} onToggle={() => setManualOpen(m => ({ ...m, [section.label]: !isOpen(section) }))}
      onNavigate={onNavigate} search={search} />
  )

  function renderMenu(search: URLSearchParams | null) {
    return (
      <>
        {row(HOME, search)}
        {GROUPS.map((g, i) => (
          <div key={i} data-nav-group={g.label ?? g.mode} data-mode-only={g.mode} className="pt-2 space-y-0.5">
            {g.label && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">{g.label}</p>}
            {g.sections.map(s => row(s, search))}
          </div>
        ))}
        <div data-nav-group="strikk-verktoy" data-mode-only="strikk" className="pt-2 space-y-0.5 md:hidden">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-stone-400">Verktøy</p>
          {STRIKK_TOOL_SECTIONS.map(s => row(s, search))}
          <OverviewMenuRow />
        </div>
      </>
    )
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 h-[88px] flex-shrink-0 border-b border-stone-200">
        <button onClick={onClose} aria-label="Lukk sidemeny" className="p-2 -ml-2 text-stone-500 hover:text-stone-700">
          <NavIcon name="close" className="w-5 h-5" />
        </button>
        <span className="font-serif text-xl text-stone-800">Søm &amp; Snitt</span>
      </div>

      <div className="px-3 pt-3 flex-shrink-0">
        <ModeToggle />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        <PinnedShortcuts onNavigate={onNavigate} />
        <Suspense fallback={renderMenu(null)}>
          <ActiveQuery render={search => renderMenu(search)} />
        </Suspense>
      </nav>
    </div>
  )
}
