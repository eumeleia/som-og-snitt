// The views inside Strikk. STRIKK_NAV are the places (tabs, side menu, bottom bar);
// STRIKK_TOOLS are the calculators gathered behind «Verktøy» in the tab row.
export const STRIKK_NAV: { label: string; href: string }[] = [
  { label: 'Oppskrifter', href: '/strikk/oppskrifter' },
  { label: 'Prosjekter', href: '/strikk/prosjekter' },
  { label: 'Garnlager', href: '/strikk/garnlager' },
  { label: 'Teknikker', href: '/strikk/teknikker' },
]

export const STRIKK_TOOLS: { label: string; href: string }[] = [
  { label: 'Gjennomgang', href: '/strikk/gjennomgang' },
  { label: 'Øke/felle', href: '/strikk/okefelle' },
]
