// Text blocks: the pure part shared by the text tool and the size slider on the canvas.
// A size change always means another of the font's OWN digitised sizes (tommeLabel) —
// the letters point at that size's files and are only moved, never scaled.
import type { Embroidery, FontKilde, FontMetrikk, PlassertMotiv, TekstBlokkInnstillinger, VirtuelMotiv } from './types'
import { buildFontData, layoutTekstBlokk, standardLinjeavstandMm, type BlokkLayout, type FontData } from './fontUtils'
import { lagRotasjon } from './geometri'
import { RAMME_GRENSE_MM } from './motivvalg'

export interface FontKontekst {
  vms: VirtuelMotiv[]
  biblioteket: Embroidery[]
  fontMetrikk?: FontMetrikk
}

export function fontTommer(vms: VirtuelMotiv[]): string[] {
  const set = new Set<string>()
  for (const vm of vms) for (const s of vm.sizes) if (s.tommeLabel) set.add(s.tommeLabel)
  return [...set].sort((a, b) => parseFloat(a) - parseFloat(b))
}

// The font's default letter spacing in one size: saved sporingAndel (set by eye), then the
// BX file's ltrSpace for this size, then 0. The BX value is never written to sporingAndel.
export function standardSporing(fd: FontData, fontMetrikk?: FontMetrikk): { mm: number; kilde: 'manuelt' | 'BX' | 'standard' } {
  if (fontMetrikk?.sporingAndel != null) {
    return { mm: Math.round(fontMetrikk.sporingAndel * fd.metrics.xHeight * 10) / 10, kilde: 'manuelt' }
  }
  if (fd.bx?.ltrSpaceMm != null) return { mm: Math.round(fd.bx.ltrSpaceMm * 10) / 10, kilde: 'BX' }
  return { mm: 0, kilde: 'standard' }
}

export function sporingForTomme(fd: FontData, fontMetrikk: FontMetrikk | undefined, sporingAndel: number | null): number {
  if (sporingAndel != null) return Math.round(sporingAndel * fd.metrics.xHeight * 10) / 10
  return standardSporing(fd, fontMetrikk).mm
}

export function layoutForInnstillinger(
  inn: TekstBlokkInnstillinger,
  font: FontKontekst,
): { layout: BlokkLayout; fontData: FontData; linjeavstandMm: number; sporingMm: number } {
  const fontData = buildFontData(font.vms, inn.tomme, font.biblioteket, font.fontMetrikk)
  const linjeavstandMm = standardLinjeavstandMm(fontData) * inn.linjeavstandFaktor
  const sporingMm = sporingForTomme(fontData, font.fontMetrikk, inn.sporingAndel)
  const layout = layoutTekstBlokk(inn.tekst, fontData, {
    tracking: sporingMm, mellomromFaktor: inn.mellomromFaktor, justering: inn.justering, linjeavstandMm,
  })
  return { layout, fontData, linjeavstandMm, sporingMm }
}

export interface TilpassResultat {
  tomme: string | null
  // When no size fits: which dimension is too large even in the smallest usable size.
  forStor: 'bredde' | 'hoyde' | 'begge' | null
  // Characters no size of the font has. They are left out and do not stop the fit.
  manglerOveralt: string[]
}

// Largest of the font's own sizes where the whole block — line breaks, line spacing,
// alignment and the letter spacing that size would get — stays within the limit. A size
// that lacks a character another size has is skipped: it would fit only by dropping it.
export function tilpassTilRammen(
  inn: Omit<TekstBlokkInnstillinger, 'tomme'>,
  tommer: string[],
  font: FontKontekst,
  grenseMm: number = RAMME_GRENSE_MM,
): TilpassResultat {
  const lagt = tommer.map(t => ({ t, layout: layoutForInnstillinger({ ...inn, tomme: t }, font).layout }))
  const manglerOveralt = lagt.length === 0 ? [] :
    lagt[0].layout.mangler.filter(ch => lagt.every(l => l.layout.mangler.includes(ch)))
  const brukbare = lagt
    .filter(l => l.layout.bokstaver.length > 0 && l.layout.mangler.every(ch => manglerOveralt.includes(ch)))
    .sort((a, b) => parseFloat(b.t) - parseFloat(a.t))
  for (const l of brukbare) {
    if (l.layout.breddeMm <= grenseMm && l.layout.hoydeMm <= grenseMm) {
      return { tomme: l.t, forStor: null, manglerOveralt }
    }
  }
  const minste = brukbare[brukbare.length - 1]
  let forStor: TilpassResultat['forStor'] = null
  if (minste) {
    const b = minste.layout.breddeMm > grenseMm
    const h = minste.layout.hoydeMm > grenseMm
    forStor = b && h ? 'begge' : b ? 'bredde' : 'hoyde'
  }
  return { tomme: null, forStor, manglerOveralt }
}

// Layout coordinates are relative to the block's midpoint; this rotates them by the
// block's rotation (the same rigid rotation as the canvas group rotation) and moves them
// to the midpoint on the canvas.
export function plasserBlokk(
  layout: BlokkLayout,
  senterX: number,
  senterY: number,
  rotasjonGrader: number,
): Array<{ x: number; y: number }> {
  const roter = lagRotasjon(rotasjonGrader)
  return layout.bokstaver.map(b => {
    const [rx, ry] = roter(b.posXTiendedelMm, b.posYTiendedelMm)
    return { x: Math.round(senterX + rx), y: Math.round(senterY + ry) }
  })
}

// Letters of one block in reading order (by indeks).
export function blokkBokstaver(motiver: PlassertMotiv[], tekstId: string): PlassertMotiv[] {
  return motiver
    .filter(pm => pm.fontKilde?.tekstId === tekstId && pm.fontKilde.blokk)
    .sort((a, b) => (a.fontKilde!.indeks ?? 0) - (b.fontKilde!.indeks ?? 0))
}

// Where the block is on the canvas now: its rotation (the letters' most common one) and
// its midpoint, recovered from the letters against the layout they were placed from.
// Averaged over all letters, so a single letter nudged by hand moves it only slightly.
export function finnBlokkPlassering(
  bokstaver: PlassertMotiv[],
  gammelLayout: BlokkLayout | null,
): { senterX: number; senterY: number; rotasjonGrader: number } {
  const telling = new Map<number, number>()
  for (const pm of bokstaver) telling.set(pm.rotasjonGrader, (telling.get(pm.rotasjonGrader) ?? 0) + 1)
  const rotasjonGrader = [...telling.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  const roter = lagRotasjon(rotasjonGrader)
  const perIndeks = new Map(gammelLayout?.bokstaver.map(b => [b.indeksITekst, b]) ?? [])
  let sx = 0, sy = 0, n = 0
  for (const pm of bokstaver) {
    const b = perIndeks.get(pm.fontKilde?.indeks ?? -1)
    if (!b || b.tegn !== pm.fontKilde?.tegn) continue
    const [rx, ry] = roter(b.posXTiendedelMm, b.posYTiendedelMm)
    sx += pm.posisjonXTiendedelMm - rx
    sy += pm.posisjonYTiendedelMm - ry
    n++
  }
  if (n > 0) return { senterX: Math.round(sx / n), senterY: Math.round(sy / n), rotasjonGrader }
  // No layout to compare with (font not loaded): midpoint of the letter centres.
  const xs = bokstaver.map(pm => pm.posisjonXTiendedelMm)
  const ys = bokstaver.map(pm => pm.posisjonYTiendedelMm)
  return {
    senterX: Math.round((Math.min(...xs) + Math.max(...xs)) / 2),
    senterY: Math.round((Math.min(...ys) + Math.max(...ys)) / 2),
    rotasjonGrader,
  }
}

export function gruppeNavnForTekst(tekst: string): string {
  const forste = tekst.split('\n').map(l => l.trim()).find(l => l.length > 0) ?? 'Tekst'
  return forste.length > 24 ? `${forste.slice(0, 24)}…` : forste
}

// The block's letters as placed motifs. Letter number i keeps the id of the old block's
// letter number i when it is the same character: the sewing sequence (order and colour
// overrides) refers to that id, so a size change keeps the block where it was in the
// sequence. synkroniserSekvens adjusts the colour runs once the new files are read.
export function byggBlokkMotiver(args: {
  layout: BlokkLayout
  inn: TekstBlokkInnstillinger
  bundleId: string
  bundleNavn: string
  tekstId: string
  senterX: number
  senterY: number
  rotasjonGrader: number
  gamle: PlassertMotiv[]
  nyId: () => string
}): PlassertMotiv[] {
  const { layout, inn, bundleId, bundleNavn, tekstId, gamle } = args
  const pos = plasserBlokk(layout, args.senterX, args.senterY, args.rotasjonGrader)
  // A new block is grouped so it moves as one; an existing block keeps whatever group it is
  // in now (also none, if the group was dissolved, or a group shared with other motifs).
  const gruppe = gamle.find(pm => pm.gruppeId)
  const gruppeId = gamle.length === 0 ? tekstId : gruppe?.gruppeId
  const gruppeNavn = gamle.length === 0 ? gruppeNavnForTekst(inn.tekst) : gruppe?.gruppeNavn
  const brukt = new Set<string>()
  return layout.bokstaver.map((b, i) => {
    const gammel = gamle[i]
    const id = gammel && gammel.fontKilde?.tegn === b.tegn && !brukt.has(gammel.id) ? gammel.id : args.nyId()
    brukt.add(id)
    const fontKilde: FontKilde = {
      bundleId, bundleNavn, tegn: b.tegn, tekstId, indeks: b.indeksITekst, blokk: inn, linje: b.linje,
    }
    const pm: PlassertMotiv = {
      id,
      embroideryId: b.info.embroideryId,
      sizeId: b.info.sizeId,
      navn: `${b.tegn} – ${inn.tomme}" (${bundleNavn})`,
      posisjonXTiendedelMm: pos[i].x,
      posisjonYTiendedelMm: pos[i].y,
      rotasjonGrader: args.rotasjonGrader,
      fontKilde,
    }
    if (gruppeId) pm.gruppeId = gruppeId
    if (gruppeId && gruppeNavn) pm.gruppeNavn = gruppeNavn
    return pm
  })
}

// Replaces the old letters of a block in the motif list, at the place of the first one.
export function erstattBlokkIMotiver(motiver: PlassertMotiv[], tekstId: string, nye: PlassertMotiv[]): PlassertMotiv[] {
  const erGammel = (pm: PlassertMotiv) => pm.fontKilde?.tekstId === tekstId
  const forste = motiver.findIndex(erGammel)
  const uten = motiver.filter(pm => !erGammel(pm))
  if (forste < 0) return [...uten, ...nye]
  const foran = motiver.slice(0, forste).filter(pm => !erGammel(pm)).length
  return [...uten.slice(0, foran), ...nye, ...uten.slice(foran)]
}
