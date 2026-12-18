import type { BxGlyf, Embroidery, FontMetrikk, VirtuelMotiv } from './types'
import { gyldigBxMetrikk } from './bxMetrikk'

// Bokstavklassifisering for grunnlinjeplassering — IKKE det samme som Karakter.type i
// tomme.ts (stor/liten/tall/symbol, brukt til fontrad-gjenkjenning). Denne styrer hvor
// grunnlinjen ligger i tegnets EGEN bbox, se buildFontData under.
//
// x-høyde: tegn uten over- eller underlengde — grunnlinjen er tegnets egen bunn (offset 0),
// OG disse er referansen buildFormData måler xHeight fra (se lenger ned). Rettet mot
// docs/fontmaling-2026-08-13.md: «z» har INGEN underlengde (fjernet fra underlengder,
// lagt i x-høyde), og r/u/v/w/x manglet i den gamle lista.
const X_HEIGHT_REF = new Set(['a', 'c', 'e', 'm', 'n', 'o', 'r', 's', 'u', 'v', 'w', 'x', 'z'])

// Overlengde: stikker OVER x-høyden, ingen underlengde — grunnlinjen er tegnets egen bunn
// (offset 0), akkurat som x-høyde-bokstaver.
const OVERLENGDE_REF = new Set(['b', 'd', 'h', 'k', 'l', 't'])

// Underlengde: stikker UNDER grunnlinjen — grunnlinjen er MÅLT xHeight fra toppen (når
// xHeight faktisk er målt, se xHeightMalt), ikke tegnets egen bunn.
// «f» og «j» kan ha BÅDE over- og underlengde i skriveskrift (f: løkke over x-høyden OG en
// hale under i enkelte fonter; j: prikk over x-høyden OG en hale under). Behandlet som
// underlengde her per instruks — USIKKERT til de er sett visuelt i en ekte, digitalisert
// font. Stemmer det ikke for en gitt font, hører de heller til overlengde eller x-høyde der.
const UNDERLENGDE_REF = new Set(['g', 'j', 'p', 'q', 'y', 'f'])

export type Bokstavtype = 'versal' | 'tall' | 'x-hoyde' | 'overlengde' | 'underlengde' | 'symbol'

// Klassifiserer ETT tegn for grunnlinjeplassering. Rekkefølgen er bevisst: stor bokstav og
// siffer sjekkes FØR bokstavlistene, siden lister som X_HEIGHT_REF kun inneholder små
// bokstaver — en stor «O» skal aldri kunne treffe dem ved en feil.
export function klassifiser(tegn: string): Bokstavtype {
  if (/[A-ZÆØÅ]/.test(tegn)) return 'versal'
  if (/\d/.test(tegn)) return 'tall'
  if (UNDERLENGDE_REF.has(tegn)) return 'underlengde'
  if (OVERLENGDE_REF.has(tegn)) return 'overlengde'
  if (X_HEIGHT_REF.has(tegn)) return 'x-hoyde'
  return 'symbol'
}

// Reserveverdi BARE for mellomrom-bredde når ingen x-høyde-bokstav finnes å måle — den skal
// ALDRI brukes til å plassere en underlengde (se xHeightMalt), siden den ikke er målt mot
// den aktuelle fonten/størrelsen i det hele tatt.
const XHEIGHT_RESERVE_MM = 1.6

export interface FontTegn {
  embroideryId: string
  sizeId: string
  widthMm: number
  heightMm: number
  // Distanse fra toppen av fila til grunnlinjen, i mm. Standard er heightMm (tegnets egen
  // bunn — riktig per definisjon for tegn uten underlengde, se "Beslutning etter steg A" i
  // docs/plan-og-prompter-2026-08-13.md). For et underlengde-klassifisert tegn, når xHeight
  // faktisk er MÅLT (xHeightMalt), er bifMm i stedet den målte xHeight-en — grunnlinjen
  // ligger da der x-høyde-bokstavene faktisk står, ikke ved bunnen av tegnets egen hale.
  // En manuell fontMetrikk.tegn[tegn].underlengdeAndel (kalibrert med øyet) overstyrer alltid
  // begge deler, uansett klassifisering. Finnes BX-metrikk for tegnet i denne tommen, og
  // målene stemmer med PES-fila, brukes digitaliserens egen grunnlinje før heuristikken.
  bifMm: number
  grunnlinjeKilde: 'manuell' | 'bx' | 'utledet'
}

// Tegn der BX-glyfen og PES-fila ikke har samme mål — koblingen på tegn kan da ikke
// bekreftes, og tegnet får ingen BX-metrikk (heuristikken tar over).
export interface BxAvvik {
  tegn: string
  bxMal: { bredde: number; hoyde: number }   // tiendedels mm
  pesMal: { bredde: number; hoyde: number }  // tiendedels mm
}

export interface BxStatus {
  filnavn: string
  ltrSpaceMm: number | null
  avvik: BxAvvik[]
  // Tegn BX-en har glyf for, men som mangler PES-fil i denne tommen.
  manglerFil: string[]
}

// Toleranse for at BX-glyf og PES-fil er samme tegn: kryssjekken mot pyembroidery ga én
// enhets avvik (avrunding) på a, A og p.
const BX_MAALTOLERANSE_TIENDEDEL = 2

export interface FontMetrics {
  xHeight: number       // mm — MÅLT median av x-høyde-bokstavene som finnes i denne
                        // (bundle, tomme), eller XHEIGHT_RESERVE_MM hvis ingen finnes.
                        // Brukes til mellomrom-bredde uansett — se xHeightMalt for om den
                        // er til å stole på for GRUNNLINJEPLASSERING.
  xHeightMalt: boolean  // true når xHeight er målt fra ekte x-høyde-bokstaver i denne
                        // (bundle, tomme) — false betyr xHeight er reserveverdien over, og
                        // underlengder (g j p q y f) faller tilbake til tegnets egen bunn
                        // (som alt annet) i stedet for en beregnet forskyvning. Kalleren
                        // (TextVerktoy) skal si fra om dette i UI-et, aldri gjette stille.
}

export interface FontData {
  metrics: FontMetrics
  tegn: Record<string, FontTegn>  // actual character → file info
  bx: BxStatus | null             // null: ingen (gyldig) BX-metrikk for denne tommen
}

// Build font data for a specific inch size from virtual motifs and the embroidery library.
// Bygger ALLTID et resultat (aldri null) — tegn uten målte data er bare fraværende fra
// tegn-oppslaget, se fontData.tegn[ch] og TextLayout.mangler i layoutTekst.
//
// xHeight måles FERSK her, per kall — ett kall dekker allerede nøyaktig én (bundle, tomme)
// (vms er filtrert til én bundle av kalleren, tomme er en parameter), så det finnes ingen
// fare for å gjenbruke en offset målt ved 2" på en 3"-fil: hvert kall til buildFontData
// starter helt på nytt. KomposisjonEditor sin useMemo (nøklet på [vms, tomme, biblioteket,
// fontMetrikk]) er cachen på tvers av rendringer — denne funksjonen trenger ingen egen.
export function buildFontData(
  vms: VirtuelMotiv[],
  tomme: string,
  biblioteket: Embroidery[],
  fontMetrikk?: FontMetrikk,
): FontData {
  const embMap = new Map(biblioteket.map(m => [m.id, m]))

  // Første passering: mål xHeight fra x-høyde-bokstavene som FAKTISK finnes i dette
  // alfabetet ved denne tommestørrelsen — aldri en antatt konstant.
  const xRefHeights: number[] = []
  for (const vm of vms) {
    if (!vm.karakter || klassifiser(vm.karakter.tegn) !== 'x-hoyde') continue
    const sz = vm.sizes.find(s => s.tommeLabel === tomme)
    if (!sz) continue
    const eSize = embMap.get(sz.embroideryId)?.data.sizes.find(s => s.id === sz.sizeId)
    if (eSize?.heightMm) xRefHeights.push(eSize.heightMm)
  }
  xRefHeights.sort((a, b) => a - b)
  const xHeightMalt = xRefHeights.length > 0
  const xHeight = xHeightMalt ? xRefHeights[Math.floor(xRefHeights.length / 2)] : XHEIGHT_RESERVE_MM

  // BX-glyfene for denne tommen, slått opp på TEGN — aldri på pesname, som er fontens
  // gamle navn og ikke matcher PES-filene i pakken.
  const bxRaa = fontMetrikk?.bx?.[tomme]
  const bxMetrikk = gyldigBxMetrikk(bxRaa) ? bxRaa : null
  const bxGlyfer = new Map<string, BxGlyf>()
  for (const g of bxMetrikk?.glyphs ?? []) {
    if (g.tegn && !bxGlyfer.has(g.tegn)) bxGlyfer.set(g.tegn, g)
  }
  const bxAvvik: BxAvvik[] = []

  // Andre passering: bygg tegn-oppslaget, med grunnlinjen for underlengder utledet fra den
  // MÅLTE xHeight-en over (aldri fra reserveverdien — se xHeightMalt-sjekken).
  const tegn: Record<string, FontTegn> = {}
  for (const vm of vms) {
    if (!vm.karakter) continue
    const sz = vm.sizes.find(s => s.tommeLabel === tomme)
    if (!sz) continue
    const emb = embMap.get(sz.embroideryId)
    const eSize = emb?.data.sizes.find(s => s.id === sz.sizeId)
    if (!eSize?.widthMm || !eSize?.heightMm) continue

    const manuellAndel = fontMetrikk?.tegn[vm.karakter.tegn]?.underlengdeAndel
    const glyf = bxGlyfer.get(vm.karakter.tegn)
    const glyfStemmer = glyf != null
      && Math.abs(glyf.bredde - eSize.widthMm * 10) <= BX_MAALTOLERANSE_TIENDEDEL
      && Math.abs(glyf.hoyde - eSize.heightMm * 10) <= BX_MAALTOLERANSE_TIENDEDEL
    if (glyf && !glyfStemmer && !bxAvvik.some(a => a.tegn === vm.karakter!.tegn)) {
      bxAvvik.push({
        tegn: vm.karakter.tegn,
        bxMal: { bredde: glyf.bredde, hoyde: glyf.hoyde },
        pesMal: { bredde: Math.round(eSize.widthMm * 10), hoyde: Math.round(eSize.heightMm * 10) },
      })
    }
    let bifMm: number
    let grunnlinjeKilde: FontTegn['grunnlinjeKilde'] = 'utledet'
    if (manuellAndel != null) {
      bifMm = eSize.heightMm * (1 - manuellAndel) // kalibrert med øyet — vinner alltid
      grunnlinjeKilde = 'manuell'
    } else if (glyf && glyfStemmer) {
      bifMm = eSize.heightMm * (1 - glyf.underlengdeAndel) // digitaliserens egen grunnlinje
      grunnlinjeKilde = 'bx'
    } else if (xHeightMalt && klassifiser(vm.karakter.tegn) === 'underlengde') {
      bifMm = xHeight // grunnlinjen er den målte x-høyden — resten av tegnet er halen
    } else {
      bifMm = eSize.heightMm // tegnets egen bunn — standard for alt annet, og reserve
                             // for underlengder når xHeight ikke er målt
    }

    tegn[vm.karakter.tegn] = {
      embroideryId: sz.embroideryId,
      sizeId: sz.sizeId,
      widthMm: eSize.widthMm,
      heightMm: eSize.heightMm,
      bifMm,
      grunnlinjeKilde,
    }
  }

  const bx: BxStatus | null = bxMetrikk && {
    filnavn: typeof bxMetrikk.filnavn === 'string' ? bxMetrikk.filnavn : '',
    ltrSpaceMm: typeof bxMetrikk.ltrSpace === 'number' && Number.isFinite(bxMetrikk.ltrSpace)
      ? bxMetrikk.ltrSpace / 10 : null,
    avvik: bxAvvik,
    manglerFil: [...bxGlyfer.keys()].filter(t => !tegn[t]),
  }

  return { metrics: { xHeight, xHeightMalt }, tegn, bx }
}

export interface LayoutBokstav {
  tegn: string
  info: FontTegn
  // Posisjonen i den ORIGINALE tekst-strengen (mellomrom talt med i tellingen, men får
  // ingen egen bokstav) — se PlassertMotiv.fontKilde.indeks i types.ts for hvorfor: et
  // hopp større enn 1 mellom to plasserte bokstaver avslører et ordmellomrom uten noe
  // eget flagg.
  indeksITekst: number
  posXTiendedelMm: number  // center of bbox, in 1/10mm from canvas origin
  posYTiendedelMm: number  // center of bbox, in 1/10mm from canvas origin (baseline at y=0)
}

export interface TextLayout {
  bokstaver: LayoutBokstav[]
  mangler: string[]         // characters in tekst with no PES file
  totalBreddeMm: number     // total width including tracking but not trailing tracking
  totalHøydeMm: number      // actual vertical extent of the characters used
}

// Lay out tekst centered on canvas origin (0,0) with baseline at y=0.
// tracking: extra mm between character bboxes (0 = touching).
// mellomromFaktor: space width as a multiple of xHeight (0.6 ≈ narrow, 1.0 ≈ wide).
export function layoutTekst(
  tekst: string,
  fontData: FontData,
  opts: { tracking: number; mellomromFaktor: number },
): TextLayout {
  const { tegn, metrics } = fontData
  const mellomromMm = opts.mellomromFaktor * metrics.xHeight
  const mangler: string[] = []

  // Pass 1: total width (without leading/trailing tracking, with space widths)
  let totalWidth = 0
  let prevWasChar = false
  for (const ch of tekst) {
    if (ch === ' ') { totalWidth += mellomromMm; prevWasChar = false; continue }
    const info = tegn[ch]
    if (!info) { if (!mangler.includes(ch)) mangler.push(ch); continue }
    if (prevWasChar) totalWidth += opts.tracking
    totalWidth += info.widthMm
    prevWasChar = true
  }

  // Pass 2: place characters centered on x=0
  let cursor = -totalWidth / 2
  const bokstaver: LayoutBokstav[] = []
  prevWasChar = false
  let indeksITekst = 0

  for (const ch of tekst) {
    if (ch === ' ') { cursor += mellomromMm; prevWasChar = false; indeksITekst++; continue }
    const info = tegn[ch]
    if (!info) { indeksITekst++; continue }
    if (prevWasChar) cursor += opts.tracking

    // Top of file is at (baseline_y - bifMm) = (0 - bifMm) = -bifMm in canvas coords.
    // Center of file is at -bifMm + heightMm/2 in canvas coords.
    bokstaver.push({
      tegn: ch,
      info,
      indeksITekst,
      posXTiendedelMm: Math.round((cursor + info.widthMm / 2) * 10),
      posYTiendedelMm: Math.round((info.heightMm / 2 - info.bifMm) * 10),
    })
    cursor += info.widthMm
    prevWasChar = true
    indeksITekst++
  }

  // Vertical extent based on actual characters used, not theoretical maximum
  let topExtentMm = 0
  let bottomExtentMm = 0
  for (const b of bokstaver) {
    topExtentMm = Math.max(topExtentMm, b.info.bifMm)
    bottomExtentMm = Math.max(bottomExtentMm, b.info.heightMm - b.info.bifMm)
  }

  return {
    bokstaver,
    mangler,
    totalBreddeMm: totalWidth,
    totalHøydeMm: topExtentMm + bottomExtentMm,
  }
}

// ── Tekstblokk: several lines, one alignment for the whole block ────────────────────────

export interface BlokkBokstav extends LayoutBokstav {
  linje: number
}

export interface BlokkLayout {
  bokstaver: BlokkBokstav[]
  mangler: string[]
  // Actual extent of the placed letter files, in mm. The block is centred on (0,0) by
  // this extent, so (0,0) is the block's midpoint on the canvas.
  breddeMm: number
  hoydeMm: number
  antallLinjer: number
}

// Baseline-to-baseline distance where no two lines can touch: the tallest part above the
// baseline plus the deepest part below it, over every character the font has in this size.
export function standardLinjeavstandMm(fontData: FontData): number {
  let over = 0
  let under = 0
  for (const t of Object.values(fontData.tegn)) {
    over = Math.max(over, t.bifMm)
    under = Math.max(under, t.heightMm - t.bifMm)
  }
  return over + under
}

// Each line goes through layoutTekst unchanged (spaces count in the width), so one line
// gives the same x positions as before. The block width is the widest line; justering moves
// the narrower lines inside it.
export function layoutTekstBlokk(
  tekst: string,
  fontData: FontData,
  opts: { tracking: number; mellomromFaktor: number; justering: 'venstre' | 'midt' | 'hoyre'; linjeavstandMm: number },
): BlokkLayout {
  const linjer = tekst.split('\n')
  const lagt = linjer.map(l => layoutTekst(l, fontData, opts))
  const blokkBredde = Math.max(0, ...lagt.map(l => l.totalBreddeMm))
  const mangler: string[] = []
  const bokstaver: BlokkBokstav[] = []
  let indeksStart = 0
  lagt.forEach((lay, i) => {
    for (const ch of lay.mangler) if (!mangler.includes(ch)) mangler.push(ch)
    const dxMm = opts.justering === 'venstre' ? (lay.totalBreddeMm - blokkBredde) / 2
      : opts.justering === 'hoyre' ? (blokkBredde - lay.totalBreddeMm) / 2 : 0
    const dyTiendedel = Math.round(i * opts.linjeavstandMm * 10)
    for (const b of lay.bokstaver) {
      bokstaver.push({
        ...b,
        linje: i,
        indeksITekst: b.indeksITekst + indeksStart,
        posXTiendedelMm: b.posXTiendedelMm + Math.round(dxMm * 10),
        posYTiendedelMm: b.posYTiendedelMm + dyTiendedel,
      })
    }
    indeksStart += Array.from(linjer[i]).length + 1 // +1 for the line break
  })

  if (bokstaver.length === 0) {
    return { bokstaver, mangler, breddeMm: 0, hoydeMm: 0, antallLinjer: linjer.length }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const b of bokstaver) {
    minX = Math.min(minX, b.posXTiendedelMm - b.info.widthMm * 5)
    maxX = Math.max(maxX, b.posXTiendedelMm + b.info.widthMm * 5)
    minY = Math.min(minY, b.posYTiendedelMm - b.info.heightMm * 5)
    maxY = Math.max(maxY, b.posYTiendedelMm + b.info.heightMm * 5)
  }
  const cx = Math.round((minX + maxX) / 2)
  const cy = Math.round((minY + maxY) / 2)
  for (const b of bokstaver) {
    b.posXTiendedelMm -= cx
    b.posYTiendedelMm -= cy
  }
  return {
    bokstaver, mangler,
    breddeMm: (maxX - minX) / 10,
    hoydeMm: (maxY - minY) / 10,
    antallLinjer: linjer.length,
  }
}

// ── Mellomrom-glideren PÅ LERRETET (punkt E, docs/onsker-2026-09-08.md) ────────────────
// To rene funksjoner: den ene måler HVA som allerede står der (til å sette gliderens
// startverdi uten å gjette), den andre regner NYE X-posisjoner fra en valgt verdi. Ingen
// av dem rører Y — grunnlinjejustering skal overleve en mellomrom-endring.

export interface TekstleddInput {
  id: string
  widthMm: number
  // Posisjon i den originale teksten (fontKilde.indeks) — null for eldre komposisjoner
  // uten feltet, der ordgrenser ikke kan skilles fra bokstavgrenser (se malSporingFraPosisjoner
  // og omplasserTekstgruppe: et par der EN av dem er null blir alltid behandlet som
  // "samme ord", aldri som en gjettet ordgrense).
  indeks: number | null
}

function erOrdgrense(forrige: number | null, denne: number | null): boolean {
  return forrige != null && denne != null && denne - forrige > 1
}

function median(tall: number[]): number | null {
  if (tall.length === 0) return null
  const sortert = [...tall].sort((a, b) => a - b)
  return sortert[Math.floor(sortert.length / 2)]
}

// Måler bokstav- og ordmellomrommet SLIK DET FAKTISK STÅR på lerretet nå — medianen av
// gapene mellom nabobokstaver, delt i to grupper etter erOrdgrense. Brukes til å sette
// mellomrom-glideren sin startverdi UTEN å gjette: reproduserer man akkurat denne verdien
// tilbake gjennom omplasserTekstgruppe, får bokstavene nøyaktig den x-posisjonen de har
// nå (opp til avrunding). null for en gruppe betyr «ingen slike gap å måle» (for eksempel
// bare ett tegn, eller ingen ordgrenser i teksten).
export function malSporingFraPosisjoner(
  ledd: Array<{ posisjonXTiendedelMm: number; widthMm: number; indeks: number | null }>,
): { sporingMm: number | null; mellomromMm: number | null } {
  const bokstavGap: number[] = []
  const ordGap: number[] = []
  for (let i = 1; i < ledd.length; i++) {
    const venstreKant = ledd[i - 1].posisjonXTiendedelMm + (ledd[i - 1].widthMm * 10) / 2
    const høyreKant = ledd[i].posisjonXTiendedelMm - (ledd[i].widthMm * 10) / 2
    const gapMm = (høyreKant - venstreKant) / 10
    const liste = erOrdgrense(ledd[i - 1].indeks, ledd[i].indeks) ? ordGap : bokstavGap
    liste.push(gapMm)
  }
  return { sporingMm: median(bokstavGap), mellomromMm: median(ordGap) }
}

// Regner NYE X-posisjoner for en gruppe bokstaver fra samme tekst — ekte re-plassering,
// ikke bare et forhåndsvisningstall. `ledd` må allerede stå i lesereferanse. Senteret
// (sentrumTiendedelMm, målt FØR denne omplasseringen) holdes fast: gruppens egen bredde
// endres fritt, men midtpunktet flytter seg ikke, så ordet ikke vandrer ut av rammen mens
// glideren dras. Returnerer BARE X — Y er kallerens ansvar (røres aldri her).
export function omplasserTekstgruppe(
  ledd: TekstleddInput[],
  sporingMm: number,
  mellomromMm: number,
  sentrumTiendedelMm: number,
): Array<{ id: string; posisjonXTiendedelMm: number }> {
  if (ledd.length === 0) return []
  let cursorMm = 0
  const senterMm: number[] = []
  for (let i = 0; i < ledd.length; i++) {
    if (i > 0) cursorMm += erOrdgrense(ledd[i - 1].indeks, ledd[i].indeks) ? mellomromMm : sporingMm
    senterMm.push(cursorMm + ledd[i].widthMm / 2)
    cursorMm += ledd[i].widthMm
  }
  const offsetTiendedelMm = sentrumTiendedelMm - Math.round((cursorMm / 2) * 10)
  return ledd.map((l, i) => ({
    id: l.id,
    posisjonXTiendedelMm: Math.round(senterMm[i] * 10) + offsetTiendedelMm,
  }))
}

// ── Grunnlinje-kalibrering: felles forskyvning (punkt A, docs/onsker-2026-09-08.md) ────
// Bugen: draggedDiffMm ble målt mot y = 0 (rammens midtlinje), så en flytting av HELE
// ordet leses som om alle bokstavene manglet grunnlinje like mye. Medianen av gruppens
// diffMm er ordets plassering (de fleste tegn i et ord trenger ikke korreksjon); det som
// står igjen ETTER at medianen er trukket fra, er den faktiske grunnlinjeavviket per tegn.
// Med bare ETT tegn i gruppen kan plassering og grunnlinje ikke skilles fra hverandre —
// fellesForskyvningMm blir null, og kalleren skal la være å lagre.

export interface KalibreringsRad {
  tegn: string
  heightMm: number
  diffMm: number
}

export interface KalibreringsResultat {
  // diffMm er her NETTOAVVIKET — felles forskyvning allerede trukket fra.
  rader: KalibreringsRad[]
  fellesForskyvningMm: number | null
  // Tegn der |nettoavvik| > 30 % av tegnets egen høyde, ETTER fratrekk.
  advarselTegn: Set<string>
}

// One letter on the canvas for baseline calibration. linjeKey is set for letters of a text
// block (tekstId + line): each line has its own vertical position, so line 2's offset is
// placement, not baseline. null = older text, all of one font treated as one line as before.
export interface KalibreringsBokstav {
  tegn: string
  heightMm: number
  diffMm: number
  linjeKey: string | null
}

export function kalibreringPerLinje(
  bokstaver: KalibreringsBokstav[],
): KalibreringsResultat & { perLinje: boolean } {
  const perTegn = (liste: Array<{ tegn: string; heightMm: number; diffMm: number }>): KalibreringsRad[] => {
    const akk = new Map<string, { h: number; d: number; n: number }>()
    for (const b of liste) {
      const r = akk.get(b.tegn) ?? { h: 0, d: 0, n: 0 }
      r.h += b.heightMm; r.d += b.diffMm; r.n++
      akk.set(b.tegn, r)
    }
    return [...akk.entries()]
      .map(([tegn, r]) => ({ tegn, heightMm: r.h / r.n, diffMm: r.d / r.n }))
      .sort((a, b) => a.tegn.localeCompare(b.tegn))
  }

  if (!bokstaver.some(b => b.linjeKey != null)) {
    return { ...trekkFraFellesForskyvning(perTegn(bokstaver)), perLinje: false }
  }

  const linjer = new Map<string, KalibreringsBokstav[]>()
  for (const b of bokstaver) {
    const key = b.linjeKey ?? 'eldre'
    linjer.set(key, [...(linjer.get(key) ?? []), b])
  }
  const netto: Array<{ tegn: string; heightMm: number; diffMm: number }> = []
  const linjeMedianer: number[] = []
  for (const liste of linjer.values()) {
    // One letter alone on a line: its placement and baseline cannot be told apart.
    if (liste.length < 2) continue
    const m = median(liste.map(b => b.diffMm))!
    linjeMedianer.push(m)
    for (const b of liste) netto.push({ tegn: b.tegn, heightMm: b.heightMm, diffMm: b.diffMm - m })
  }
  const rader = perTegn(netto)
  const advarselTegn = new Set(
    rader.filter(r => r.heightMm > 0 && Math.abs(r.diffMm) > 0.3 * r.heightMm).map(r => r.tegn),
  )
  return {
    rader,
    fellesForskyvningMm: linjeMedianer.length > 0 ? median(linjeMedianer) : null,
    advarselTegn,
    perLinje: true,
  }
}

export function trekkFraFellesForskyvning(rader: KalibreringsRad[]): KalibreringsResultat {
  if (rader.length <= 1) {
    return { rader, fellesForskyvningMm: null, advarselTegn: new Set() }
  }
  const felles = median(rader.map(r => r.diffMm))!
  const nyeRader = rader.map(r => ({ ...r, diffMm: r.diffMm - felles }))
  const advarselTegn = new Set(
    nyeRader.filter(r => r.heightMm > 0 && Math.abs(r.diffMm) > 0.3 * r.heightMm).map(r => r.tegn),
  )
  return { rader: nyeRader, fellesForskyvningMm: felles, advarselTegn }
}
