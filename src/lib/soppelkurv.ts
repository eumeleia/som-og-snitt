// Søppelkurven (migrasjon 037): hva som kan slettes, og regler som klient og server deler.
// Strikk kopieres til tabellen soppelkurv og slettes; sying, teknikker og broderi får
// slettet_tid og blir liggende. Se migrasjonen for hvorfor det er to måter.
import { DAGER_I_KURVEN, beregnGrense, erUtlopt } from '@/app/dashboard/embroidery/arranger/soppelkurv'

export { DAGER_I_KURVEN, beregnGrense, erUtlopt }

export const STRIKK_KINDS = ['strikk_oppskrift', 'strikk_project', 'strikk_yarn_stash'] as const
export const MARKED_KINDS = ['recipes', 'projects', 'inventory', 'techniques', 'embroidery', 'embroidery_bundles'] as const
export type StrikkKind = typeof STRIKK_KINDS[number]
export type MarkedKind = typeof MARKED_KINDS[number]
export type TrashKind = StrikkKind | MarkedKind

export const isTrashKind = (k: unknown): k is TrashKind =>
  (STRIKK_KINDS as readonly unknown[]).includes(k) || (MARKED_KINDS as readonly unknown[]).includes(k)
export const isStrikkKind = (k: TrashKind): k is StrikkKind => (STRIKK_KINDS as readonly string[]).includes(k)

export const KIND_LABEL: Record<TrashKind, string> = {
  strikk_oppskrift: 'Strikkeoppskrift', strikk_project: 'Strikkeprosjekt', strikk_yarn_stash: 'Garn i lageret',
  recipes: 'Syoppskrift', projects: 'Syprosjekt', inventory: 'Sylager', techniques: 'Teknikk',
  embroidery: 'Broderimotiv', embroidery_bundles: 'Broderisett',
}
export const KIND_AREA: Record<TrashKind, 'strikk' | 'sy' | 'felles'> = {
  strikk_oppskrift: 'strikk', strikk_project: 'strikk', strikk_yarn_stash: 'strikk',
  recipes: 'sy', projects: 'sy', inventory: 'sy', techniques: 'felles', embroidery: 'sy', embroidery_bundles: 'sy',
}

// The name shown in the trash for a row with a data column.
export function markedTitle(kind: MarkedKind, data: Record<string, unknown> | null): string {
  const d = data ?? {}
  const name = kind === 'recipes' || kind === 'projects' ? d.name : d.navn
  return typeof name === 'string' && name.trim() ? name.trim() : '(uten navn)'
}

// How many whole days are left before an entry is emptied out of the trash.
export function daysLeft(slettetTid: string, now: Date): number {
  const ms = Date.parse(slettetTid) + DAGER_I_KURVEN * 24 * 60 * 60 * 1000 - now.getTime()
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)))
}

// The automatic emptying stops once a run has removed this many files (always at least one
// group); the rest waits for the next time the trash is opened. Only files listed by what is
// in the trash are ever removed.
export const MAX_FILES_PER_RUN = 200

export interface TrashEntry {
  gruppe: string
  kind: TrashKind
  title: string
  // Other rows deleted with it (the motifs of an embroidery set).
  extra: number
  slettet_tid: string
}
