import { describe, it, expect } from 'vitest'
import { compareFabric, gramsPer100m, type FabricMember } from './fabric'

const m = (fibers: [string, number][], meterage_m: number, skein_weight_g: number, strands = 1): FabricMember => ({
  yarn: { fibers: fibers.map(([fiber, percent]) => ({ fiber, percent })), meterage_m, skein_weight_g }, strands,
})
// Catalogue values, Glitterbluse mini (18 m/10 cm).
const TILIA = m([['kid mohair', 70], ['silke', 30]], 210, 25)
const PAIA = m([['viskose', 67], ['polyester', 33]], 245, 25)
const PUNO = m([['baby alpakka', 68], ['ekstrafin merinoull', 10], ['polyamid', 22]], 110, 50)
const KID_SILK = m([['mohair', 75], ['silke', 25]], 210, 25)
const MERINO = m([['merinoull', 100]], 105, 50)
const COTTON = m([['bomull', 100]], 100, 50)

describe('gramsPer100m', () => {
  it('adds the strands, and equals the combined meterage of a pair', () => {
    expect(gramsPer100m([TILIA, PAIA])!).toBeCloseTo(11.905 + 10.204, 2)
    // 200 and 800 m/100 g together: 160 m/100 g, i.e. 62.5 g per 100 m.
    expect(gramsPer100m([m([['ull', 100]], 200, 100), m([['ull', 100]], 800, 100)])).toBeCloseTo(62.5, 5)
    expect(gramsPer100m([m([['ull', 100]], 100, 50, 2)])).toBe(100)
    expect(gramsPer100m([{ yarn: { fibers: [], meterage_m: null, skein_weight_g: 50 }, strands: 1 }])).toBeNull()
  })
})

describe('compareFabric', () => {
  it('Puno alone for Tilia + Paia: about twice as heavy, without halo and sheen', () => {
    const c = compareFabric([TILIA, PAIA], [PUNO])
    expect(c.weightRatio).toBeCloseTo(2.06, 2)
    expect(c.notes).toEqual(['ca. 2,1× tyngre stoff, kan henge og dra mer', 'uten mohairglorie', 'uten glans'])
  })

  it('says nothing when the swap keeps weight and character', () => {
    expect(compareFabric([TILIA, PAIA], [KID_SILK, PAIA]).notes).toEqual([])
  })

  it('names a moderate difference in percent, and the drop in elasticity from wool to cotton', () => {
    const c = compareFabric([MERINO], [COTTON])
    expect(c.notes).toEqual(['faller mer og er mindre elastisk, vrangbord kan bli slappe'])
    expect(compareFabric([MERINO], [m([['merinoull', 100]], 80, 50)]).notes).toEqual(['ca. 31 % tyngre stoff'])
    expect(compareFabric([MERINO], [m([['merinoull', 100]], 140, 50)]).notes).toEqual(['ca. 25 % lettere stoff'])
  })

  it('names glitter apart from sheen: metallic thread or a glitter name, whatever the share', () => {
    const metallic = m([['ull', 95], ['metallisk polyester', 5]], 105, 50)
    expect(compareFabric([MERINO], [metallic]).notes).toEqual(['med glitter/effekt'])
    const bling: FabricMember = { yarn: { name: 'Bling', fibers: [{ fiber: 'polyester', percent: 100 }], meterage_m: 105, skein_weight_g: 50 }, strands: 1 }
    expect(compareFabric([MERINO], [bling]).notes).toEqual(['med glitter/effekt'])
  })
  it('double silk mohair for Tilia + metallic Paia: same weight and shine, but without the glitter', () => {
    const paiaMetallic = m([['viskose', 67], ['metallisk polyester', 33]], 245, 25)
    expect(compareFabric([TILIA, paiaMetallic], [KID_SILK, KID_SILK]).notes).toEqual(['uten glitter/effekt'])
    expect(compareFabric([TILIA, paiaMetallic], [KID_SILK, paiaMetallic]).notes).toEqual([])
  })
})
