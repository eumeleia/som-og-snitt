import { describe, it, expect } from 'vitest'
import {
  byggVirtuelleMotiver, velgStandardStorrelse, beregnRutenettPosisjoner, beregnRutenettCelle,
  RAMME_GRENSE_MM, type BboxMm,
} from './motivvalg'
import { trekkUtFonttegn, trekktUtKarakter, utledTommeFraMappe, utledTommeFraSizeLabel } from './tomme'
import { buildFontData, layoutTekst } from './fontUtils'
import type { Embroidery, EmbroideryBundle, EmbroiderySize, VirtuelMotiv, VirtuelStorrelse } from './types'

function size(overrides: Partial<EmbroiderySize> & { id: string; pesFilename: string }): EmbroiderySize {
  return { sizeLabel: '', pesUrl: '', ...overrides }
}

function rad(id: string, navn: string, sizes: EmbroiderySize[], bundleId?: string): Embroidery {
  return {
    id, created_at: '', data: {
      navn, bundleId, coverImage: '', bmpPreview: '', customImage: '', useCustomImage: false, sizes,
    },
  }
}

function bundle(id: string, navn: string): EmbroideryBundle {
  return { id, created_at: '', data: { navn, coverImage: '', customImage: '', useCustomImage: false } }
}

// Verner e206b2a, som skrev byggVirtuelleMotiver om fra filnavn-basert gruppering
// (feilen) til rad-basert identitet med et fontrad-unntak — se kommentaren over selve
// funksjonen for hva de fire formene under hver representerer.
describe('byggVirtuelleMotiver', () => {
  it('12Berries: 12 rader med 5 størrelser hver splittes IKKE opp i 60 enkeltkort', () => {
    const bd = bundle('b-berries', '12Berries')
    const bundlerMap = new Map([[bd.id, bd]])
    const STORRELSER = ['smallest', 'small', 'medium', 'large', 'largest']
    const biblioteket = Array.from({ length: 12 }, (_, i) =>
      rad(`design-${i}`, `Design ${i}`, STORRELSER.map((s, j) =>
        size({ id: `design-${i}-${j}`, sizeLabel: s[0].toUpperCase() + s.slice(1), pesFilename: `Design${i} ${s}.PES` }),
      ), bd.id),
    )

    const vms = byggVirtuelleMotiver(biblioteket, bundlerMap)

    expect(vms).toHaveLength(12)
    for (const vm of vms) expect(vm.sizes).toHaveLength(5)
  })

  it('Seraphine: fontrad splittes PER TEGN og grupperes PÅ TVERS av tommestørrelser', () => {
    const bd = bundle('b-sera', 'SERAPHINE SATIN FONT')
    const bundlerMap = new Map([[bd.id, bd]])
    const rad2Tomme = rad('row-2in', 'Seraphine 2"', [
      size({ id: 's2a', pesFilename: 'Seraphine_2inch_Lower_a.pes' }),
      size({ id: 's2b', pesFilename: 'Seraphine_2inch_Lower_b.pes' }),
    ], bd.id)
    const rad3Tomme = rad('row-3in', 'Seraphine 3"', [
      size({ id: 's3a', pesFilename: 'Seraphine_3inch_Lower_a.pes' }),
      size({ id: 's3b', pesFilename: 'Seraphine_3inch_Lower_b.pes' }),
    ], bd.id)

    const vms = byggVirtuelleMotiver([rad2Tomme, rad3Tomme], bundlerMap)

    expect(vms).toHaveLength(2)
    const a = vms.find(vm => vm.karakter?.tegn === 'a')
    const b = vms.find(vm => vm.karakter?.tegn === 'b')
    expect(a?.sizes.map(s => s.tommeLabel).sort()).toEqual(['2', '3'])
    expect(b?.sizes.map(s => s.tommeLabel).sort()).toEqual(['2', '3'])
  })

  it('BX Floral: «A (stor)» og «a (liten)» forblir TO kort, tross identisk filnavn A.PES', () => {
    const bd = bundle('b-bx', 'BX FLORAL ALPHABET PINK')
    const bundlerMap = new Map([[bd.id, bd]])
    const stor = rad('row-A-stor', 'A (stor)', [size({ id: 'a1', sizeLabel: '1.5"', pesFilename: 'A.PES' })], bd.id)
    const liten = rad('row-a-liten', 'a (liten)', [size({ id: 'a2', sizeLabel: '1.5"', pesFilename: 'A.PES' })], bd.id)

    const vms = byggVirtuelleMotiver([stor, liten], bundlerMap)

    expect(vms).toHaveLength(2)
    expect(vms.map(vm => vm.navn).sort()).toEqual(['A', 'a'])
  })

  it('blandet filnavnsstil i samme rad: ETT og samme tegn utledet på to ulike måter splitter IKKE raden', () => {
    const bd = bundle('b-mixed', 'Blandet bundle')
    const bundlerMap = new Map([[bd.id, bd]])
    const enRad = rad('row-mixed', 'Mixed Motif', [
      size({ id: 'm1', sizeLabel: 'Small', pesFilename: 'X.pes' }), // direkte enkelt-tegn
      size({ id: 'm2', sizeLabel: 'Large', pesFilename: 'SomeFont_Upper_X.pes' }), // Seraphine-stil
    ], bd.id)

    const vms = byggVirtuelleMotiver([enRad], bundlerMap)

    expect(vms).toHaveLength(1)
    expect(vms[0].navn).toBe('X')
    expect(vms[0].sizes).toHaveLength(2)
  })

  // Steg A (docs/fontmaling-2026-08-13.md) avdekket at BX Florals småbokstaver har
  // sizeLabel-SPENN («1.5-2"»), mens versaler har en ren tommeangivelse («2"»). Uten
  // dette hadde småbokstavene fått tommeLabel: null og vært usynlige for tekstverktøyet
  // ved enhver tommestørrelse.
  it('BX Floral-lignende rad: en småbokstav med sizeLabel-spenn gir én størrelse PER endepunkt, som matcher versalenes eksakte tomme', () => {
    const bd = bundle('b-bx', 'BX FLORAL ALPHABET PINK')
    const bundlerMap = new Map([[bd.id, bd]])
    const versal = rad('row-A-stor', 'A (stor)', [
      size({ id: 'a-2', sizeLabel: '2"', pesFilename: 'A.PES' }),
    ], bd.id)
    const liten = rad('row-a-liten', 'a (liten)', [
      size({ id: 'a-spenn', sizeLabel: '1.5-2"', pesFilename: 'A.PES' }),
    ], bd.id)

    const vms = byggVirtuelleMotiver([versal, liten], bundlerMap)

    const A = vms.find(vm => vm.navn === 'A')
    const a = vms.find(vm => vm.navn === 'a')
    expect(A?.sizes.map(s => s.tommeLabel)).toEqual(['2'])
    // spennet 1.5-2" dekker BEGGE endepunktene — to VirtuelStorrelse fra samme fil/rad
    expect(a?.sizes.map(s => s.tommeLabel).sort()).toEqual(['1.5', '2'])
    expect(a?.sizes.every(s => s.sizeId === 'a-spenn')).toBe(true)
    // "2" finnes for begge — det er nettopp det som gjør «Ada» ved 2" mulig
    expect(a?.sizes.map(s => s.tommeLabel)).toContain(A?.sizes[0].tommeLabel)
  })
})

describe('utledTommeFraSizeLabel', () => {
  it('ren tommeangivelse gir én verdi', () => {
    expect(utledTommeFraSizeLabel('2"')).toEqual(['2'])
    expect(utledTommeFraSizeLabel('3.5"')).toEqual(['3.5'])
  })

  it('spenn gir BEGGE endepunktene', () => {
    expect(utledTommeFraSizeLabel('1.5-2"')).toEqual(['1.5', '2'])
  })

  it('ikke-tommeetiketter gir tom liste', () => {
    expect(utledTommeFraSizeLabel('Smallest')).toEqual([])
    expect(utledTommeFraSizeLabel('Medium')).toEqual([])
  })

  // Punkt F, docs/onsker-2026-09-08.md — Floral Font (2) sine ekte sizeLabel-verdier
  // (lest fra basen: «1,5in-38mm», «2in-51mm», «2,5in-64mm», «3in-76mm», «3,5in-89mm»).
  // Fellen: «1,5in-38mm» er ÉN størrelse i to enheter (venstre side bærer sin egen
  // enhet «in», så det er ikke et spenn), mens «1.5-2"» er et EKTE spenn (enhet bare
  // til slutt) og skal gi to verdier.
  it('komma som desimaltegn, «in» som enhet, og en etterhengt mm-verdi som ignoreres', () => {
    expect(utledTommeFraSizeLabel('2"')).toEqual(['2'])
    expect(utledTommeFraSizeLabel('1.5-2"')).toEqual(['1.5', '2'])
    expect(utledTommeFraSizeLabel('1,5in-38mm')).toEqual(['1.5'])
    expect(utledTommeFraSizeLabel('3,5in-89mm')).toEqual(['3.5'])
    expect(utledTommeFraSizeLabel('1.5in')).toEqual(['1.5'])
    expect(utledTommeFraSizeLabel('38mm')).toEqual([])
    expect(utledTommeFraSizeLabel('Smallest')).toEqual([])
  })
})

// Verner 36cfb7a, som byttet "ingenting passer"-fallbacken fra maks areal til minst
// største dimensjon, og la til undefined-returen for en rad uten størrelser i det hele
// tatt (kallstedet, leggTilValgte, filtrerer disse bort).
describe('velgStandardStorrelse', () => {
  const bboxCache = new Map<string, BboxMm | null>()
  function leggBbox(embroideryId: string, sizeId: string, widthMm: number, heightMm: number) {
    bboxCache.set(`${embroideryId}:${sizeId}`, { widthMm, heightMm, miniatyrSvg: null })
  }
  function vm(sizes: VirtuelStorrelse[]): VirtuelMotiv {
    return { key: 'k', bundleId: null, identitet: 'k', navn: 'Test', coverImage: '', kats: [], katArvet: false, sizes }
  }
  function storrelse(id: string): VirtuelStorrelse {
    return { embroideryId: 'e', sizeId: id, tommeLabel: null, sizeLabel: id }
  }

  it('velger MAKS AREAL når minst én størrelse passer i rammen', () => {
    leggBbox('e', 'liten', 50, 50) // areal 2500, passer
    leggBbox('e', 'stor', 90, 90) // areal 8100, passer (begge < 98)
    const motiv = vm([storrelse('liten'), storrelse('stor')])
    expect(velgStandardStorrelse(motiv, bboxCache)?.sizeId).toBe('stor')
  })

  it('velger MINST STØRSTE DIMENSJON (ikke areal) når ingenting passer: 99×99 slår 200×10 og 120×120', () => {
    leggBbox('e', 'a', 99, 99) // størst dim 99
    leggBbox('e', 'b', 200, 10) // størst dim 200
    leggBbox('e', 'c', 120, 120) // størst dim 120
    const motiv = vm([storrelse('a'), storrelse('b'), storrelse('c')])
    expect(velgStandardStorrelse(motiv, bboxCache)?.sizeId).toBe('a')
  })

  it('98,0 mm regnes IKKE som passer — en 98×50 taper mot en faktisk passende 60×60', () => {
    leggBbox('e', 'grense', RAMME_GRENSE_MM, 50) // akkurat 98 — skal IKKE telle som passer
    leggBbox('e', 'passer', 60, 60)
    const motiv = vm([storrelse('grense'), storrelse('passer')])
    expect(velgStandardStorrelse(motiv, bboxCache)?.sizeId).toBe('passer')
  })

  it('returnerer undefined når raden ikke har noen størrelser', () => {
    const motiv = vm([])
    expect(velgStandardStorrelse(motiv, bboxCache)).toBeUndefined()
  })
})

// Verner e206b2a, som byttet maxCelleForAkse fra RAMME_MM (100) til RAMME_GRENSE_MM (98) —
// uten fiksen kunne to motiver havne flush mot rammekanten uten klaring.
describe('rutenett-invarianten (beregnRutenettCelle + beregnRutenettPosisjoner)', () => {
  it('2 × 45 mm: begge helt innenfor ±490 tiendedeler (98 mm-grensen)', () => {
    const { celleMm, umulig } = beregnRutenettCelle(2, 45)
    expect(umulig).toBe(false)
    const celleTiendedelMm = Math.round(celleMm * 10)
    const posisjoner = beregnRutenettPosisjoner(2, celleTiendedelMm)
    const halvTiendedel = 45 / 2 * 10
    for (const { x } of posisjoner) {
      expect(x - halvTiendedel).toBeGreaterThanOrEqual(-490)
      expect(x + halvTiendedel).toBeLessThanOrEqual(490)
    }
  })

  it('2 × 76 mm: umulig er true', () => {
    const { umulig } = beregnRutenettCelle(2, 76)
    expect(umulig).toBe(true)
  })
})

// Fontpakken fra 4. desember 2026 (ArtSatin Flowers BIG, AE satinstitch font): én rad per
// tegn per størrelse, filene heter bare «A.pes» / «a_low.pes», tommen står i mappen
// («3a8inches», «0a4in»). Tekstverktøyet fant derfor ingen størrelser og ingen små bokstaver.
describe('fontpakke med tommen i mappenavnet', () => {
  it('leser tommen fra mappen, med a eller _ som desimaltegn', () => {
    expect(utledTommeFraMappe('ArtSatin_Flowers_BIG/3a8inches/PES/Y.pes')).toBe('3.8')
    expect(utledTommeFraMappe('AE_satinstitch_font/0a4in/PES/G.pes')).toBe('0.4')
    expect(utledTommeFraMappe('Seraphine/1_5inches/PES/A.pes')).toBe('1.5')
    expect(utledTommeFraMappe('Pakke/2inch/A.pes')).toBe('2')
    expect(utledTommeFraMappe('Pakke/PES/A.pes')).toBeNull()
    expect(utledTommeFraMappe('3a8inches.pes')).toBeNull()
  })

  it('gjenkjenner små bokstaver og tegnsetting skrevet ut, også pakkens stavemåter', () => {
    const tegn = (id: string) => trekkUtFonttegn(id)?.tegn ?? null
    expect(trekkUtFonttegn('t_low')).toEqual({ tegn: 't', type: 'liten' })
    expect(['AMP', 'amp', 'Coma', 'comma', 'Dash', 'Dot', 'peiod', 'Quest', 'Slash', 'Apostrophe', 'Plus', 'Hashtag', 'Quatations'].map(tegn))
      .toEqual(['&', '&', ',', ',', '-', '.', '.', '?', '/', "'", '+', '#', '"'])
    expect(tegn('&')).toBe('&')
    expect(tegn('SYG')).toBe('!')   // AE satinstitch font, seen on the stitches
    expect(tegn('SYGN')).toBe('!')  // ArtSatin Flowers, seen on the stitches
    for (const ukjent of ['Accent', 'Dash2', 'test', 'A b']) expect(tegn(ukjent)).toBeNull()
  })

  it('lar mappen avgjøre stor bokstav: «o (stor)» er O, ikke o', () => {
    expect(trekktUtKarakter('o (stor)')).toEqual({ tegn: 'O', type: 'stor' })
    expect(trekktUtKarakter('A (liten)')).toEqual({ tegn: 'a', type: 'liten' })
  })

  const pes = (id: string, sti: string, hoyde: number): EmbroiderySize =>
    size({ id, sizeLabel: sti.split('/').pop()!.replace('.pes', ''), pesFilename: sti.split('/').pop()!, pesPath: sti, widthMm: hoyde * 0.8, heightMm: hoyde })
  const fontBundle = (id: string, kategorier: string[]): EmbroideryBundle =>
    ({ ...bundle(id, 'ArtSatin Flowers BIG'), data: { ...bundle(id, '').data, navn: 'ArtSatin Flowers BIG', kategorier } })
  const rader = (bid: string) => [
    rad('A35', 'A', [pes('sA35', 'Art/3a5inches/PES/A.pes', 76)], bid),
    rad('A38', 'A', [pes('sA38', 'Art/3a8inches/PES/A.pes', 83)], bid),
    rad('a35', 'a low', [pes('sa35', 'Art/3a5inches/PES/a_low.pes', 40)], bid),
    rad('o35', 'o low', [pes('so35', 'Art/3a5inches/PES/o_low.pes', 40)], bid),
    rad('P35', 'Plus', [pes('sP35', 'Art/3a5inches/PES/Plus.pes', 30)], bid),
  ]

  it('gir ett kort per tegn med alle størrelsene, og tekstverktøyet skriver med det', () => {
    const bd = fontBundle('b-art', ['font'])
    const biblioteket = rader(bd.id)
    const vms = byggVirtuelleMotiver(biblioteket, new Map([[bd.id, bd]]))
    expect(vms.map(v => v.karakter?.tegn).sort()).toEqual(['+', 'A', 'a', 'o'])
    const A = vms.find(v => v.karakter?.tegn === 'A')!
    expect(A.sizes.map(s => s.tommeLabel)).toEqual(['3.5', '3.8'])

    const fd = buildFontData(vms, '3.5', biblioteket)
    expect(Object.keys(fd.tegn).sort()).toEqual(['+', 'A', 'a', 'o'])
    const lay = layoutTekst('Aoa', fd, { tracking: 0, mellomromFaktor: 0.6 })
    expect(lay.mangler).toEqual([])
    expect(lay.bokstaver.map(b => b.info.embroideryId)).toEqual(['A35', 'o35', 'a35'])
  })

  it('rører ikke en bundle som ikke er merket som font', () => {
    const bd = fontBundle('b-blomst', ['Blomster'])
    const vms = byggVirtuelleMotiver(rader(bd.id), new Map([[bd.id, bd]]))
    expect(vms).toHaveLength(5)
    expect(vms.find(v => v.identitet === 'P35')!.karakter).toBeUndefined()
    expect(vms.find(v => v.identitet === 'a35')!.karakter).toBeUndefined()
  })
})
