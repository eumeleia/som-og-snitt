import { describe, it, expect } from 'vitest'
import { normalizeYarn, type YarnRow } from './yarns'
import type { RawCombo, RawSwatch } from './yarn-alternatives'
import {
  factDiffs, formatPair, pairAlternatives, pairGauge, pairGaugeWithSource, parsePair, patternAltsForColour, recipeHitsForYarn, recipesForGauge, threadSwaps,
  recipesForPair, recipesForYarn, recipeYarnSummary, type YarnContext, type YarnRecipe,
} from './yarn-recipes'

const yarn = (id: string, name: string, data: Record<string, unknown> = {}, extra: Partial<YarnRow> = {}): YarnRow => ({
  ...normalizeYarn({
    brand: 'Garn', name, fibers: [{ fiber: 'merinoull', percent: 100 }], skein_weight_g: 50, meterage_m: 110,
    gauge_stitches_min: 22, gauge_stitches_max: 22, needle_mm_min: 4, needle_mm_max: 4, ...data,
  }),
  id, aliases: [], has_plastic: false, status: 'approved', approved_at: null, created_at: '', updated_at: '', ...extra,
})
const MERINO = yarn('merino', 'Merino')
const MERINO2 = yarn('merino2', 'Merino To', { gauge_stitches_min: 21, gauge_stitches_max: 23, meterage_m: 105 })
const FAR = yarn('far', 'Tykk Merino', { gauge_stitches_min: 14, gauge_stitches_max: 14 })
const COTTON = yarn('cotton', 'Bomull', { fibers: [{ fiber: 'bomull', percent: 100 }] })
const PLASTIC = yarn('plastic', 'Sokkegarn', { fibers: [{ fiber: 'ull', percent: 75 }, { fiber: 'polyamid', percent: 25 }] }, { has_plastic: true })
const GONE = yarn('gone', 'Utgått Merino', { discontinued: true })
const MOHAIR = yarn('mohair', 'Silk Mohair', { fibers: [{ fiber: 'mohair', percent: 70 }, { fiber: 'silke', percent: 30 }], gauge_stitches_min: 18, gauge_stitches_max: 26 })
const ALPACA = yarn('alpaca', 'Alpakka', { fibers: [{ fiber: 'alpakka', percent: 100 }] })
const THICK = yarn('thick', 'Tykk Alpakka', { fibers: [{ fiber: 'alpakka', percent: 100 }], gauge_stitches_min: 16, gauge_stitches_max: 17 })
const YARNS = [MERINO, MERINO2, FAR, COTTON, PLASTIC, GONE, MOHAIR, ALPACA, THICK]

const ctx = (combos: RawCombo[] = [], swatches: RawSwatch[] = []): YarnContext => ({ catalogue: new Map(YARNS.map(y => [y.id, y])), combos, swatches })

let n = 0
function recipe(title: string, lines: { yarn_id: string | null; group?: number; strands?: number; fiber?: string }[], over: Partial<YarnRecipe> = {}): YarnRecipe {
  const id = `r${++n}`
  return {
    id, title, is_collection: false, gauge_stitches_10cm: 22,
    strikk_yarn_line: lines.map((l, i) => ({ id: `${id}-l${i}`, position: i, color_group: l.group ?? 0, yarn_id: l.yarn_id, strands: l.strands ?? 1, fiber: l.fiber ?? null, yarn_name: 'Navn', brand: null })),
    strikk_yarn_alternative: [],
    ...over,
  }
}

describe('recipeHitsForYarn', () => {
  it('finds the recipe yarn, the recipe\'s own alternative and catalogue yarns, most trusted first', () => {
    const uses = recipe('Bruker', [{ yarn_id: 'merino' }])
    const named = recipe('Nevner', [{ yarn_id: 'cotton' }])
    named.strikk_yarn_alternative = [{ yarn_line_id: named.strikk_yarn_line[0].id, color_group: 0, yarn_id: 'merino2', source: 'pattern' }]
    const same = recipe('Samme fasthet', [{ yarn_id: 'merino' }])
    expect(recipeHitsForYarn(uses, 'merino', ctx()).map(h => h.source)).toEqual(['recommended'])
    expect(recipeHitsForYarn(named, 'merino2', ctx()).map(h => h.source)).toEqual(['pattern'])
    expect(recipeHitsForYarn(same, 'merino2', ctx()).map(h => [h.source, h.instead])).toEqual([['same_gauge', ['Garn Merino']]])
  })

  it('takes catalogue yarns only within one stitch per 10 cm and with the same main fibre', () => {
    expect(recipeHitsForYarn(recipe('22', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 24 }), 'merino2', ctx()).map(h => h.source)).toEqual(['same_gauge'])
    expect(recipeHitsForYarn(recipe('25', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 25 }), 'merino2', ctx())).toEqual([])
    expect(recipeHitsForYarn(recipe('Tykk', [{ yarn_id: 'merino' }]), 'far', ctx())).toEqual([])
    expect(recipeHitsForYarn(recipe('Fiber', [{ yarn_id: 'merino' }]), 'cotton', ctx())).toEqual([])
    // The pattern's own fibre counts when its yarn is not in the catalogue; unknown fibre gives nothing.
    expect(recipeHitsForYarn(recipe('Ukjent garn', [{ yarn_id: null, fiber: '100% merino' }]), 'merino', ctx()).map(h => h.source)).toEqual(['same_gauge'])
    expect(recipeHitsForYarn(recipe('Ukjent fiber', [{ yarn_id: null }]), 'merino', ctx())).toEqual([])
    expect(recipeHitsForYarn(recipe('Ingen fasthet', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: null }), 'merino2', ctx())).toEqual([])
  })

  it('never offers a discontinued yarn as an alternative, only as the recipe yarn', () => {
    const r = recipe('Merino', [{ yarn_id: 'merino' }])
    r.strikk_yarn_alternative = [{ yarn_line_id: null, color_group: 0, yarn_id: 'gone', source: 'pattern' }]
    expect(recipeHitsForYarn(r, 'gone', ctx())).toEqual([])
  })

  it('keeps a yarn with more than 50 % plastic as the recipe\'s own yarn, but never suggests it', () => {
    const synth = yarn('synth', 'Akrylgarn', { fibers: [{ fiber: 'ull', percent: 30 }, { fiber: 'akryl', percent: 70 }] }, { has_plastic: true })
    const c: YarnContext = { ...ctx(), catalogue: new Map([...YARNS, synth].map(y => [y.id, y])) }
    expect(recipeHitsForYarn(recipe('Bruker', [{ yarn_id: 'synth' }]), 'synth', c).map(h => h.source)).toEqual(['recommended'])
    const named = recipe('Nevner', [{ yarn_id: 'merino' }])
    named.strikk_yarn_alternative = [{ yarn_line_id: named.strikk_yarn_line[0].id, color_group: 0, yarn_id: 'synth', source: 'pattern' }]
    expect(recipeHitsForYarn(named, 'synth', c)).toEqual([])
  })

  it('offers a yarn with up to 50 % plastic like any other yarn', () => {
    const r = recipe('Sokker', [{ yarn_id: 'merino' }])
    r.strikk_yarn_alternative = [{ yarn_line_id: null, color_group: 0, yarn_id: 'plastic', source: 'pattern' }]
    expect(recipeHitsForYarn(r, 'plastic', ctx()).map(h => h.source)).toEqual(['pattern'])
    expect(recipeHitsForYarn(recipe('Sokker', [{ yarn_id: 'plastic' }]), 'plastic', ctx()).map(h => h.source)).toEqual(['recommended'])
  })

  it('counts own swatches and combinations at the recipe gauge, and names the yarns a combination needs', () => {
    const swatch: RawSwatch = { gauge_stitches_10cm: 22.5, gauge_rows_10cm: null, needle_mm: 4, notes: null, members: [{ yarn_id: 'alpaca', strands: 1 }] }
    const combo: RawCombo = { source: 'skaberglaede', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 21, gauge_rows_10cm: null, needle_mm: 4.5, note: null, members: [{ yarn_id: 'alpaca', strands: 1 }, { yarn_id: 'mohair', strands: 1 }] }
    const withPlastic: RawCombo = { ...combo, source: 'drops', members: [{ yarn_id: 'alpaca', strands: 1 }, { yarn_id: 'plastic', strands: 1 }] }
    const hits = recipeHitsForYarn(recipe('Genser', [{ yarn_id: 'merino' }]), 'alpaca', ctx([combo, withPlastic], [swatch]))
    expect(hits.map(h => [h.source, h.with])).toEqual([['own_swatch', []], ['skaberglaede', ['Garn Silk Mohair']], ['drops', ['Garn Sokkegarn']]])
  })

  it('marks a colour knitted with a carry-along yarn, and lets one yarn replace the pair', () => {
    const pair = recipe('Par', [{ yarn_id: 'alpaca' }, { yarn_id: 'mohair' }], { gauge_stitches_10cm: 17 })
    const hits = recipeHitsForYarn(pair, 'thick', ctx())
    expect(hits).toEqual([{ source: 'same_gauge', colorGroup: 0, heldTogether: true, instead: ['Garn Alpakka', 'Garn Silk Mohair'], with: [] }])
  })

  it('leaves collections out', () => {
    expect(recipeHitsForYarn(recipe('Katalog', [{ yarn_id: 'merino' }], { is_collection: true }), 'merino', ctx())).toEqual([])
  })
})

describe('recipesForYarn', () => {
  it('sorts by trust, then title', () => {
    const a = recipe('B samme', [{ yarn_id: 'merino2' }])
    const b = recipe('A samme', [{ yarn_id: 'merino2' }])
    const c = recipe('Z bruker', [{ yarn_id: 'merino' }])
    expect(recipesForYarn([a, b, c], 'merino', ctx()).map(r => [r.recipe.title, r.best.source])).toEqual([
      ['Z bruker', 'recommended'], ['A samme', 'same_gauge'], ['B samme', 'same_gauge'],
    ])
  })
})

describe('pairs', () => {
  const combo: RawCombo = { source: 'skaberglaede', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 17, gauge_rows_10cm: null, needle_mm: 5, note: null, members: [{ yarn_id: 'mohair', strands: 1 }, { yarn_id: 'alpaca', strands: 1 }] }
  const other: RawCombo = { ...combo, gauge_stitches_10cm: 16.5, members: [{ yarn_id: 'merino', strands: 2 }] }

  it('reads and writes the pair in the link', () => {
    expect(parsePair('alpaca,mohairx2')).toEqual([{ yarnId: 'alpaca', strands: 1 }, { yarnId: 'mohair', strands: 2 }])
    expect(formatPair(parsePair('alpaca,mohairx2'))).toBe('alpaca,mohairx2')
    expect(parsePair(null)).toEqual([])
  })

  it('finds the pair gauge in the combination tables, in any member order, or nothing', () => {
    expect(pairGauge(parsePair('alpaca,mohair'), [combo], [])).toBe(17)
    expect(pairGauge(parsePair('alpaca,mohairx2'), [combo], [])).toBeNull()
  })

  it('gives other thread combinations and single yarns at the pair gauge, without the pair itself', () => {
    const res = pairAlternatives({ members: parsePair('alpaca,mohair'), gauge: 17, catalogue: YARNS, combos: [combo, other], swatches: [] })
    expect(res.combinations.map(a => a.members.map(m => `${m.yarn.id}x${m.strands}`).join('+'))).toEqual(['merinox2'])
    expect(res.singles.map(a => a.members[0].yarn.id)).toEqual(['thick'])
  })
})

describe('factDiffs', () => {
  it('marks the fields that differ, and not the ones unknown on either side', () => {
    expect([...factDiffs(MERINO, MERINO2)].sort()).toEqual(['gauge', 'meterage'])
    expect([...factDiffs(MERINO, COTTON)]).toEqual(['fibre'])
    const unknown = yarn('u', 'Ukjent', { meterage_m: null, fibers: [] })
    expect([...factDiffs(MERINO, unknown)]).toEqual([])
  })
})

describe('recipesForPair', () => {
  const PAIR = [{ yarnId: 'alpaca', strands: 1 }, { yarnId: 'mohair', strands: 1 }]

  it('finds a colour knitted with exactly the pair, in any order, as the original yarn', () => {
    const r = recipe('Par', [{ yarn_id: 'mohair' }, { yarn_id: 'alpaca' }], { gauge_stitches_10cm: 17 })
    expect(recipesForPair([r], PAIR, ctx(), null).map(x => [x.recipe.title, x.best.source, x.best.instead])).toEqual([['Par', 'recommended', []]])
  })

  it('counts a pair the pattern names as alternative for the lines, but not a different number of strands', () => {
    const r = recipe('Nevner', [{ yarn_id: 'thick' }, { yarn_id: 'mohair' }], { gauge_stitches_10cm: 17 })
    r.strikk_yarn_alternative = [{ yarn_line_id: r.strikk_yarn_line[0].id, color_group: 0, yarn_id: 'alpaca', source: 'pattern' }]
    expect(recipesForPair([r], PAIR, ctx(), null).map(x => x.best.source)).toEqual(['pattern'])
    const doubled = recipe('Dobbel', [{ yarn_id: 'alpaca', strands: 2 }, { yarn_id: 'mohair' }], { gauge_stitches_10cm: 17 })
    expect(recipesForPair([doubled], PAIR, ctx(), null)).toEqual([])
  })

  it('with a known gauge, takes colours within one stitch and with tråd 1\'s main fibre, labelled with where the gauge came from', () => {
    const single = recipe('Enkelt', [{ yarn_id: 'thick' }], { gauge_stitches_10cm: 16 })
    const far = recipe('Langt unna', [{ yarn_id: 'thick' }], { gauge_stitches_10cm: 22 })
    const wool = recipe('Ull', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 17 })
    const g = { value: 17, source: 'skaberglaede' as const }
    expect(recipesForPair([single, far, wool], PAIR, ctx(), g).map(x => [x.recipe.title, x.best.source, x.best.instead])).toEqual([
      ['Enkelt', 'skaberglaede', ['Garn Tykk Alpakka']],
    ])
    expect(recipesForPair([single], PAIR, ctx(), null)).toEqual([])
  })

  it('offers nothing from a discontinued yarn except where the recipe already uses it', () => {
    const own = recipe('Bruker', [{ yarn_id: 'gone' }, { yarn_id: 'mohair' }], { gauge_stitches_10cm: 22 })
    const other = recipe('Annen', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 22 })
    const pair = [{ yarnId: 'gone', strands: 1 }, { yarnId: 'mohair', strands: 1 }]
    expect(recipesForPair([own, other], pair, ctx(), { value: 22, source: 'same_gauge' }).map(x => x.recipe.title)).toEqual(['Bruker'])
  })

  it('tells where the pair\'s gauge came from: own swatch before the combination tables', () => {
    const combo: RawCombo = { source: 'drops', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 18, gauge_rows_10cm: null, needle_mm: null, note: null, members: [{ yarn_id: 'mohair', strands: 1 }, { yarn_id: 'alpaca', strands: 1 }] }
    const swatch: RawSwatch = { gauge_stitches_10cm: 17, gauge_rows_10cm: null, needle_mm: 5, notes: null, members: [{ yarn_id: 'alpaca', strands: 1 }, { yarn_id: 'mohair', strands: 1 }] }
    expect(pairGaugeWithSource(PAIR, [combo], [])).toEqual({ value: 18, source: 'drops' })
    expect(pairGaugeWithSource(PAIR, [combo], [swatch])).toEqual({ value: 17, source: 'own_swatch' })
    expect(pairGaugeWithSource(PAIR, [], [])).toBeNull()
  })
})

describe('recipesForGauge', () => {
  it('puts recipes at the gauge first and those within one stitch after, skipping collections and unknown gauge', () => {
    const at = recipe('B på', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 22 })
    const at2 = recipe('A på', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: '21' })
    const near = recipe('Nær', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 23 })
    const far = recipe('Langt', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 25 })
    const none = recipe('Ingen', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: null })
    const coll = recipe('Samling', [{ yarn_id: 'merino' }], { gauge_stitches_10cm: 22, is_collection: true })
    expect(recipesForGauge([at, at2, near, far, none, coll], { min: 21, max: 22 }).map(x => [x.recipe.title, x.group])).toEqual([
      ['A på', 'equal'], ['B på', 'equal'], ['Nær', 'near'],
    ])
  })

  it('summarises the yarns per colour', () => {
    const r = recipe('To farger', [{ yarn_id: 'alpaca' }, { yarn_id: 'mohair' }, { yarn_id: 'merino', group: 1, strands: 2 }])
    expect(recipeYarnSummary(r, ctx().catalogue)).toBe('Garn Alpakka + Garn Silk Mohair · Garn Merino (2 tråder)')
    const sameYarn = recipe('Tre farger', [{ yarn_id: 'merino' }, { yarn_id: 'merino', group: 1 }, { yarn_id: 'cotton', group: 2 }])
    expect(recipeYarnSummary(sameYarn, ctx().catalogue)).toBe('Garn Merino · Garn Bomull')
  })
})

describe('threadSwaps and the pattern\'s own alternatives for a colour', () => {
  const y2 = (id: string, fibers: [string, number][], meterage_m: number, skein_weight_g: number, g: [number | null, number | null], extra: Partial<YarnRow> = {}) =>
    yarn(id, id, { fibers: fibers.map(([fiber, percent]) => ({ fiber, percent })), meterage_m, skein_weight_g, gauge_stitches_min: g[0], gauge_stitches_max: g[1] }, extra)
  const TILIA = y2('tilia', [['kid mohair', 70], ['silke', 30]], 210, 25, [24, 32])
  const PAIA = y2('paia', [['viskose', 67], ['metallisk polyester', 33]], 245, 25, [33, 40])
  const FRIENDLY = y2('friendly', [['kid mohair', 70], ['silke', 30]], 210, 25, [32, 32])
  const KIDSILK = y2('kidsilk', [['mohair', 75], ['silke', 25]], 210, 25, [23, 23])
  const GLITTER = y2('glitter', [['viskose', 44], ['polyamid', 34], ['metallisk polyester', 22]], 500, 50, [null, null])
  const CHARMING = y2('charming', [['viskose', 70], ['polyamid', 30]], 450, 50, [null, null])
  const SUNDAY = y2('sunday', [['merinoull', 100]], 235, 50, [28, 28])
  const CAT = [TILIA, PAIA, FRIENDLY, KIDSILK, GLITTER, CHARMING, SUNDAY]
  const PAIR = [{ yarnId: 'tilia', strands: 1 }, { yarnId: 'paia', strands: 1 }]

  it('swaps one or both threads with yarns of the same main fibre, nearest the original first', () => {
    const swaps = threadSwaps({ members: PAIR, catalogue: CAT, owned: new Map([['kidsilk', 14]]) })
    const names = swaps.map(s => s.members.map(m => m.yarn.id).join('+'))
    expect(names).toContain('friendly+glitter')
    expect(names).toContain('kidsilk+paia')
    // Same weight, halo and glitter: no notes; ahead of the swaps that lose the glitter.
    const fg = swaps.find(s => s.members.map(m => m.yarn.id).join('+') === 'friendly+glitter')!
    expect(fg.fabric.notes).toEqual([])
    expect(fg.fabric.weightRatio).toBeCloseTo(21.9 / 22.1, 1)
    expect(names.indexOf('tilia+charming')).toBeGreaterThan(names.indexOf('friendly+glitter'))
    expect(swaps.find(s => s.members.map(m => m.yarn.id).join('+') === 'tilia+charming')!.fabric.notes).toEqual(['uten glitter/effekt'])
    // Sunday is wool: not a swap for viscose Paia unless the pattern names it.
    expect(names.some(n => n.includes('sunday'))).toBe(false)
    expect(swaps.length).toBeLessThanOrEqual(10)
  })

  it('lets the stash decide between swaps within 5 % of the same weight', () => {
    const many = Array.from({ length: 12 }, (_, i) => y2(`mo${i}`, [['kid mohair', 70], ['silke', 30]], 210, 25, [24, 32]))
    const swaps = threadSwaps({ members: PAIR, catalogue: [...CAT, ...many], owned: new Map([['friendly', 2], ['glitter', 1]]) })
    expect(swaps[0].members.map(m => m.yarn.id)).toEqual(['friendly', 'glitter'])
    // The pattern's own swap is kept even when it is not among the ten nearest.
    const withPattern = threadSwaps({ members: PAIR, catalogue: [...CAT, ...many], perThread: [{ index: 1, yarnId: 'sunday' }] })
    expect(withPattern.length).toBe(11)
    expect(withPattern.at(-1)?.members.map(m => m.yarn.id)).toEqual(['tilia', 'sunday'])
  })

  it('takes what the pattern names for one thread as a swap of that thread, labelled as the pattern\'s', () => {
    const swaps = threadSwaps({ members: PAIR, catalogue: CAT, perThread: [{ index: 1, yarnId: 'sunday' }] })
    const s = swaps.find(x => x.members.map(m => m.yarn.id).join('+') === 'tilia+sunday')
    expect(s?.swaps).toEqual([{ index: 1, from: PAIA, to: SUNDAY, source: 'pattern' }])
  })

  it('splits the pattern\'s alternatives into the whole colour (with strands) and one thread', () => {
    const r = recipe('Glitterbluse', [{ yarn_id: 'tilia' }, { yarn_id: 'paia' }], { gauge_stitches_10cm: 18 })
    r.strikk_yarn_alternative = [
      { yarn_line_id: r.strikk_yarn_line[1].id, color_group: 0, yarn_id: 'sunday', source: 'pattern' },
      { yarn_line_id: null, color_group: 0, yarn_id: 'kidsilk', source: 'pattern', strands: 2 },
      { yarn_line_id: null, color_group: 0, yarn_id: 'charming', source: 'app' },
    ]
    expect(patternAltsForColour(r, 0)).toEqual({ whole: [{ yarnId: 'kidsilk', strands: 2 }], perThread: [{ index: 1, yarnId: 'sunday' }] })
    const res = pairAlternatives({ members: PAIR, gauge: 18, catalogue: CAT, combos: [], swatches: [], patternAlternatives: [{ yarnId: 'kidsilk', strands: 2 }] })
    expect(res.combinations.map(a => [a.source, a.members.map(m => `${m.yarn.id}x${m.strands}`)])).toEqual([['pattern', ['kidsilkx2']]])
  })

  describe('thread_swap recipe hits', () => {
    const catCtx = (): YarnContext => ({ catalogue: new Map(CAT.map(y => [y.id, y])), combos: [], swatches: [] })
    const glitterbluse = recipe('Glitterbluse mini', [{ yarn_id: 'tilia' }, { yarn_id: 'paia' }], { gauge_stitches_10cm: 18 })

    it('finds a single given yarn as a candidate for one thread, the other thread kept, with the fabric effect', () => {
      const hits = recipeHitsForYarn(glitterbluse, 'glitter', catCtx())
      const hit = hits.find(h => h.source === 'thread_swap')!
      expect(hit.swap?.changed).toEqual([{ from: PAIA, to: GLITTER, source: 'same_metres' }])
      expect(hit.swap?.unchanged).toEqual([TILIA])
      expect(hit.swap?.fabric.notes).toEqual([])
    })

    it('finds a pair where both given yarns are candidates for different threads', () => {
      const hits = recipesForPair([glitterbluse], [{ yarnId: 'friendly', strands: 1 }, { yarnId: 'glitter', strands: 1 }], catCtx(), null)
      expect(hits.map(h => h.best.source)).toEqual(['thread_swap'])
      expect(hits[0].best.swap?.changed.map(c => c.to.id).sort()).toEqual(['friendly', 'glitter'])
      expect(hits[0].best.swap?.unchanged).toEqual([])
    })

    it('never lets two given yarns claim the same thread', () => {
      // Both friendly and kidsilk only match tilia's slot (mohair, gauge near 24-32): no valid
      // assignment exists, so there is no hit at all for this pair.
      const hits = recipesForPair([glitterbluse], [{ yarnId: 'friendly', strands: 1 }, { yarnId: 'kidsilk', strands: 1 }], catCtx(), null)
      expect(hits).toEqual([])
    })

    it('mixes a thread kept as-is with a thread swapped, and gives nothing when every thread is kept', () => {
      const mixed = recipesForPair([glitterbluse], [{ yarnId: 'tilia', strands: 1 }, { yarnId: 'glitter', strands: 1 }], catCtx(), null)
      expect(mixed[0].best.swap?.changed).toEqual([{ from: PAIA, to: GLITTER, source: 'same_metres' }])
      expect(mixed[0].best.swap?.unchanged).toEqual([TILIA])
      // Both threads match the colour's own yarns exactly: that is the 'recommended' hit, not a swap.
      const own = recipesForPair([glitterbluse], PAIR, catCtx(), null)
      expect(own.map(h => h.best.source)).toEqual(['recommended'])
    })

    it('sorts thread-swap recipes with tied fabric and weight by what is on the stash', () => {
      const other = recipe('Kidsilk-genser', [{ yarn_id: 'kidsilk' }, { yarn_id: 'paia' }], { gauge_stitches_10cm: 23 })
      const hits = recipesForYarn([glitterbluse, other], 'glitter', catCtx(), new Map([['kidsilk', 3]]))
      expect(hits.map(h => h.recipe.title)).toEqual(['Kidsilk-genser', 'Glitterbluse mini'])
    })
  })
})
