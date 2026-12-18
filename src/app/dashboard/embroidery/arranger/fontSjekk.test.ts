import { describe, it, expect } from 'vitest'
import { sjekkFonter, PAAKREVDE_TEGN } from './fontSjekk'
import type { Embroidery, EmbroideryBundle, EmbroiderySize } from './types'

const bundle = (id: string, navn: string, kategorier = ['font']): EmbroideryBundle => ({
  id, created_at: '', data: { navn, kategorier, coverImage: '', customImage: '', useCustomImage: false },
})

let n = 0
function rad(bundleId: string, navn: string, sizes: Array<Partial<EmbroiderySize> & { pesFilename: string }>): Embroidery {
  return {
    id: `e${++n}`, created_at: '',
    data: {
      navn, bundleId, coverImage: '', bmpPreview: '', customImage: '', useCustomImage: false,
      sizes: sizes.map((s, i) => ({ id: `s${i}`, sizeLabel: '', pesUrl: '', widthMm: 10, heightMm: 12, ...s })),
    },
  }
}

// A complete font in Seraphine's file name style (size before the character), one row per character with two sizes.
function komplettFont(bundleId: string): Embroidery[] {
  return PAAKREVDE_TEGN.map(t => {
    const navn = /[A-ZÆØÅ]/.test(t) ? `Upper_${t}` : /[a-zæøå]/.test(t) ? `lower_${t}` : /\d/.test(t) ? `Number_${t}` : null
    return navn
      ? rad(bundleId, t, [{ pesFilename: `SCFont_2inch_${navn}.pes` }, { pesFilename: `SCFont_3inch_${navn}.pes` }])
      : rad(bundleId, t, [{ pesFilename: `${t}.pes`, sizeLabel: '2"' }, { pesFilename: `${t}.pes`, sizeLabel: '3"' }])
  })
}

describe('sjekkFonter', () => {
  it('only checks bundles with category Font', () => {
    const r = sjekkFonter([], [bundle('b1', 'Blomster', ['Blomster']), bundle('b2', 'Font A')])
    expect(r.map(x => x.navn)).toEqual(['Font A'])
  })

  it('a complete font is green, and the sample is laid out in every size', () => {
    const r = sjekkFonter(komplettFont('b'), [bundle('b', 'Hel')])[0]
    expect(r.storrelser.map(s => s.tomme)).toEqual(['2', '3'])
    for (const s of r.storrelser) {
      expect(s.mangler).toEqual([])
      expect(s.prove.ok).toBe(true)
    }
    expect(r.status).toBe('gronn')
  })

  it('reports missing characters, unreadable names, files without size and duplicates as yellow', () => {
    const rader = komplettFont('b').filter(e => e.data.navn !== 'Ø' && e.data.navn !== 'ø')
    rader.push(rad('b', 'Rosett', [{ pesFilename: 'SCFont_2inch_Rosett.pes' }]))
    rader.push(rad('b', 'A', [{ pesFilename: 'SCFont_2inch_Upper_A.pes' }]))
    rader.push(rad('b', 'Q', [{ pesFilename: 'SCFont_Upper_Q.pes', sizeLabel: 'Medium' }]))
    const r = sjekkFonter(rader, [bundle('b', 'Halv')])[0]
    expect(r.status).toBe('gul')
    const s2 = r.storrelser.find(s => s.tomme === '2')!
    expect(s2.mangler).toEqual(['Ø', 'ø'])
    expect(s2.prove.ok).toBe(false)
    expect(s2.prove.melding).toContain('«Ø»')
    expect(s2.duplikater.map(d => d.tegn)).toEqual(['A'])
    expect(r.uleselige).toEqual(['Rosett'])
    expect(r.utenTomme.some(t => t.startsWith('«Q»'))).toBe(true)
  })

  it('a character with a file in one size only is listed with the size it lacks', () => {
    const rader = komplettFont('b')
    const z = rader.find(e => e.data.navn === 'z')!
    z.data.sizes = z.data.sizes.slice(0, 1)
    const r = sjekkFonter(rader, [bundle('b', 'Font')])[0]
    expect(r.ikkeIAlleStorrelser).toEqual([{ tegn: 'z', mangler: ['3'] }])
  })

  it('a character file without measured size is reported and not laid out', () => {
    const rader = komplettFont('b')
    rader.find(e => e.data.navn === 'k')!.data.sizes.forEach(s => { delete s.widthMm; delete s.heightMm })
    const s = sjekkFonter(rader, [bundle('b', 'Font')])[0].storrelser[0]
    expect(s.utenMaal).toEqual(['k'])
    expect(s.tegn).not.toContain('k')
  })

  it('a font where no file has an inch size is red', () => {
    const rader = [rad('b', 'A', [{ pesFilename: 'A.pes', sizeLabel: 'Small' }]), rad('b', 'B', [{ pesFilename: 'B.pes', sizeLabel: 'Small' }])]
    const r = sjekkFonter(rader, [bundle('b', 'Uten tommer')])[0]
    expect(r.status).toBe('rod')
  })

  it('a font where nothing is measured is red', () => {
    const rader = komplettFont('b')
    for (const e of rader) for (const s of e.data.sizes) { delete s.widthMm; delete s.heightMm }
    expect(sjekkFonter(rader, [bundle('b', 'Umålt')])[0].status).toBe('rod')
  })

  it('red fonts come first, then yellow, then green', () => {
    const rader = [
      ...komplettFont('g'),
      rad('r', 'A', [{ pesFilename: 'A.pes', sizeLabel: 'Small' }]),
      rad('y', 'A', [{ pesFilename: 'SCFont_2inch_Upper_A.pes' }]),
    ]
    const r = sjekkFonter(rader, [bundle('g', 'Grønn'), bundle('r', 'Rød'), bundle('y', 'Gul')])
    expect(r.map(x => x.status)).toEqual(['rod', 'gul', 'gronn'])
  })
})
