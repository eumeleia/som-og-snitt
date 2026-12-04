// Sperre mot feil modus ved opplasting: med «Løse» valgt blir hver batch ETT motiv med alle
// filene som størrelser. En fontpakke lastet opp slik ga over tusen motiver med samme bilde
// (4. desember 2026). Denne sjekken ser på batchene før noe lastes opp.
import { parsePesPath } from './pesPath'

// Flere PES-filer enn dette i én batch er ikke ett motiv i mange størrelser.
export const MAKS_PES_FILER_LOSE = 12
// Så mange ulike motivnavn fra parsePesPath tyder på en samling, ikke ett motiv.
export const MIN_MOTIVNAVN_BUNDLE = 5
// Hvor mange motivnavn som vises som eksempler i varselet.
export const ANTALL_EKSEMPLER = 5

// Mappenavn i alfabetpakker: bokstavtype og «SIZES 2.5» / «Size 1.5 and 2».
const ALFABETMAPPE = /^(capitals?|small|numbers?|uppercase|lowercase|tall)$/i
const STORRELSESMAPPE = /^sizes?\s+(\d+(?:\.\d+)?)(?:\s+and\s+(\d+(?:\.\d+)?))?$/i

export type BundleTegn =
  | { type: 'bx'; antall: number }
  | { type: 'mapper'; mapper: string[] }
  | { type: 'mange-filer'; antall: number }
  | { type: 'mange-motiver'; antall: number }

export interface BatchSjekk {
  erBundle: boolean
  tegn: BundleTegn[]
  filer: number
  motivnavn: string[]
}

export function sjekkBatch(batch: { pesStier: string[]; bxAntall: number }): BatchSjekk {
  const tegn: BundleTegn[] = []
  if (batch.bxAntall > 0) tegn.push({ type: 'bx', antall: batch.bxAntall })

  const mapper = new Set<string>()
  for (const sti of batch.pesStier) {
    const deler = sti.replace(/\\/g, '/').split('/').slice(0, -1)
    for (const d of deler) if (ALFABETMAPPE.test(d) || STORRELSESMAPPE.test(d)) mapper.add(d)
  }
  if (mapper.size > 0) tegn.push({ type: 'mapper', mapper: [...mapper] })

  if (batch.pesStier.length > MAKS_PES_FILER_LOSE) tegn.push({ type: 'mange-filer', antall: batch.pesStier.length })

  const motivnavn = [...new Set(batch.pesStier.map(s => parsePesPath(s).motifName))]
  if (motivnavn.length >= MIN_MOTIVNAVN_BUNDLE) tegn.push({ type: 'mange-motiver', antall: motivnavn.length })

  return { erBundle: tegn.length > 0, tegn, filer: batch.pesStier.length, motivnavn }
}

export interface OpplastingSjekk {
  erBundle: boolean
  filer: number
  motiver: number
  eksempler: string[]
  tegn: BundleTegn[]
}

// Hele opplastingen samlet: valget i varselet gjelder alle batchene.
export function sjekkOpplasting(batcher: { pesStier: string[]; bxAntall: number }[]): OpplastingSjekk {
  const sjekker = batcher.map(sjekkBatch)
  const tegn: BundleTegn[] = []
  const alle = sjekker.flatMap(b => b.tegn)
  const bx = alle.reduce((s, t) => s + (t.type === 'bx' ? t.antall : 0), 0)
  if (bx > 0) tegn.push({ type: 'bx', antall: bx })
  const mapper = [...new Set(alle.flatMap(t => (t.type === 'mapper' ? t.mapper : [])))]
  if (mapper.length > 0) tegn.push({ type: 'mapper', mapper })
  // The largest batch that tripped each threshold.
  const filer = alle.flatMap(t => (t.type === 'mange-filer' ? [t.antall] : []))
  if (filer.length > 0) tegn.push({ type: 'mange-filer', antall: Math.max(...filer) })
  const motiver = alle.flatMap(t => (t.type === 'mange-motiver' ? [t.antall] : []))
  if (motiver.length > 0) tegn.push({ type: 'mange-motiver', antall: Math.max(...motiver) })
  const alleNavn = sjekker.flatMap(b => b.motivnavn)
  return {
    erBundle: sjekker.some(b => b.erBundle),
    filer: sjekker.reduce((s, b) => s + b.filer, 0),
    motiver: alleNavn.length,
    eksempler: alleNavn.slice(0, ANTALL_EKSEMPLER),
    tegn,
  }
}

export function beskrivTegn(t: BundleTegn): string {
  switch (t.type) {
    case 'bx': return `${t.antall} BX-fil${t.antall === 1 ? '' : 'er'} (fontmetrikk)`
    case 'mapper': return `alfabetmapper: ${t.mapper.join(', ')}`
    case 'mange-filer': return `${t.antall} PES-filer i én batch (mer enn ${MAKS_PES_FILER_LOSE})`
    case 'mange-motiver': return `filene har ${t.antall} ulike motivnavn (${MIN_MOTIVNAVN_BUNDLE} eller flere)`
  }
}
