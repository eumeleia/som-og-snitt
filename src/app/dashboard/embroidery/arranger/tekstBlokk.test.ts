import { describe, it, expect } from 'vitest'
import {
  buildFontData, kalibreringPerLinje, layoutTekst, layoutTekstBlokk, standardLinjeavstandMm, trekkFraFellesForskyvning,
} from './fontUtils'
import {
  byggBlokkMotiver, erstattBlokkIMotiver, finnBlokkPlassering, layoutForInnstillinger, plasserBlokk,
  sporingForTomme, tilpassTilRammen, type FontKontekst,
} from './tekstBlokk'
import { synkroniserSekvens } from './sekvens'
import type {
  BroderiMotivData, Embroidery, PlassertMotiv, SekvensElement, SekvensKjoring, TekstBlokkInnstillinger, VirtuelMotiv,
} from './types'

// A small font in three of its own sizes. Every size is its own file per character, with
// widths and heights that are NOT proportional between sizes (as in a real digitised
// font), so a test that passed by scaling one size would fail.
const MAAL: Record<string, Record<string, [number, number]>> = {
  '1': { A: [10, 12], a: [7, 7], b: [7, 11], g: [7, 10], ' ': [0, 0], '!': [2, 12] },
  '2': { A: [21, 25], a: [15, 14], b: [15, 23], g: [15, 21], '!': [4, 25] },
  '3': { A: [33, 38], a: [22, 21], b: [22, 35], g: [23, 31], '!': [6, 38] },
}
const TEGN = ['A', 'a', 'b', 'g', '!']

function lagFont(utenTegnITomme?: { tegn: string; tomme: string }): FontKontekst {
  const vms: VirtuelMotiv[] = []
  const biblioteket: Embroidery[] = []
  for (const tegn of TEGN) {
    const sizes = []
    const embSizes = []
    for (const tomme of ['1', '2', '3']) {
      if (utenTegnITomme && utenTegnITomme.tegn === tegn && utenTegnITomme.tomme === tomme) continue
      const m = MAAL[tomme][tegn]
      sizes.push({ embroideryId: `e-${tegn}`, sizeId: `s-${tomme}`, tommeLabel: tomme, sizeLabel: `${tomme}"` })
      embSizes.push({ id: `s-${tomme}`, sizeLabel: `${tomme}"`, pesUrl: '', pesFilename: `${tegn}.pes`, widthMm: m[0], heightMm: m[1] })
    }
    vms.push({
      key: tegn, bundleId: 'b', identitet: tegn, navn: tegn, coverImage: '', kats: [], katArvet: false,
      karakter: { tegn, type: /[A-Z]/.test(tegn) ? 'stor' : tegn === '!' ? 'symbol' : 'liten' }, sizes,
    })
    biblioteket.push({
      id: `e-${tegn}`, created_at: '',
      data: { navn: tegn, coverImage: '', bmpPreview: '', customImage: '', useCustomImage: false, sizes: embSizes },
    })
  }
  return { vms, biblioteket }
}

const font = lagFont()
const inn = (over: Partial<TekstBlokkInnstillinger> = {}): TekstBlokkInnstillinger => ({
  tekst: 'Aab\nba\nAg!', justering: 'midt', linjeavstandFaktor: 1, tomme: '2',
  sporingAndel: null, mellomromFaktor: 0.6, ...over,
})

describe('layoutTekstBlokk', () => {
  const fd = buildFontData(font.vms, '2', font.biblioteket)
  const opts = { tracking: 1, mellomromFaktor: 0.6, linjeavstandMm: 30 }

  it('one line gives the same x positions as layoutTekst', () => {
    const en = layoutTekst('Aab ba', fd, opts)
    const blokk = layoutTekstBlokk('Aab ba', fd, { ...opts, justering: 'midt' })
    expect(blokk.bokstaver.map(b => b.posXTiendedelMm)).toEqual(en.bokstaver.map(b => b.posXTiendedelMm))
  })

  it('places three lines one line spacing apart, centred on (0,0)', () => {
    const lay = layoutTekstBlokk('Aab\nba\nAg!', fd, { ...opts, justering: 'midt' })
    expect(lay.antallLinjer).toBe(3)
    expect(lay.bokstaver.map(b => b.linje)).toEqual([0, 0, 0, 1, 1, 2, 2, 2])
    // Same character on line 0 and line 1 (b): exactly one line spacing lower.
    const b0 = lay.bokstaver.find(b => b.tegn === 'b' && b.linje === 0)!
    const b1 = lay.bokstaver.find(b => b.tegn === 'b' && b.linje === 1)!
    expect(b1.posYTiendedelMm - b0.posYTiendedelMm).toBe(300)
    // Indexes run on across line breaks (the break counts as one character).
    expect(lay.bokstaver.map(b => b.indeksITekst)).toEqual([0, 1, 2, 4, 5, 7, 8, 9])
    const minX = Math.min(...lay.bokstaver.map(b => b.posXTiendedelMm - b.info.widthMm * 5))
    const maxX = Math.max(...lay.bokstaver.map(b => b.posXTiendedelMm + b.info.widthMm * 5))
    expect(Math.abs(minX + maxX)).toBeLessThanOrEqual(1)
    expect(lay.breddeMm).toBeCloseTo((maxX - minX) / 10, 5)
  })

  it('aligns lines left, centre and right within the widest line', () => {
    const kant = (j: 'venstre' | 'midt' | 'hoyre') => {
      const lay = layoutTekstBlokk('Aab\nba', fd, { ...opts, justering: j })
      const linje = (n: number) => lay.bokstaver.filter(b => b.linje === n)
      const v = (n: number) => Math.min(...linje(n).map(b => b.posXTiendedelMm - b.info.widthMm * 5))
      const h = (n: number) => Math.max(...linje(n).map(b => b.posXTiendedelMm + b.info.widthMm * 5))
      return { v0: v(0), v1: v(1), h0: h(0), h1: h(1) }
    }
    const venstre = kant('venstre')
    expect(Math.abs(venstre.v0 - venstre.v1)).toBeLessThanOrEqual(1)
    const hoyre = kant('hoyre')
    expect(Math.abs(hoyre.h0 - hoyre.h1)).toBeLessThanOrEqual(1)
    const midt = kant('midt')
    expect(Math.abs((midt.v0 + midt.h0) - (midt.v1 + midt.h1))).toBeLessThanOrEqual(2)
  })

  it('counts spaces in the width (the old size suggestion removed them before measuring)', () => {
    const uten = layoutTekstBlokk('Aab', fd, { ...opts, justering: 'midt' })
    const med = layoutTekstBlokk('A a b', fd, { ...opts, justering: 'midt' })
    expect(med.breddeMm).toBeGreaterThan(uten.breddeMm + 2 * 0.6 * fd.metrics.xHeight - 2 * opts.tracking - 0.01)
  })

  it('default line spacing = tallest part above the baseline + deepest part below it', () => {
    const over = Math.max(...Object.values(fd.tegn).map(t => t.bifMm))
    const under = Math.max(...Object.values(fd.tegn).map(t => t.heightMm - t.bifMm))
    expect(standardLinjeavstandMm(fd)).toBeCloseTo(over + under, 5)
    expect(under).toBeGreaterThan(0) // g has a descender
  })
})

describe('tilpassTilRammen', () => {
  it('picks the largest size where the whole block fits within 98 mm', () => {
    const r = tilpassTilRammen(inn(), ['1', '2', '3'], font)
    expect(r.tomme).not.toBeNull()
    const lay = (t: string) => layoutForInnstillinger(inn({ tomme: t }), font).layout
    expect(lay(r.tomme!).breddeMm).toBeLessThanOrEqual(98)
    expect(lay(r.tomme!).hoydeMm).toBeLessThanOrEqual(98)
    const storre = ['1', '2', '3'].filter(t => parseFloat(t) > parseFloat(r.tomme!))
    for (const t of storre) expect(lay(t).breddeMm > 98 || lay(t).hoydeMm > 98).toBe(true)
  })

  it('counts line breaks: more lines can force a smaller size', () => {
    const enLinje = tilpassTilRammen(inn({ tekst: 'Ag' }), ['1', '2', '3'], font)
    const mange = tilpassTilRammen(inn({ tekst: 'Ag\nAg\nAg\nAg' }), ['1', '2', '3'], font)
    expect(enLinje.tomme).toBe('3')
    expect(parseFloat(mange.tomme!)).toBeLessThan(3)
  })

  it('skips a size that lacks a character other sizes have', () => {
    expect(tilpassTilRammen(inn({ tekst: 'Ab' }), ['1', '2', '3'], font).tomme).toBe('3')
    const utenBI3 = lagFont({ tegn: 'b', tomme: '3' })
    expect(tilpassTilRammen(inn({ tekst: 'Ab' }), ['1', '2', '3'], utenBI3).tomme).toBe('2')
  })

  it('says the width is the problem when one line is too long in every size', () => {
    const r = tilpassTilRammen(inn({ tekst: 'AAAAAAAAAAAAAA' }), ['1', '2', '3'], font)
    expect(r.tomme).toBeNull()
    expect(r.forStor).toBe('bredde')
  })

  it('says which dimension is too large when no size fits', () => {
    const r = tilpassTilRammen(inn({ tekst: 'A\nA\nA\nA\nA\nA\nA\nA\nA' }), ['1', '2', '3'], font)
    expect(r.tomme).toBeNull()
    expect(r.forStor).toBe('hoyde')
  })

  it('ignores characters no size has', () => {
    const r = tilpassTilRammen(inn({ tekst: 'Aa?' }), ['1', '2', '3'], font)
    expect(r.manglerOveralt).toEqual(['?'])
    expect(r.tomme).toBe('3')
  })
})

describe('size change never scales: every letter is the file of the chosen size', () => {
  it('each letter points at the sizeId of its own size, with that size\'s measured file size', () => {
    for (const tomme of ['1', '2', '3']) {
      const { layout } = layoutForInnstillinger(inn({ tomme }), font)
      for (const b of layout.bokstaver) {
        expect(b.info.sizeId).toBe(`s-${tomme}`)
        expect(b.info.embroideryId).toBe(`e-${b.tegn}`)
        expect([b.info.widthMm, b.info.heightMm]).toEqual(MAAL[tomme][b.tegn])
      }
    }
  })
})

describe('sporingForTomme', () => {
  it('a saved share follows the x-height; null uses the font default', () => {
    const fd1 = buildFontData(font.vms, '1', font.biblioteket)
    const fd3 = buildFontData(font.vms, '3', font.biblioteket)
    expect(sporingForTomme(fd1, undefined, 0.5)).toBeCloseTo(Math.round(0.5 * fd1.metrics.xHeight * 10) / 10)
    expect(sporingForTomme(fd3, undefined, 0.5)).toBeCloseTo(Math.round(0.5 * fd3.metrics.xHeight * 10) / 10)
    expect(sporingForTomme(fd3, { tegn: {}, sporingAndel: 0.2 }, null)).toBeCloseTo(Math.round(0.2 * fd3.metrics.xHeight * 10) / 10)
    expect(sporingForTomme(fd3, undefined, null)).toBe(0)
  })
})

describe('placing a block on the canvas', () => {
  let n = 0
  const nyId = () => `ny${++n}`

  function plasser(innst: TekstBlokkInnstillinger, senterX: number, senterY: number, rot: number, gamle: PlassertMotiv[] = []) {
    const { layout } = layoutForInnstillinger(innst, font)
    return byggBlokkMotiver({
      layout, inn: innst, bundleId: 'b', bundleNavn: 'Font', tekstId: 't1',
      senterX, senterY, rotasjonGrader: rot, gamle, nyId,
    })
  }

  it('recovers the midpoint and rotation it was placed with', () => {
    const innst = inn()
    const pm = plasser(innst, 120, -80, 30)
    const { layout } = layoutForInnstillinger(innst, font)
    const p = finnBlokkPlassering(pm, layout)
    expect(Math.abs(p.senterX - 120)).toBeLessThanOrEqual(1)
    expect(Math.abs(p.senterY + 80)).toBeLessThanOrEqual(1)
    expect(p.rotasjonGrader).toBe(30)
  })

  it('a size change keeps midpoint, rotation, ids and text, with the new size\'s files', () => {
    const gamle = plasser(inn({ tomme: '2' }), 50, 40, 90)
    const p = finnBlokkPlassering(gamle, layoutForInnstillinger(inn({ tomme: '2' }), font).layout)
    const nye = plasser(inn({ tomme: '1' }), p.senterX, p.senterY, p.rotasjonGrader, gamle)
    expect(nye.map(pm => pm.id)).toEqual(gamle.map(pm => pm.id))
    expect(nye.map(pm => pm.fontKilde!.tegn)).toEqual(gamle.map(pm => pm.fontKilde!.tegn))
    expect(nye.every(pm => pm.sizeId === 's-1' && pm.rotasjonGrader === 90)).toBe(true)
    const igjen = finnBlokkPlassering(nye, layoutForInnstillinger(inn({ tomme: '1' }), font).layout)
    expect(Math.abs(igjen.senterX - 50)).toBeLessThanOrEqual(1)
    expect(Math.abs(igjen.senterY - 40)).toBeLessThanOrEqual(1)
  })

  it('stores the settings and line on every letter, and groups a new block', () => {
    const pm = plasser(inn(), 0, 0, 0)
    expect(pm.every(p => p.fontKilde!.blokk!.tekst === 'Aab\nba\nAg!')).toBe(true)
    expect(pm.map(p => p.fontKilde!.linje)).toEqual([0, 0, 0, 1, 1, 2, 2, 2])
    expect(new Set(pm.map(p => p.gruppeId))).toEqual(new Set(['t1']))
    expect(pm[0].gruppeNavn).toBe('Aab')
  })

  it('an edited text reuses ids only where the character at that place is unchanged', () => {
    const gamle = plasser(inn({ tekst: 'Aab' }), 0, 0, 0)
    const nye = plasser(inn({ tekst: 'Agb' }), 0, 0, 0, gamle)
    expect(nye[0].id).toBe(gamle[0].id)
    expect(nye[1].id).not.toBe(gamle[1].id)
    expect(nye[2].id).toBe(gamle[2].id)
  })

  it('plasserBlokk at (0,0) without rotation equals the layout', () => {
    const { layout } = layoutForInnstillinger(inn(), font)
    expect(plasserBlokk(layout, 0, 0, 0)).toEqual(layout.bokstaver.map(b => ({ x: b.posXTiendedelMm, y: b.posYTiendedelMm })))
  })

  it('replaces the block at the place of its first letter in the motif list', () => {
    const annen = (id: string): PlassertMotiv => ({ id, embroideryId: 'x', sizeId: 'y', navn: id, posisjonXTiendedelMm: 0, posisjonYTiendedelMm: 0, rotasjonGrader: 0 })
    const gamle = plasser(inn({ tekst: 'Ab' }), 0, 0, 0)
    const nye = plasser(inn({ tekst: 'Aab' }), 0, 0, 0)
    const ut = erstattBlokkIMotiver([annen('f'), ...gamle, annen('g')], 't1', nye)
    expect(ut.map(p => p.id)).toEqual(['f', ...nye.map(p => p.id), 'g'])
  })
})

describe('synkroniserSekvens when a letter keeps its id but gets another file', () => {
  const data = (n: number): BroderiMotivData => ({
    enhet: 'mm', bbox: null, total_sting: 0, stingblokker: [],
    fargekjoringer: Array.from({ length: n }, () => ({
      farge_hex: '#000000', tradnavn_auto: null, fra_index: 0, til_index: 0, antall_blokker: 1, antall_sting: 1,
    })),
  })
  const pm = (id: string, sizeId: string): PlassertMotiv => ({
    id, embroideryId: 'e', sizeId, navn: id, posisjonXTiendedelMm: 0, posisjonYTiendedelMm: 0, rotasjonGrader: 0,
  })
  const kj = (id: string, motiv: string, i: number, farge?: string): SekvensKjoring => ({
    id, type: 'kjoring', plassertMotivId: motiv, fargekjoringIndex: i, ...(farge ? { fargeOverrideHex: farge } : {}),
  })

  it('drops runs the new file lacks and keeps order and colour overrides', () => {
    const sekvens: SekvensElement[] = [kj('1', 'a', 0, '#ff0000'), kj('2', 'b', 0), kj('3', 'a', 1), kj('4', 'a', 2)]
    const ut = synkroniserSekvens(sekvens, { motiver: [pm('a', 'liten'), pm('b', 'x')], resolved: { 'e:liten': data(2), 'e:x': data(1) } })
    expect(ut.map(e => e.id)).toEqual(['1', '2', '3'])
    expect((ut[0] as SekvensKjoring).fargeOverrideHex).toBe('#ff0000')
  })

  it('adds missing runs right after the letter\'s last run, not at the end', () => {
    const sekvens: SekvensElement[] = [kj('1', 'a', 0), kj('2', 'b', 0)]
    const ut = synkroniserSekvens(sekvens, { motiver: [pm('a', 'stor'), pm('b', 'x')], resolved: { 'e:stor': data(3), 'e:x': data(1) } })
    expect(ut.map(e => (e as SekvensKjoring).plassertMotivId)).toEqual(['a', 'a', 'a', 'b'])
    expect(ut.map(e => (e as SekvensKjoring).fargekjoringIndex)).toEqual([0, 1, 2, 0])
  })

  it('leaves an unchanged sequence untouched (same array)', () => {
    const sekvens: SekvensElement[] = [kj('1', 'a', 0), kj('2', 'a', 1)]
    const ut = synkroniserSekvens(sekvens, { motiver: [pm('a', 's')], resolved: { 'e:s': data(2) } })
    expect(ut).toBe(sekvens)
  })
})

describe('baseline calibration per line in a text block', () => {
  const b = (tegn: string, diffMm: number, linjeKey: string | null, heightMm = 10) => ({ tegn, heightMm, diffMm, linjeKey })

  it('without blocks it is the old calculation', () => {
    const bokst = [b('a', 2, null), b('b', 2.5, null), b('g', 6, null)]
    const r = kalibreringPerLinje(bokst)
    expect(r.perLinje).toBe(false)
    expect(r).toMatchObject(trekkFraFellesForskyvning([
      { tegn: 'a', heightMm: 10, diffMm: 2 }, { tegn: 'b', heightMm: 10, diffMm: 2.5 }, { tegn: 'g', heightMm: 10, diffMm: 6 },
    ]))
  })

  it('the second line\'s own position is not read as a baseline error', () => {
    // Line 0 at offset 0, line 1 at offset 30 mm; g sits 4 mm lower than the others on both.
    const bokst = [
      b('a', 0, 't:0'), b('b', 0, 't:0'), b('g', 4, 't:0'),
      b('a', 30, 't:1'), b('b', 30, 't:1'), b('g', 34, 't:1'),
    ]
    const r = kalibreringPerLinje(bokst)
    expect(r.perLinje).toBe(true)
    expect(r.rader).toEqual([
      { tegn: 'a', heightMm: 10, diffMm: 0 }, { tegn: 'b', heightMm: 10, diffMm: 0 }, { tegn: 'g', heightMm: 10, diffMm: 4 },
    ])
    expect(r.advarselTegn.has('g')).toBe(true)
    // The old per-font median would have given a, b a 15 mm «error».
    const gammel = trekkFraFellesForskyvning([
      { tegn: 'a', heightMm: 10, diffMm: 15 }, { tegn: 'b', heightMm: 10, diffMm: 15 }, { tegn: 'g', heightMm: 10, diffMm: 19 },
    ])
    expect(gammel.rader[2].diffMm).toBe(4)
  })

  it('a letter alone on its line is left out; no usable line gives null', () => {
    const r = kalibreringPerLinje([b('a', 5, 't:0'), b('b', 9, 't:1')])
    expect(r.rader).toEqual([])
    expect(r.fellesForskyvningMm).toBeNull()
  })
})
