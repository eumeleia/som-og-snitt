import { describe, it, expect } from 'vitest'
import { ANTALL_EKSEMPLER, MAKS_PES_FILER_LOSE, beskrivTegn, sjekkBatch, sjekkOpplasting } from './bundleSjekk'

const typer = (s: { tegn: { type: string }[] }) => s.tegn.map(t => t.type)

describe('sjekkBatch', () => {
  it('flags a font pack by its alphabet and size folders', () => {
    const stier = ['Script Font/SIZES 2.5/CAPITAL/A.PES', 'Script Font/SIZES 2.5/SMALL/A.PES', 'Script Font/Size 1.5 and 2/NUMBERS/1.PES']
    const s = sjekkBatch({ pesStier: stier, bxAntall: 0 })
    expect(s.erBundle).toBe(true)
    expect(s.tegn).toContainEqual({ type: 'mapper', mapper: ['SIZES 2.5', 'CAPITAL', 'SMALL', 'Size 1.5 and 2', 'NUMBERS'] })
    expect(s.motivnavn).toEqual(['A (stor)', 'a (liten)', '1'])
  })

  it('flags the other alphabet folder names, whatever the case', () => {
    for (const mappe of ['Uppercase', 'lowercase', 'TALL', 'Capitals', 'Number']) {
      expect(sjekkBatch({ pesStier: [`Font/${mappe}/A.pes`], bxAntall: 0 }).tegn).toEqual([{ type: 'mapper', mapper: [mappe] }])
    }
  })

  it('flags BX files', () => {
    const s = sjekkBatch({ pesStier: ['Rose_small.pes', 'Rose_medium.pes'], bxAntall: 3 })
    expect(s.erBundle).toBe(true)
    expect(s.tegn).toEqual([{ type: 'bx', antall: 3 }])
  })

  it('flags more than 12 PES files, even of one motif', () => {
    const stier = (n: number) => Array.from({ length: n }, (_, i) => `Rose/Rose_${i + 1}x${i + 1}in.pes`)
    expect(sjekkBatch({ pesStier: stier(MAKS_PES_FILER_LOSE), bxAntall: 0 }).erBundle).toBe(false)
    const s = sjekkBatch({ pesStier: stier(MAKS_PES_FILER_LOSE + 1), bxAntall: 0 })
    expect(typer(s)).toEqual(['mange-filer'])
    expect(s.motivnavn).toEqual(['Rose'])
  })

  it('flags 5 or more motif names', () => {
    expect(sjekkBatch({ pesStier: ['Hare.pes', 'Rev.pes', 'Ugle.pes', 'Mus.pes'], bxAntall: 0 }).erBundle).toBe(false)
    const s = sjekkBatch({ pesStier: ['Hare.pes', 'Rev.pes', 'Ugle.pes', 'Mus.pes', 'Elg.pes'], bxAntall: 0 })
    expect(s.tegn).toEqual([{ type: 'mange-motiver', antall: 5 }])
  })

  it('lets one motif in 3 sizes through without a warning', () => {
    for (const stier of [
      ['Rose_small.pes', 'Rose_medium.pes', 'Rose_large.pes'],
      ['Rose/Rose_Small.PES', 'Rose/Rose_Medium.PES', 'Rose/Rose_Large.PES'],
      ['Rose_4x4.pes', 'Rose_5x7.pes', 'Rose_6x10.pes'],
    ]) {
      const s = sjekkBatch({ pesStier: stier, bxAntall: 0 })
      expect(s).toMatchObject({ erBundle: false, tegn: [], filer: 3 })
    }
  })
})

describe('sjekkOpplasting', () => {
  it('sums the batches and flags the upload if any batch is a bundle', () => {
    const font = Array.from({ length: 26 }, (_, i) => `Font/SIZES 2.5/CAPITAL/${String.fromCharCode(65 + i)}.PES`)
    const s = sjekkOpplasting([
      { pesStier: ['Rose_small.pes', 'Rose_large.pes'], bxAntall: 0 },
      { pesStier: font, bxAntall: 2 },
    ])
    expect(s.erBundle).toBe(true)
    expect(s.filer).toBe(28)
    expect(s.motiver).toBe(27)
    expect(s.eksempler).toHaveLength(ANTALL_EKSEMPLER)
    expect(typer(s)).toEqual(['bx', 'mapper', 'mange-filer', 'mange-motiver'])
    expect(s.tegn.map(beskrivTegn)).toEqual([
      '2 BX-filer (fontmetrikk)',
      'alfabetmapper: SIZES 2.5, CAPITAL',
      '26 PES-filer i én batch (mer enn 12)',
      'filene har 26 ulike motivnavn (5 eller flere)',
    ])
  })

  it('does not flag an upload of single motifs', () => {
    expect(sjekkOpplasting([{ pesStier: ['Rose_small.pes', 'Rose_large.pes'], bxAntall: 0 }]).erBundle).toBe(false)
  })
})
