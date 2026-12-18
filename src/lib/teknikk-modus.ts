import { isMode, type Mode } from './mode-core'

// Teknikker hører til strikk eller sying (data.modus). Eldre teknikker har ikke feltet:
// kategorien «Strikk» gir strikk, alt annet sying.
export const SY_KATEGORIER = [
  'Søm',
  'Maskinføtter',
  'Tilpasning/passform',
  'Kanting & avslutning',
  'Pynt & detaljer',
]

export const STRIKK_KATEGORIER = [
  'Opplegg',
  'Avfelling',
  'Økninger og fellinger',
  'Mønsterteknikk',
  'Montering og kanter',
]

export const KATEGORIER_FOR: Record<Mode, string[]> = { sy: SY_KATEGORIER, strikk: STRIKK_KATEGORIER }

export interface TeknikkKategoriData {
  modus?: unknown
  kategori?: string
  kategorier?: string[]
}

// Leser kategoriene uansett gammelt (kategori) eller nytt (kategorier) format.
export function toKategorier(d: TeknikkKategoriData): string[] {
  if (d.kategorier && d.kategorier.length > 0) return d.kategorier
  if (d.kategori) return [d.kategori]
  return []
}

export function teknikkModus(d: TeknikkKategoriData): Mode {
  if (isMode(d.modus)) return d.modus
  return toKategorier(d).includes('Strikk') ? 'strikk' : 'sy'
}
