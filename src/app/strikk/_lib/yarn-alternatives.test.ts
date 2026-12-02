import { describe, it, expect } from 'vitest'
import { gaugeWarning, parseGaugeQuery, rankAlternatives, searchByGauge } from './yarn-alternatives'
import type { YarnRow } from './yarns'

function yarn(over: Partial<YarnRow> & { id: string }): YarnRow {
  return {
    brand: 'Sandnes Garn', name: 'Peer Gynt', aliases: [], fibers: [{ fiber: 'ull', percent: 100 }],
    skein_weight_g: 50, meterage_m: 91, gauge_stitches_min: 22, gauge_stitches_max: 22,
    needle_mm_min: 4, needle_mm_max: 4, drops_group: null, has_plastic: false, discontinued: false,
    source_url: null, source_kind: null, source_note: null, field_sources: {}, favorite: null,
    price_per_skein: null, uncertain_fields: [], uncertain_reasons: {}, status: 'approved',
    approved_at: null, created_at: '', updated_at: '', ...over,
  }
}

const peerGynt = yarn({ id: 'peer-gynt' })
const smart = yarn({ id: 'smart', name: 'Smart', gauge_stitches_min: 21, gauge_stitches_max: 23, meterage_m: 87 })
const plasticYarn = yarn({ id: 'plastic', name: 'Plastgarn', has_plastic: true })
const discontinuedYarn = yarn({ id: 'gone', name: 'Utgått', discontinued: true })
const cottonYarn = yarn({ id: 'cotton', name: 'Bomullsgarn', fibers: [{ fiber: 'bomull', percent: 100 }] })

const catalogue = [peerGynt, smart, plasticYarn, discontinuedYarn, cottonYarn]

describe('rankAlternatives', () => {
  it('ranks own swatches above everything else', () => {
    const [top] = rankAlternatives({
      targetGauge: 22, targetFibre: 'ull', excludeYarnId: null, catalogue,
      combos: [{ source: 'skaberglaede', source_url: 'https://skaberglaede.com', stitch_pattern: null, gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, note: null, members: [{ yarn_id: 'smart', strands: 1 }] }],
      swatches: [{ gauge_stitches_10cm: 22, gauge_rows_10cm: 30, needle_mm: 4, notes: null, members: [{ yarn_id: 'peer-gynt', strands: 1 }] }],
      patternAlternativeYarnIds: [],
    })
    expect(top.source).toBe('own_swatch')
    expect(top.members[0].yarn.id).toBe('peer-gynt')
  })

  it('never suggests a discontinued yarn, even inside a combo, but does suggest a yarn with plastic', () => {
    const result = rankAlternatives({
      targetGauge: 22, targetFibre: null, excludeYarnId: null, catalogue,
      combos: [
        { source: 'drops', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, note: null, members: [{ yarn_id: 'plastic', strands: 1 }] },
        { source: 'drops', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, note: null, members: [{ yarn_id: 'gone', strands: 1 }] },
      ],
      swatches: [],
      patternAlternativeYarnIds: ['plastic', 'gone'],
    })
    expect(result.map(r => [r.source, r.members.map(m => m.yarn.id)])).toEqual([['drops', ['plastic']]])
  })

  it('falls back to same gauge and main fibre in the catalogue, within tolerance', () => {
    const result = rankAlternatives({
      targetGauge: 22, targetFibre: 'ull', excludeYarnId: 'peer-gynt', catalogue,
      combos: [], swatches: [], patternAlternativeYarnIds: [],
    })
    // Plastgarn has plastic and the same gauge and main fibre: it is suggested too.
    expect(result.map(r => [r.source, r.members[0].yarn.id])).toEqual([['same_gauge', 'smart'], ['same_gauge', 'plastic']])
  })

  it('does not match a yarn of the wrong main fibre or gauge outside tolerance', () => {
    const result = rankAlternatives({
      targetGauge: 22, targetFibre: 'bomull', excludeYarnId: null, catalogue,
      combos: [], swatches: [], patternAlternativeYarnIds: [],
    })
    // cotton matches the fibre but its gauge (22) is within tolerance of itself; still the
    // only one with that fibre, so it is the one result.
    expect(result.map(r => r.members[0].yarn.id)).toEqual(['cotton'])
  })

  it('includes the pattern\'s own linked alternatives, ranked above drops/same-gauge', () => {
    const result = rankAlternatives({
      targetGauge: null, targetFibre: null, excludeYarnId: null, catalogue,
      combos: [], swatches: [], patternAlternativeYarnIds: ['smart'],
    })
    expect(result).toEqual([expect.objectContaining({ source: 'pattern', members: [{ yarn: smart, strands: 1 }] })])
  })

  it('de-duplicates the same combination suggested by two sources', () => {
    const combo = { source: 'skaberglaede' as const, source_url: null, stitch_pattern: null, gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, note: null, members: [{ yarn_id: 'peer-gynt', strands: 1 }] }
    const result = rankAlternatives({
      targetGauge: 22, targetFibre: null, excludeYarnId: null, catalogue,
      combos: [combo, { ...combo, source: 'drops' }],
      swatches: [{ gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, notes: null, members: [{ yarn_id: 'peer-gynt', strands: 1 }] }],
      patternAlternativeYarnIds: [],
    })
    expect(result).toHaveLength(1)
    expect(result[0].source).toBe('own_swatch')
  })
})

describe('same thickness', () => {
  // Alpaca Bris (15 m/10 cm), Air (17) and Kos (16–18): all 150 m per 50 g, alpaca first.
  const fibres = [{ fiber: 'alpakka', percent: 65 }, { fiber: 'polyamid', percent: 28 }, { fiber: 'ull', percent: 7 }]
  const mk = (id: string, gMin: number, gMax: number, m: number) => ({
    id, brand: 'B', name: id, aliases: [], fibers: fibres, skein_weight_g: 50, meterage_m: m, gauge_stitches_min: gMin, gauge_stitches_max: gMax,
    needle_mm_min: 5, needle_mm_max: 5, drops_group: null, has_plastic: true, discontinued: false, status: 'approved', approved_at: null,
    created_at: '', updated_at: '', favorite: null, price_per_skein: null,
  }) as unknown as Parameters<typeof rankAlternatives>[0]['catalogue'][number]
  const bris = mk('bris', 15, 15, 150), air = mk('air', 17, 17, 150), kos = mk('kos', 16, 18, 150), thin = mk('thin', 17, 17, 200)
  // Same metres per 50 g, but a thin, dense yarn: too far from the gauge.
  const dense = mk('dense', 24, 24, 160)

  it('suggests a yarn of the same main fibre and metres per 50 g even when the stated gauge differs', () => {
    const r = rankAlternatives({ targetGauge: 15, targetFibre: 'alpakka', targetYarn: bris, excludeYarnId: 'bris', catalogue: [bris, air, kos, thin, dense], combos: [], swatches: [], patternAlternativeYarnIds: [] })
    expect(r.map(a => [a.members[0].yarn.id, a.source])).toEqual([['kos', 'same_gauge'], ['air', 'same_thickness']])
  })
  it('keeps to the gauge alone when the yarn being replaced is not given', () => {
    const r = rankAlternatives({ targetGauge: 15, targetFibre: 'alpakka', excludeYarnId: 'bris', catalogue: [bris, air, kos, thin], combos: [], swatches: [], patternAlternativeYarnIds: [] })
    expect(r.map(a => a.members[0].yarn.id)).toEqual(['kos'])
  })
})

describe('single and double strand (Tilia)', () => {
  const tilia = yarn({ id: 'tilia', brand: 'Filcolana', name: 'Tilia', fibers: [{ fiber: 'kid mohair', percent: 70 }, { fiber: 'silke', percent: 30 }], meterage_m: 210, skein_weight_g: 25, gauge_stitches_min: 24, gauge_stitches_max: 32 })
  const double = { source: 'yarn_info' as const, source_url: 'https://shop.saturniagarn.no/categories/tilia', stitch_pattern: 'glattstrikk', gauge_stitches_10cm: 20, gauge_rows_10cm: null, needle_mm: 4.5, note: 'Dobbel tråd: ca. 19–21 m = 10 cm, pinne 4–5', members: [{ yarn_id: 'tilia', strands: 2 }] }

  it('suggests two strands of Tilia for about 20 stitches, labelled as the yarn\'s own information', () => {
    const result = rankAlternatives({ targetGauge: 20, targetFibre: null, excludeYarnId: null, catalogue: [tilia], combos: [double], swatches: [], patternAlternativeYarnIds: [] })
    expect(result.map(a => [a.source, a.members.map(m => `${m.yarn.id}x${m.strands}`).join('+')])).toEqual([['yarn_info', 'tiliax2']])
  })
  it('marks a single strand of Tilia as «1 tråd» when two strands are also known', async () => {
    const { strandText } = await import('./yarn-alternatives')
    const kid = yarn({ id: 'kid', name: 'Kid', fibers: [{ fiber: 'mohair', percent: 75 }], meterage_m: 210, skein_weight_g: 25, gauge_stitches_min: 28, gauge_stitches_max: 28 })
    const result = rankAlternatives({ targetGauge: 28, targetFibre: 'mohair', targetYarn: kid, excludeYarnId: 'kid', catalogue: [tilia, kid], combos: [double], swatches: [], patternAlternativeYarnIds: [] })
    const single = result.find(a => a.members[0].yarn.id === 'tilia')!
    expect(strandText(single.members[0])).toBe(' (1 tråd)')
    expect(strandText({ yarn: tilia, strands: 2 })).toBe(' (2 tråder)')
    expect(strandText({ yarn: kid, strands: 1 })).toBe('')
  })
})

describe('search by gauge (whole catalogue)', () => {
  // Same shapes as the real catalogue: Dale Lerke 22, Sandnes Peer Gynt 22, a 20–22 yarn, others.
  const lerke = yarn({ id: 'lerke', brand: 'Dale Garn', name: 'Lerke', fibers: [{ fiber: 'merinoull', percent: 53 }, { fiber: 'bomull', percent: 47 }] })
  const peer = yarn({ id: 'peer', brand: 'Sandnes Garn', name: 'Peer Gynt' })
  const span = yarn({ id: 'span', name: 'Spenngarn', gauge_stitches_min: 20, gauge_stitches_max: 22, fibers: [{ fiber: 'alpakka', percent: 100 }] })
  const near = yarn({ id: 'near', name: 'Tjuetre', gauge_stitches_min: 23, gauge_stitches_max: 23, fibers: [{ fiber: 'bomull', percent: 100 }] })
  const far = yarn({ id: 'far', name: 'Tjuefem', gauge_stitches_min: 25, gauge_stitches_max: 25 })
  const gone = yarn({ id: 'gone', name: 'Utgått', discontinued: true })
  const none = yarn({ id: 'none', name: 'Uten fasthet', gauge_stitches_min: null, gauge_stitches_max: null })
  const catalogue = [far, near, span, peer, gone, lerke, none]
  const run = (q: string) => searchByGauge({ query: parseGaugeQuery(q)!, catalogue, combos: [], swatches: [] })
  const ids = (r: ReturnType<typeof run>) => r.map(x => `${x.group}:${x.alternative.members[0].yarn.id}`)

  it('finds catalogue yarns of any fibre, without an original yarn (acceptance 1)', () => {
    expect(ids(run('22'))).toEqual(['equal:lerke', 'equal:peer', 'covers:span', 'near:near'])
  })
  it('takes a 20–22 range for 22 (acceptance 2), and leaves out discontinued yarns and yarns without a gauge', () => {
    const r = run('22')
    expect(r.find(x => x.alternative.members[0].yarn.id === 'span')?.group).toBe('covers')
    expect(ids(r).some(i => /gone|none|far/.test(i))).toBe(false)
  })
  it('reads a range typed with a dash or an en dash', () => {
    expect(parseGaugeQuery('20–22')).toEqual({ min: 20, max: 22 })
    expect(parseGaugeQuery('22 - 20')).toEqual({ min: 20, max: 22 })
    expect(parseGaugeQuery('22,5')).toEqual({ min: 22.5, max: 22.5 })
    expect(parseGaugeQuery('22 masker')).toEqual({ min: 22, max: 22 })
    expect(parseGaugeQuery('')).toBeNull()
    expect(parseGaugeQuery('tjue')).toBeNull()
    expect(ids(run('20–22'))[0]).toBe('equal:span')
  })
  it('puts own swatches first within the same group and does not repeat a yarn', async () => {
    const r = searchByGauge({ query: { min: 22, max: 22 }, catalogue, combos: [], swatches: [{ gauge_stitches_10cm: 22, gauge_rows_10cm: 30, needle_mm: 4, notes: null, members: [{ yarn_id: 'peer', strands: 1 }] }] })
    expect(ids(r).slice(0, 2)).toEqual(['equal:peer', 'equal:lerke'])
    expect(r[0].alternative.source).toBe('own_swatch')
    expect(ids(r).filter(i => i.endsWith(':peer'))).toHaveLength(1)
  })
})

describe('plastic', () => {
  const half = yarn({ id: 'half', name: 'Halvt', fibers: [{ fiber: 'ull', percent: 50 }, { fiber: 'akryl', percent: 50 }] })
  const most = yarn({ id: 'most', name: 'Mest plast', fibers: [{ fiber: 'ull', percent: 40 }, { fiber: 'polyamid', percent: 60 }] })
  const some = yarn({ id: 'some', name: 'Litt', fibers: [{ fiber: 'ull', percent: 80 }, { fiber: 'nylon', percent: 20 }] })
  const run = (cat: YarnRow[]) => rankAlternatives({
    targetGauge: 22, targetFibre: 'ull', excludeYarnId: null, catalogue: cat, combos: [], swatches: [], patternAlternativeYarnIds: [],
  }).map(a => a.members[0].yarn.id)

  it('never suggests a yarn with more than 50 % plastic, and puts less plastic first within a source', () => {
    expect(run([half, most, some, peerGynt])).toEqual(['peer-gynt', 'some', 'half'])
  })

  it('keeps effect yarn (glitter, sequins, metallic) whatever its plastic', () => {
    const glitter = yarn({ id: 'glitter', name: 'Glitter', fibers: [{ fiber: 'polyester', percent: 100 }] })
    const lurex = yarn({ id: 'lurex', name: 'Tråd', fibers: [{ fiber: 'ull', percent: 30 }, { fiber: 'metallisk polyester', percent: 70 }] })
    const hits = searchByGauge({ query: { min: 22, max: 22 }, catalogue: [glitter, lurex, most], combos: [], swatches: [] })
    expect(hits.map(h => h.alternative.members[0].yarn.id).sort()).toEqual(['glitter', 'lurex'])
  })

  it('drops a combination when one of its yarns has more than 50 % plastic', () => {
    const hits = searchByGauge({
      query: { min: 22, max: 22 }, catalogue: [peerGynt, most], swatches: [],
      combos: [{ source: 'drops', source_url: null, stitch_pattern: null, gauge_stitches_10cm: 22, gauge_rows_10cm: null, needle_mm: 4, note: null, members: [{ yarn_id: 'peer-gynt', strands: 1 }, { yarn_id: 'most', strands: 1 }] }],
    })
    expect(hits.map(h => h.alternative.members.map(m => m.yarn.id))).toEqual([['peer-gynt']])
  })
})

describe('ranges and meterage', () => {
  const mohair = (id: string, over: Partial<YarnRow>) => yarn({ id, name: id, fibers: [{ fiber: 'kid mohair', percent: 70 }, { fiber: 'silke', percent: 30 }], meterage_m: 210, skein_weight_g: 25, ...over })
  const tilia = mohair('tilia', { gauge_stitches_min: 24, gauge_stitches_max: 32 })
  const friendly = mohair('friendly', { gauge_stitches_min: 32, gauge_stitches_max: 32 })
  const far = mohair('far', { gauge_stitches_min: 18, gauge_stitches_max: 20 })
  const noGauge = mohair('nogauge', { gauge_stitches_min: null, gauge_stitches_max: null })
  const thick = mohair('thick', { gauge_stitches_min: 18, gauge_stitches_max: 20, meterage_m: 100 })
  const run = (lo: number | null, hi: number | null, cat: YarnRow[], target: YarnRow | null = tilia) => rankAlternatives({
    targetGauge: lo, targetGaugeMax: hi, targetFibre: 'mohair', targetYarn: target, excludeYarnId: target?.id ?? null,
    catalogue: cat, combos: [], swatches: [], patternAlternativeYarnIds: [],
  }).map(a => [a.members[0].yarn.id, a.source])

  it('matches a yarn whose range overlaps the target range, not only the middle of it', () => {
    expect(run(24, 32, [tilia, friendly])).toEqual([['friendly', 'same_gauge']])
    // The middle (28) alone would have missed it, as before for a recipe at 28.
    expect(run(28, 28, [friendly], null)).toEqual([])
  })
  it('keeps the thickness rule within three stitches and the same meterage', () => {
    expect(run(22, 22, [far, thick], tilia)).toEqual([['far', 'same_thickness']])
  })
  it('takes a yarn without a gauge by main fibre and meterage alone, last', () => {
    expect(run(24, 32, [noGauge, friendly, thick])).toEqual([['friendly', 'same_gauge'], ['nogauge', 'same_metres']])
    expect(run(null, null, [noGauge, thick], tilia)).toEqual([['nogauge', 'same_metres']])
  })
})

describe('gaugeWarning', () => {
  const y = yarn({ id: 'y', gauge_stitches_min: 20, gauge_stitches_max: 22 })

  it('warns only for a single strand whose own range lies more than one stitch from the target', () => {
    expect(gaugeWarning(y, 1, 23)).toBeNull()
    expect(gaugeWarning(y, 1, 24)).toContain('NB')
    expect(gaugeWarning(y, 2, 24)).toBeNull()
    expect(gaugeWarning(y, 1, null)).toBeNull()
    expect(gaugeWarning(yarn({ id: 'z', gauge_stitches_min: null, gauge_stitches_max: null }), 1, 24)).toBeNull()
  })
})

describe('rankAlternatives with original/owned: nearest the original first within a source', () => {
  // Paia (viscose + metallic, no gauge): Charming Glitter keeps the glitter, Charming loses it.
  const paia = yarn({ id: 'paia', name: 'Paia', fibers: [{ fiber: 'viskose', percent: 67 }, { fiber: 'metallisk polyester', percent: 33 }], meterage_m: 245, skein_weight_g: 25, gauge_stitches_min: null, gauge_stitches_max: null })
  const charmingGlitter = yarn({ id: 'glitter', name: 'Charming Glitter', fibers: [{ fiber: 'viskose', percent: 44 }, { fiber: 'polyamid', percent: 34 }, { fiber: 'metallisk polyester', percent: 22 }], meterage_m: 500, skein_weight_g: 50, gauge_stitches_min: null, gauge_stitches_max: null })
  const charming = yarn({ id: 'charming', name: 'Charming', fibers: [{ fiber: 'viskose', percent: 70 }, { fiber: 'polyamid', percent: 30 }], meterage_m: 450, skein_weight_g: 50, gauge_stitches_min: null, gauge_stitches_max: null })
  const run = (original: boolean, owned?: Map<string, number>) => rankAlternatives({
    targetGauge: null, targetFibre: 'viskose', targetYarn: paia, excludeYarnId: 'paia',
    catalogue: [charming, charmingGlitter], combos: [], swatches: [], patternAlternativeYarnIds: [],
    original: original ? [{ yarn: paia, strands: 1 }] : undefined, owned,
  }).map(a => a.members[0].yarn.id)

  it('ranks the yarn nearest the original\'s fabric above one that loses a trait, within the same source', () => {
    // Without an original, the old rule (plastic, then catalogue order) decides.
    expect(run(false)).toEqual(['charming', 'glitter'])
    // With it, «som originalen» (keeps the glitter) goes first.
    expect(run(true)).toEqual(['glitter', 'charming'])
  })

  it('ranks what is on the stash first when the fabric match ties', () => {
    const both = yarn({ id: 'glitter2', name: 'Charming Glitter 2', fibers: charmingGlitter.fibers, meterage_m: 500, skein_weight_g: 50, gauge_stitches_min: null, gauge_stitches_max: null })
    const result = rankAlternatives({
      targetGauge: null, targetFibre: 'viskose', targetYarn: paia, excludeYarnId: 'paia',
      catalogue: [charmingGlitter, both], combos: [], swatches: [], patternAlternativeYarnIds: [],
      original: [{ yarn: paia, strands: 1 }], owned: new Map([['glitter2', 1]]),
    }).map(a => a.members[0].yarn.id)
    expect(result).toEqual(['glitter2', 'glitter'])
  })
})
