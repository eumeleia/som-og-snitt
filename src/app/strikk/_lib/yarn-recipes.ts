// Garn → oppskrifter: hvilke oppskrifter et garn kan brukes til, og hvorfor. Brukt både av
// «Alternativ» i Garnlager og av garnfilteret i Oppskrifter, så de gir samme treff.
// Pure, testes uten database.
import { rankAlternatives, suggestable, WEIGHT_STEP, type AltMember, type AltSource, type Alternative, type GaugeQuery, type RawCombo, type RawSwatch } from './yarn-alternatives'
import { fibreFamily, formatFibers, formatRange, mainFibre, plasticPercent, type YarnRow } from './yarns'
import { compareFabric, type FabricComparison } from './fabric'

export interface RecipeYarnLine {
  id: string
  position: number
  color_group: number
  yarn_id: string | null
  yarn_name?: string | null
  brand?: string | null
  fiber?: string | null
  strands?: number | null
}
export interface RecipeYarnAlternative {
  yarn_line_id: string | null
  color_group: number | null
  yarn_id?: string | null
  source: 'pattern' | 'app'
  // Strands of the alternative (migration 039), «dobbel Tynn silk mohair» = 2.
  strands?: number | null
}
export interface YarnRecipe {
  id: string
  title: string
  is_collection: boolean
  gauge_stitches_10cm: number | string | null
  strikk_yarn_line: RecipeYarnLine[]
  strikk_yarn_alternative: RecipeYarnAlternative[]
}

export interface YarnContext {
  catalogue: Map<string, YarnRow>
  combos: RawCombo[]
  swatches: RawSwatch[]
}

// Highest trust first; thread_swap last, since it never matches the colour's own gauge.
export const HIT_SOURCES = ['recommended', 'pattern', 'own_swatch', 'skaberglaede', 'drops', 'yarn_info', 'same_gauge', 'thread_swap'] as const
export type HitSource = typeof HIT_SOURCES[number]
export type HitGroup = 'recommended' | 'pattern' | 'alternatives' | 'threadSwap'
export const HIT_GROUP: Record<HitSource, HitGroup> = {
  recommended: 'recommended', pattern: 'pattern',
  own_swatch: 'alternatives', skaberglaede: 'alternatives', drops: 'alternatives', yarn_info: 'alternatives', same_gauge: 'alternatives',
  thread_swap: 'threadSwap',
}
export const HIT_GROUP_LABEL: Record<HitGroup, string> = {
  recommended: 'Originalgarn', pattern: 'Oppskriftens eget alternativ', alternatives: 'Forslag fra appen', threadSwap: 'Trådbytte',
}
export const HIT_SOURCE_LABEL: Record<HitSource, string> = {
  recommended: 'Oppskriftens garn', pattern: 'Oppskriftens eget alternativ', own_swatch: 'Egen strikkeprøve',
  skaberglaede: 'Skaberglæde', drops: 'DROPS', yarn_info: 'Garnets opplysninger', same_gauge: 'Samme strikkefasthet og hovedfiber',
  thread_swap: 'Trådbytte',
}

// For a thread_swap hit: which threads of the colour change (and to what, and why), which
// keep their original yarn, and what the swap does to the fabric.
export interface ThreadSwapHit {
  changed: { from: YarnRow; to: YarnRow; source: AltSource }[]
  unchanged: YarnRow[]
  fabric: FabricComparison
}

export interface RecipeHit {
  source: HitSource
  colorGroup: number
  // The yarns of that colour in the recipe, which this yarn would replace.
  instead: string[]
  // The colour is knitted with more than one strand (a carry-along yarn, or doubled).
  heldTogether: boolean
  // Other yarns the combination needs, for a combination hit.
  with: string[]
  // Only for source 'thread_swap'.
  swap?: ThreadSwapHit
}

export interface RecipeForYarn<R extends YarnRecipe = YarnRecipe> {
  recipe: R
  hits: RecipeHit[]
  best: RecipeHit
}

const GAUGE_TOLERANCE = 1
const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v))

// The same rule as the yarn suggestions: never discontinued, at most MAX_PLASTIC_PERCENT plastic.
export { suggestable }

export const yarnName = (y: Pick<YarnRow, 'brand' | 'name'>) => [y.brand, y.name].filter(Boolean).join(' ')

function lineLabel(l: RecipeYarnLine, catalogue: Map<string, YarnRow>): string {
  const y = l.yarn_id ? catalogue.get(l.yarn_id) : undefined
  const name = y ? yarnName(y) : [l.brand, l.yarn_name].filter(Boolean).join(' ') || 'ukjent garn'
  return (l.strands ?? 1) > 1 ? `${name} (${l.strands} tråder)` : name
}

// The catalogue rule: the yarn's own gauge range, widened by one stitch per 10 cm, covers
// the recipe's gauge, and the main fibre is the same.
export function catalogueMatches(yarn: YarnRow, gauge: number | null, fibre: string | null): boolean {
  if (gauge === null || fibre === null || yarn.gauge_stitches_min === null) return false
  const max = yarn.gauge_stitches_max ?? yarn.gauge_stitches_min
  if (gauge < yarn.gauge_stitches_min - GAUGE_TOLERANCE || gauge > max + GAUGE_TOLERANCE) return false
  return mainFibre(yarn.fibers) === fibre
}

function groupsOf(r: YarnRecipe): { group: number; lines: RecipeYarnLine[] }[] {
  const lines = [...r.strikk_yarn_line].sort((a, b) => a.position - b.position)
  const order: number[] = []
  for (const l of lines) if (!order.includes(l.color_group)) order.push(l.color_group)
  return order.map(group => ({ group, lines: lines.filter(l => l.color_group === group) }))
}

// Colours that use the exact same yarn(s) and strand counts, merged into one section (an
// uncatalogued line's own id breaks the match, so two "ikke i katalogen" colours never merge
// by accident). Order of first appearance.
export function colourSections(r: Pick<YarnRecipe, 'strikk_yarn_line'>): { groups: number[]; lines: RecipeYarnLine[] }[] {
  const lines = [...r.strikk_yarn_line].sort((a, b) => a.position - b.position)
  const order: number[] = []
  for (const l of lines) if (!order.includes(l.color_group)) order.push(l.color_group)
  const sections: { groups: number[]; lines: RecipeYarnLine[]; signature: string }[] = []
  for (const group of order) {
    const groupLines = lines.filter(l => l.color_group === group)
    const signature = groupLines.map(l => `${l.yarn_id ?? `_${l.id}`}:${l.strands ?? 1}`).join('|')
    const existing = sections.find(s => s.signature === signature)
    if (existing) existing.groups.push(group)
    else sections.push({ groups: [group], lines: groupLines, signature })
  }
  return sections.map(({ groups, lines }) => ({ groups, lines }))
}

// "farge 0" · "farge 0 og 3" · "farge 0, 3 og 4" · "farge 0–4" for three or more in a row.
export function colourGroupLabel(groups: number[]): string {
  const sorted = [...groups].sort((a, b) => a - b)
  if (sorted.length === 1) return `farge ${sorted[0]}`
  const contiguous = sorted.length >= 3 && sorted.every((g, i) => i === 0 || g === sorted[i - 1] + 1)
  if (contiguous) return `farge ${sorted[0]}–${sorted[sorted.length - 1]}`
  return `farge ${sorted.slice(0, -1).join(', ')} og ${sorted[sorted.length - 1]}`
}

// The main fibre a colour asks for: its first yarn's, from the catalogue or the pattern.
function groupFibre(lines: RecipeYarnLine[], catalogue: Map<string, YarnRow>): string | null {
  const main = lines[0]
  if (!main) return null
  const y = main.yarn_id ? catalogue.get(main.yarn_id) : undefined
  if (y && y.fibers.length) return mainFibre(y.fibers)
  return main.fiber ? fibreFamily(main.fiber) : null
}

// Matches 1 or 2 given yarns against a colour's threads for a thread-swap hit: each given
// yarn is either one of the colour's own threads (kept, not a swap) or a threadCandidates()
// match for a different thread, and two given yarns never claim the same thread. Null when
// the colour has fewer than two resolvable threads, no match exists, or every given yarn is
// already one of the colour's own (then it is the exact-match hit, not a swap).
function matchThreadSwap(givenYarnIds: string[], lines: RecipeYarnLine[], catalogue: Map<string, YarnRow>): ThreadSwapHit | null {
  if (lines.length < 2) return null
  const origYarns = lines.map(l => (l.yarn_id ? catalogue.get(l.yarn_id) : undefined))
  if (origYarns.some(y => !y)) return null
  const orig = origYarns as YarnRow[]
  const origMembers: AltMember[] = orig.map((y, i) => ({ yarn: y, strands: lines[i].strands ?? 1 }))
  const inOriginal = new Set(orig.map(y => y.id))
  const catArray = [...catalogue.values()]
  const candidatesByIndex = origMembers.map(m => threadCandidates({ thread: m, catalogue: catArray, excludeIds: inOriginal }))

  function assign(remaining: string[], used: Set<number>, chosen: Map<number, { yarn: YarnRow; source: AltSource }>): boolean {
    if (!remaining.length) return true
    const [yarnId, ...rest] = remaining
    const ownIndex = orig.findIndex((y, i) => y.id === yarnId && !used.has(i))
    if (ownIndex >= 0 && assign(rest, new Set(used).add(ownIndex), chosen)) return true
    for (let i = 0; i < orig.length; i++) {
      if (used.has(i)) continue
      const cand = candidatesByIndex[i].find(c => c.yarn.id === yarnId)
      if (!cand) continue
      chosen.set(i, cand)
      if (assign(rest, new Set(used).add(i), chosen)) return true
      chosen.delete(i)
    }
    return false
  }
  const chosen = new Map<number, { yarn: YarnRow; source: AltSource }>()
  if (!assign(givenYarnIds, new Set(), chosen) || chosen.size === 0) return null

  const changed = [...chosen.entries()].map(([index, c]) => ({ from: orig[index], to: c.yarn, source: c.source }))
  const changedIdx = new Set(chosen.keys())
  const unchanged = orig.filter((_, i) => !changedIdx.has(i))
  const newMembers = origMembers.map((m, i) => (changedIdx.has(i) ? { yarn: chosen.get(i)!.yarn, strands: m.strands } : m))
  return { changed, unchanged, fabric: compareFabric(origMembers, newMembers) }
}

// Nearest the original first, as threadSwaps() sorts its list: no fabric notes before notes,
// then the smallest weight difference (5 % steps), then most of the new colour on the stash,
// then least plastic.
function swapRank(swap: ThreadSwapHit, owned: Map<string, number>): [number, number, number, number] {
  const notes = swap.fabric.notes.length > 0 ? 1 : 0
  const weight = swap.fabric.weightRatio === null ? Infinity : Math.round(Math.abs(swap.fabric.weightRatio - 1) / WEIGHT_STEP)
  const yarns = [...swap.changed.map(c => c.to), ...swap.unchanged]
  const ownedCount = yarns.filter(y => (owned.get(y.id) ?? 0) > 0).length
  const plastic = Math.max(0, ...yarns.map(y => plasticPercent(y.fibers) ?? 0))
  return [notes, weight, -ownedCount, plastic]
}
function swapCompare(a: RecipeHit, b: RecipeHit, owned: Map<string, number>): number {
  if (!a.swap || !b.swap) return 0
  const ra = swapRank(a.swap, owned), rb = swapRank(b.swap, owned)
  return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2] || ra[3] - rb[3]
}
const sortHits = <R extends YarnRecipe>(out: RecipeForYarn<R>[], owned: Map<string, number>): RecipeForYarn<R>[] =>
  out.sort((a, b) =>
    HIT_SOURCES.indexOf(a.best.source) - HIT_SOURCES.indexOf(b.best.source) ||
    (a.best.source === 'thread_swap' ? swapCompare(a.best, b.best, owned) : 0) ||
    a.recipe.title.localeCompare(b.recipe.title, 'nb', { sensitivity: 'base' }))

export function recipeHitsForYarn(r: YarnRecipe, yarnId: string, ctx: YarnContext): RecipeHit[] {
  if (r.is_collection) return []
  const yarn = ctx.catalogue.get(yarnId)
  if (!yarn) return []
  const gauge = num(r.gauge_stitches_10cm)
  const hits: RecipeHit[] = []

  for (const { group, lines } of groupsOf(r)) {
    const heldTogether = lines.length > 1 || lines.some(l => (l.strands ?? 1) > 1)
    const instead = lines.map(l => lineLabel(l, ctx.catalogue))
    const base = { colorGroup: group, instead, heldTogether, with: [] as string[] }

    if (lines.some(l => l.yarn_id === yarnId)) {
      hits.push({ ...base, source: 'recommended', instead: [] })
      continue
    }
    if (!suggestable(yarn)) continue

    const ids = new Set(lines.map(l => l.id))
    const named = r.strikk_yarn_alternative.some(a => a.source === 'pattern' && a.yarn_id === yarnId &&
      (a.yarn_line_id ? ids.has(a.yarn_line_id) : a.color_group === null || a.color_group === group))
    if (named) hits.push({ ...base, source: 'pattern' })

    const swap = matchThreadSwap([yarnId], lines, ctx.catalogue)
    if (swap) hits.push({ ...base, source: 'thread_swap', swap })

    if (gauge === null) continue
    const close = (g: number | null) => g !== null && Math.abs(g - gauge) <= GAUGE_TOLERANCE
    const others = (members: { yarn_id: string | null }[]) => {
      if (!members.some(m => m.yarn_id === yarnId)) return null
      const rest: string[] = []
      for (const m of members) {
        const y = m.yarn_id ? ctx.catalogue.get(m.yarn_id) : undefined
        if (!y || !suggestable(y)) return null
        if (y.id !== yarnId) rest.push(yarnName(y))
      }
      return rest
    }
    for (const s of ctx.swatches) {
      const rest = close(s.gauge_stitches_10cm) ? others(s.members) : null
      if (rest) hits.push({ ...base, source: 'own_swatch', with: rest })
    }
    for (const c of ctx.combos) {
      const rest = close(c.gauge_stitches_10cm) ? others(c.members) : null
      if (rest) hits.push({ ...base, source: c.source, with: rest })
    }
    if (catalogueMatches(yarn, gauge, groupFibre(lines, ctx.catalogue))) {
      hits.push({ ...base, source: 'same_gauge' })
    }
  }
  return hits.sort((a, b) => HIT_SOURCES.indexOf(a.source) - HIT_SOURCES.indexOf(b.source))
}

// Every recipe the yarn can be used for, the most trusted first.
export function recipesForYarn<R extends YarnRecipe>(recipes: R[], yarnId: string, ctx: YarnContext, owned: Map<string, number> = new Map()): RecipeForYarn<R>[] {
  const out: RecipeForYarn<R>[] = []
  for (const recipe of recipes) {
    const hits = recipeHitsForYarn(recipe, yarnId, ctx)
    if (hits.length) out.push({ recipe, hits, best: hits[0] })
  }
  return sortHits(out, owned)
}

// ── Pairs: a main yarn and a carry-along yarn ───────────────────────────────────────

export interface PairMember { yarnId: string; strands: number }

const memberKey = (members: { yarnId: string; strands: number }[]) =>
  members.map(m => `${m.yarnId}x${m.strands}`).sort().join('+')

// "id" or "idx2" per member, comma-separated, as in the link from a recipe.
export function parsePair(param: string | null): PairMember[] {
  if (!param) return []
  return param.split(',').map(p => {
    const [yarnId, strands] = p.split('x')
    return { yarnId, strands: Math.max(1, Number(strands) || 1) }
  }).filter(m => m.yarnId)
}
export const formatPair = (members: PairMember[]) => members.map(m => (m.strands > 1 ? `${m.yarnId}x${m.strands}` : m.yarnId)).join(',')

export interface SourcedGauge { value: number; source: HitSource }

// The pair's gauge from the combination tables: a swatch or combination of exactly these
// yarns. Maria's own swatch first.
export function pairGaugeWithSource(members: PairMember[], combos: RawCombo[], swatches: RawSwatch[]): SourcedGauge | null {
  const key = memberKey(members)
  const same = (ms: { yarn_id: string | null; strands: number }[]) =>
    ms.every(m => m.yarn_id) && memberKey(ms.map(m => ({ yarnId: m.yarn_id!, strands: m.strands }))) === key
  for (const s of swatches) if (s.gauge_stitches_10cm !== null && same(s.members)) return { value: s.gauge_stitches_10cm, source: 'own_swatch' }
  for (const c of combos) if (c.gauge_stitches_10cm !== null && same(c.members)) return { value: c.gauge_stitches_10cm, source: c.source }
  return null
}
export const pairGauge = (members: PairMember[], combos: RawCombo[], swatches: RawSwatch[]): number | null =>
  pairGaugeWithSource(members, combos, swatches)?.value ?? null

// Members matched one-to-one onto a colour's lines, each either the line's own yarn (same
// strands) or a yarn the pattern names as that line's alternative. Brute force: a colour has
// at most a handful of lines.
function matchesLines(members: PairMember[], lines: RecipeYarnLine[], alts: RecipeYarnAlternative[]): 'own' | 'pattern' | null {
  if (members.length !== lines.length) return null
  const fits = (m: PairMember, l: RecipeYarnLine): 'own' | 'pattern' | null => {
    if ((l.strands ?? 1) !== m.strands) return null
    if (l.yarn_id === m.yarnId) return 'own'
    return alts.some(a => a.source === 'pattern' && a.yarn_id === m.yarnId && a.yarn_line_id === l.id) ? 'pattern' : null
  }
  let best: 'own' | 'pattern' | null = null
  const walk = (i: number, used: Set<number>, viaPattern: boolean) => {
    if (i === members.length) { if (!viaPattern) best = 'own'; else if (best === null) best = 'pattern'; return }
    lines.forEach((l, j) => {
      if (used.has(j)) return
      const f = fits(members[i], l)
      if (f) walk(i + 1, new Set(used).add(j), viaPattern || f === 'pattern')
    })
  }
  walk(0, new Set(), false)
  return best
}

// Recipes a pair (tråd 1 + tråd 2) can be used for: a colour knitted with exactly these yarns,
// a colour the pattern lets them replace, or — when the pair's gauge is known — any colour
// within one stitch per 10 cm with tråd 1's main fibre.
export function recipesForPair<R extends YarnRecipe>(recipes: R[], members: PairMember[], ctx: YarnContext, gauge: SourcedGauge | null, owned: Map<string, number> = new Map()): RecipeForYarn<R>[] {
  const yarns = members.map(m => ctx.catalogue.get(m.yarnId))
  if (members.length < 2 || yarns.some(y => !y)) return []
  const usable = yarns.every(y => suggestable(y!))
  const fibre = mainFibre(yarns[0]!.fibers)
  const out: RecipeForYarn<R>[] = []
  for (const recipe of recipes) {
    if (recipe.is_collection) continue
    const recipeGauge = num(recipe.gauge_stitches_10cm)
    const hits: RecipeHit[] = []
    for (const { group, lines } of groupsOf(recipe)) {
      const heldTogether = lines.length > 1 || lines.some(l => (l.strands ?? 1) > 1)
      const base = { colorGroup: group, instead: lines.map(l => lineLabel(l, ctx.catalogue)), heldTogether, with: [] as string[] }
      const ids = new Set(lines.map(l => l.id))
      const match = matchesLines(members, lines, recipe.strikk_yarn_alternative.filter(a => a.yarn_line_id && ids.has(a.yarn_line_id)))
      if (match === 'own') { hits.push({ ...base, source: 'recommended', instead: [] }); continue }
      if (!usable) continue
      if (match === 'pattern') hits.push({ ...base, source: 'pattern' })
      if (gauge && recipeGauge !== null && Math.abs(gauge.value - recipeGauge) <= GAUGE_TOLERANCE && fibre === groupFibre(lines, ctx.catalogue)) {
        hits.push({ ...base, source: gauge.source })
      }
      const swap = matchThreadSwap(members.map(m => m.yarnId), lines, ctx.catalogue)
      if (swap) hits.push({ ...base, source: 'thread_swap', swap })
    }
    if (hits.length) {
      hits.sort((a, b) => HIT_SOURCES.indexOf(a.source) - HIT_SOURCES.indexOf(b.source))
      out.push({ recipe, hits, best: hits[0] })
    }
  }
  return sortHits(out, owned)
}

// ── Gauge → recipes ─────────────────────────────────────────────────────────────────

export type RecipeGaugeGroup = 'equal' | 'near'
export interface RecipeForGauge<R extends YarnRecipe = YarnRecipe> { recipe: R; group: RecipeGaugeGroup; gauge: number }

// Recipes knitted at the searched gauge (inside the range), then within one stitch of it.
export function recipesForGauge<R extends YarnRecipe>(recipes: R[], q: GaugeQuery): RecipeForGauge<R>[] {
  const out: RecipeForGauge<R>[] = []
  for (const recipe of recipes) {
    const g = num(recipe.gauge_stitches_10cm)
    if (recipe.is_collection || g === null) continue
    if (g >= q.min && g <= q.max) out.push({ recipe, group: 'equal', gauge: g })
    else if (g >= q.min - GAUGE_TOLERANCE && g <= q.max + GAUGE_TOLERANCE) out.push({ recipe, group: 'near', gauge: g })
  }
  return out.sort((a, b) => (a.group === b.group ? 0 : a.group === 'equal' ? -1 : 1) ||
    a.recipe.title.localeCompare(b.recipe.title, 'nb', { sensitivity: 'base' }))
}

// The recipe's yarns per colour, «Puno + Silk Mohair · Sunday», for a line under a hit. Colours
// in the same yarn are named once.
export function recipeYarnSummary(r: YarnRecipe, catalogue: Map<string, YarnRow>): string {
  return [...new Set(groupsOf(r).map(({ lines }) => lines.map(l => lineLabel(l, catalogue)).join(' + ')))].join(' · ')
}

// The pattern's own alternatives for one colour: for the whole colour (with strands, «dobbel
// Tynn silk mohair»), or for one of its threads («bytt ut Paia med Sunday»), by the thread's
// index in the colour's lines.
export function patternAltsForColour(r: Pick<YarnRecipe, 'strikk_yarn_line' | 'strikk_yarn_alternative'>, group: number): {
  whole: { yarnId: string; strands: number }[]
  perThread: { index: number; yarnId: string }[]
} {
  const lines = r.strikk_yarn_line.filter(l => l.color_group === group).sort((a, b) => a.position - b.position)
  const whole: { yarnId: string; strands: number }[] = []
  const perThread: { index: number; yarnId: string }[] = []
  for (const a of r.strikk_yarn_alternative) {
    if (a.source !== 'pattern' || !a.yarn_id) continue
    const index = a.yarn_line_id ? lines.findIndex(l => l.id === a.yarn_line_id) : -1
    if (index >= 0 && lines.length > 1) perThread.push({ index, yarnId: a.yarn_id })
    else if (index >= 0 || (!a.yarn_line_id && a.color_group === group)) whole.push({ yarnId: a.yarn_id, strands: Math.max(1, a.strands ?? 1) })
  }
  return { whole, perThread }
}

// One or more threads of a colour knitted together replaced by single yarns, the rest kept.
export interface ThreadSwap {
  members: AltMember[]
  swaps: { index: number; from: YarnRow; to: YarnRow; source: AltSource }[]
  fabric: FabricComparison
}
export const MAX_THREAD_SWAPS = 10
// Candidates per thread before pairing them, so two threads never give hundreds of lists.
const SWAP_CANDIDATES = 12

// The candidates for one thread: what the pattern itself names for it, then a single yarn of
// its own main fibre whose gauge range overlaps the thread's, or that has the same thickness
// or meterage (rankAlternatives with the thread as target, without the combination tables).
// Used by threadSwaps and by the thread-swap recipe hits below, so they search the same way.
export function threadCandidates(args: {
  thread: AltMember
  catalogue: YarnRow[]
  patternYarnIds?: string[]
  excludeIds: Set<string>
}): { yarn: YarnRow; source: AltSource }[] {
  const byId = new Map(args.catalogue.map(y => [y.id, y]))
  const found = new Map<string, { yarn: YarnRow; source: AltSource }>()
  for (const id of args.patternYarnIds ?? []) {
    const y = byId.get(id)
    if (y && suggestable(y) && !args.excludeIds.has(y.id)) found.set(y.id, { yarn: y, source: 'pattern' })
  }
  const ranked = rankAlternatives({
    targetGauge: args.thread.yarn.gauge_stitches_min, targetGaugeMax: args.thread.yarn.gauge_stitches_max, targetFibre: mainFibre(args.thread.yarn.fibers),
    targetYarn: args.thread.yarn, excludeYarnId: args.thread.yarn.id, catalogue: args.catalogue, combos: [], swatches: [], patternAlternativeYarnIds: [],
  })
  for (const a of ranked) {
    if (a.members.length !== 1 || a.members[0].strands !== 1) continue
    const y = a.members[0].yarn
    if (!args.excludeIds.has(y.id) && !found.has(y.id)) found.set(y.id, { yarn: y, source: a.source })
  }
  return [...found.values()]
}

// Every thread swapped on its own, and (for two threads) both at once. Nearest the original
// first: «som originalen», then the smallest difference in weight (in steps of 5 %), then
// threads in the stash, then the least plastic. The gauge of the new combination is never
// known: it must be swatched.
export function threadSwaps(args: {
  members: PairMember[]
  catalogue: YarnRow[]
  perThread?: { index: number; yarnId: string }[]
  owned?: Map<string, number>
}): ThreadSwap[] {
  const byId = new Map(args.catalogue.map(y => [y.id, y]))
  const original = args.members.map(m => ({ yarn: byId.get(m.yarnId), strands: m.strands }))
  if (original.length < 2 || original.some(m => !m.yarn)) return []
  const orig = original as AltMember[]
  const inOriginal = new Set(orig.map(m => m.yarn.id))
  const candidates = orig.map((m, index) => threadCandidates({
    thread: m, catalogue: args.catalogue, excludeIds: inOriginal,
    patternYarnIds: (args.perThread ?? []).filter(p => p.index === index).map(p => p.yarnId),
  }))
  const out: ThreadSwap[] = []
  const build = (choice: (null | { yarn: YarnRow; source: AltSource })[]) => {
    const members = orig.map((m, i) => (choice[i] ? { yarn: choice[i]!.yarn, strands: m.strands } : m))
    out.push({
      members,
      swaps: choice.flatMap((c, index) => (c ? [{ index, from: orig[index].yarn, to: c.yarn, source: c.source }] : [])),
      fabric: compareFabric(orig, members),
    })
  }
  candidates.forEach((list, i) => list.forEach(c => build(orig.map((_, j) => (j === i ? c : null)))))
  if (orig.length === 2) {
    for (const a of candidates[0].slice(0, SWAP_CANDIDATES)) for (const b of candidates[1].slice(0, SWAP_CANDIDATES)) build([a, b])
  }
  const owned = (s: ThreadSwap) => s.members.filter(m => (args.owned?.get(m.yarn.id) ?? 0) > 0).length
  const plastic = (s: ThreadSwap) => Math.max(0, ...s.members.map(m => plasticPercent(m.yarn.fibers) ?? 0))
  // In steps of 5 %: a smaller difference in weight is not felt, so the stash decides there
  // (otherwise 1,00× beats 0,99× and ten near-identical swaps crowd out the rest).
  const weight = (s: ThreadSwap) => (s.fabric.weightRatio === null ? Infinity : Math.round(Math.abs(s.fabric.weightRatio - 1) / WEIGHT_STEP))
  const sorted = out.sort((a, b) => Number(a.fabric.notes.length > 0) - Number(b.fabric.notes.length > 0)
    || weight(a) - weight(b) || owned(b) - owned(a) || plastic(a) - plastic(b))
  // The pattern's own swaps («bytt ut Paia med Sunday») are always shown, also beyond the ten.
  const fromPattern = (s: ThreadSwap) => s.swaps.every(w => w.source === 'pattern')
  return sorted.filter((s, i) => i < MAX_THREAD_SWAPS || fromPattern(s))
}

// Alternatives to the pair as a whole: other thread combinations and single yarns at the
// pair's gauge, with the main yarn's main fibre for catalogue yarns; the pattern's own
// alternatives for the whole colour with their strands.
export function pairAlternatives(args: {
  members: PairMember[]
  gauge: number
  catalogue: YarnRow[]
  combos: RawCombo[]
  swatches: RawSwatch[]
  patternAlternativeYarnIds?: string[]
  patternAlternatives?: { yarnId: string; strands: number }[]
  owned?: Map<string, number>
}): { combinations: Alternative[]; singles: Alternative[] } {
  const byId = new Map(args.catalogue.map(y => [y.id, y]))
  const main = byId.get(args.members[0]?.yarnId ?? '')
  const original = args.members
    .map(m => ({ yarn: byId.get(m.yarnId), strands: m.strands }))
    .filter((m): m is AltMember => m.yarn !== undefined)
  const all = rankAlternatives({
    targetGauge: args.gauge,
    targetFibre: main ? mainFibre(main.fibers) : null,
    excludeYarnId: null,
    catalogue: args.catalogue,
    combos: args.combos,
    swatches: args.swatches,
    patternAlternativeYarnIds: args.patternAlternativeYarnIds ?? [],
    patternAlternatives: args.patternAlternatives,
    original: original.length ? original : undefined,
    owned: args.owned,
  })
  const key = memberKey(args.members)
  const rest = all.filter(a => memberKey(a.members.map(m => ({ yarnId: m.yarn.id, strands: m.strands }))) !== key)
  return {
    combinations: rest.filter(a => a.members.length > 1 || a.members.some(m => m.strands > 1)),
    singles: rest.filter(a => a.members.length === 1 && a.members[0].strands === 1),
  }
}

// ── Comparing a yarn with the one it replaces ───────────────────────────────────────

export const FACT_FIELDS = ['fibre', 'meterage', 'weight', 'gauge', 'needle'] as const
export type FactField = typeof FACT_FIELDS[number]
export const FACT_LABEL: Record<FactField, string> = {
  fibre: 'Fiber', meterage: 'Løpelengde', weight: 'Vekt per nøste', gauge: 'Strikkefasthet', needle: 'Pinne',
}

export function yarnFacts(y: YarnRow): Record<FactField, string> {
  const range = formatRange(y.gauge_stitches_min, y.gauge_stitches_max)
  const needle = formatRange(y.needle_mm_min, y.needle_mm_max)
  return {
    fibre: formatFibers(y.fibers) || '–',
    meterage: y.meterage_m !== null ? `${y.meterage_m} m` : '–',
    weight: y.skein_weight_g !== null ? `${y.skein_weight_g} g` : '–',
    gauge: range ? `${range} m/10 cm` : '–',
    needle: needle ? `${needle} mm` : '–',
  }
}

// Which fields differ from the yarn being replaced. A field unknown on either side is not
// marked: there is nothing to compare.
export function factDiffs(target: YarnRow, other: YarnRow): Set<FactField> {
  const a = yarnFacts(target)
  const b = yarnFacts(other)
  const out = new Set<FactField>()
  for (const f of FACT_FIELDS) if (a[f] !== '–' && b[f] !== '–' && a[f] !== b[f]) out.add(f)
  return out
}
