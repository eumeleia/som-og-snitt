// Garnalternativer: hvilke garn (eller garn holdt sammen) gir en bestemt strikkefasthet,
// rangert etter hvor mye vi stoler på kilden. Pure, ingen imports utenom typene fra yarns.ts,
// så den kan testes uten database.
import { fibreFamily, formatRange, isEffectYarn, mainFibre, plasticPercent, type YarnRow } from './yarns'
import { compareFabric, type FabricComparison, type FabricMember } from './fabric'

export const ALT_SOURCES = ['own_swatch', 'skaberglaede', 'pattern', 'drops', 'yarn_info', 'same_gauge', 'same_thickness', 'same_metres'] as const
export type AltSource = typeof ALT_SOURCES[number]

// Høyest tillit først: egne strikkeprøver, Skaberglæde, oppskriftens egne alternativer,
// DROPS (garnkombinasjonssiden og garngruppe-regelen slått sammen), garnets egne opplysninger
// (f.eks. strikkefasthet med dobbel tråd hos forhandleren), lik strikkefasthet og
// hovedfiber i katalogen, samme tykkelse (hovedfiber og løpelengde) i katalogen, og til sist samme
// hovedfiber og løpelengde der strikkefastheten ikke er oppgitt (følgetråder som Fraya Charming).
const SOURCE_RANK: Record<AltSource, number> = {
  own_swatch: 0, skaberglaede: 1, pattern: 2, drops: 3, yarn_info: 4, same_gauge: 5, same_thickness: 6, same_metres: 7,
}

// Strikkefasthet er sjelden helt eksakt; innenfor denne mange masker per 10 cm regnes to
// strikkefastheter som samme.
const GAUGE_TOLERANCE = 1
// En mindre vektforskjell merkes ikke; brukt til å rangere nærmest originalen først (her og i
// threadSwaps i yarn-recipes.ts).
export const WEIGHT_STEP = 0.05

// Et enkeltgarns egen strikkefasthet ligger mer enn én maske fra target: garnet strikkes da
// utenfor det produsenten oppgir. Samme regel for CLI-ens NB-melding, sorteringen i
// rankAlternatives og appen.
export function gaugeWarning(yarn: Pick<YarnRow, 'gauge_stitches_min' | 'gauge_stitches_max'>, strands: number, target: number | null): string | null {
  if (target === null || strands !== 1 || yarn.gauge_stitches_min === null) return null
  const lo = Number(yarn.gauge_stitches_min), hi = Number(yarn.gauge_stitches_max ?? lo)
  if (target >= lo - 1 && target <= hi + 1) return null
  return `NB: garnets egen strikkefasthet er ${formatRange(lo, hi)} m/10 cm, oppskriften ${target.toLocaleString('nb-NO', { maximumFractionDigits: 1 })} m`
}

// Metres per 50 g within this share count as the same thickness, as for substitutes of a
// discontinued yarn (yarns.ts). Makers state gauge differently for the same thickness:
// Viking says 15 stitches for Alpaca Bris, DROPS 17 for Air, both 150 m per 50 g. The gauge
// must still be within a few stitches: metres alone also match a thin, dense yarn to an airy
// one (DROPS Alpaca, 24 stitches, has 167 m per 50 g).
const METRES_TOLERANCE = 0.15
const THICKNESS_GAUGE_TOLERANCE = 3
const per50 = (y: Pick<YarnRow, 'meterage_m' | 'skein_weight_g'>) =>
  (y.meterage_m && y.skein_weight_g ? (Number(y.meterage_m) * 50) / Number(y.skein_weight_g) : null)

export interface AltMember {
  yarn: YarnRow
  strands: number
  // Set when the same yarn is also suggested with several strands (Tilia, 2 tråder), so a
  // single strand is shown as «1 tråd» and the two are told apart.
  showStrands?: boolean
}

export const strandText = (m: AltMember) =>
  m.strands > 1 ? ` (${m.strands} tråder)` : m.showStrands ? ' (1 tråd)' : ''

export interface Alternative {
  source: AltSource
  members: AltMember[]
  gauge_stitches_10cm: number | null
  gauge_rows_10cm: number | null
  needle_mm: number | null
  note: string | null
  source_url: string | null
}

function gaugeMatches(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && Math.abs(a - b) <= GAUGE_TOLERANCE
}

// Utgått garn blir aldri foreslått, uansett kilde, og heller ikke garn med mer enn
// MAX_PLASTIC_PERCENT plast (Marias valg 2026-12-02), unntatt effektgarn (glitter, paljetter,
// skimmer), som nesten alltid er plast. Garn med mindre plast foreslås, med
// fibersammensetningen vist, men etter garn med mindre plast fra samme kilde. Ukjent fiber
// stoppes ikke. Originalgarnet i en oppskrift og garn på lager vises uansett.
export const MAX_PLASTIC_PERCENT = 50
export const suggestable = (y: YarnRow) =>
  !y.discontinued && ((plasticPercent(y.fibers) ?? 0) <= MAX_PLASTIC_PERCENT || isEffectYarn(y))
// The most plastic in any member of a suggestion; unknown counts as none.
const plasticOf = (a: Alternative) => Math.max(0, ...a.members.map(m => plasticPercent(m.yarn.fibers) ?? 0))

export interface RawCombo {
  source: 'skaberglaede' | 'drops' | 'yarn_info'
  source_url: string | null
  stitch_pattern: string | null
  gauge_stitches_10cm: number | null
  gauge_rows_10cm: number | null
  needle_mm: number | null
  note: string | null
  members: { yarn_id: string | null; strands: number }[]
}

export interface RawSwatch {
  gauge_stitches_10cm: number | null
  gauge_rows_10cm: number | null
  needle_mm: number | null
  notes: string | null
  members: { yarn_id: string; strands: number }[]
  created_at?: string | null
}

export interface PatternAlternative {
  yarn_id: string | null
  // When the pattern only names the yarn (not yet linked to the catalogue), it cannot be
  // offered as a structured alternative — only linked ones are.
}

// members → resolved AltMember[] via the catalogue, or null when a member is missing from
// the catalogue or not suggestable (the whole combo/swatch is then dropped, not just that
// member — a combination is only as good as all of its yarns).
function resolveMembers(
  members: { yarn_id: string | null; strands: number }[],
  catalogue: Map<string, YarnRow>,
): AltMember[] | null {
  const out: AltMember[] = []
  for (const m of members) {
    if (!m.yarn_id) return null
    const yarn = catalogue.get(m.yarn_id)
    if (!yarn || !suggestable(yarn)) return null
    out.push({ yarn, strands: m.strands })
  }
  return out.length > 0 ? out : null
}

export function rankAlternatives(args: {
  // The gauge to match: one value (a recipe), or the low end of a yarn's range with
  // targetGaugeMax the high end. Catalogue yarns match when the ranges overlap within the
  // tolerances; the combination tables and swatches are matched against the middle, as before.
  targetGauge: number | null
  targetGaugeMax?: number | null
  targetFibre: string | null
  // The yarn being replaced: catalogue yarns of its main fibre and thickness count too.
  targetYarn?: Pick<YarnRow, 'meterage_m' | 'skein_weight_g'> | null
  excludeYarnId: string | null
  catalogue: YarnRow[]
  combos: RawCombo[]
  swatches: RawSwatch[]
  patternAlternativeYarnIds: string[]
  // The pattern's own alternatives with their number of strands («dobbel Tynn silk mohair»).
  patternAlternatives?: { yarnId: string; strands: number }[]
  // The thread(s) being replaced: ranks matches nearest its fabric first (SKILL.md's rule),
  // within the same source. Without it, the source and the plastic share decide alone, as before.
  original?: FabricMember[]
  // Maria's stash, to rank what she already owns first within the same source.
  owned?: Map<string, number>
}): Alternative[] {
  const { targetFibre, excludeYarnId, catalogue, combos, swatches, patternAlternativeYarnIds } = args
  const lo = args.targetGauge
  const hi = lo === null ? null : args.targetGaugeMax ?? lo
  const targetGauge = lo === null || hi === null ? null : (lo + hi) / 2
  const byId = new Map(catalogue.map(y => [y.id, y]))
  const out: Alternative[] = []

  for (const s of swatches) {
    if (!gaugeMatches(s.gauge_stitches_10cm, targetGauge)) continue
    const members = resolveMembers(s.members, byId)
    if (!members) continue
    out.push({
      source: 'own_swatch', members,
      gauge_stitches_10cm: s.gauge_stitches_10cm, gauge_rows_10cm: s.gauge_rows_10cm,
      needle_mm: s.needle_mm, note: s.notes, source_url: null,
    })
  }

  for (const c of combos) {
    if (!gaugeMatches(c.gauge_stitches_10cm, targetGauge)) continue
    const members = resolveMembers(c.members, byId)
    if (!members) continue
    out.push({
      source: c.source === 'skaberglaede' || c.source === 'yarn_info' ? c.source : 'drops', members,
      gauge_stitches_10cm: c.gauge_stitches_10cm, gauge_rows_10cm: c.gauge_rows_10cm,
      needle_mm: c.needle_mm, note: c.note, source_url: c.source_url,
    })
  }

  const patternAlts = [...patternAlternativeYarnIds.map(yarnId => ({ yarnId, strands: 1 })), ...(args.patternAlternatives ?? [])]
  for (const { yarnId, strands } of patternAlts) {
    if (yarnId === excludeYarnId && strands === 1) continue
    const yarn = byId.get(yarnId)
    if (!yarn || !suggestable(yarn)) continue
    out.push({
      source: 'pattern', members: [{ yarn, strands }],
      gauge_stitches_10cm: null, gauge_rows_10cm: null, needle_mm: null,
      note: 'Oppskriftens eget alternativ', source_url: null,
    })
  }

  if (targetFibre) {
    // Same gauge first, then those that only share the thickness.
    const byThickness: Alternative[] = []
    const target = args.targetYarn ? per50(args.targetYarn) : null
    const byMetres: Alternative[] = []
    for (const y of catalogue) {
      if (y.id === excludeYarnId || !suggestable(y)) continue
      if (mainFibre(y.fibers) !== targetFibre) continue
      const ymin = y.gauge_stitches_min === null ? null : Number(y.gauge_stitches_min)
      const ymax = ymin === null ? null : Number(y.gauge_stitches_max ?? ymin)
      // The yarn's range, widened by the tolerance, overlaps the target range.
      const overlaps = (tol: number) => ymin !== null && ymax !== null && lo !== null && hi !== null && lo <= ymax + tol && hi >= ymin - tol
      const mine = per50(y)
      const sameMetres = target !== null && mine !== null && Math.abs(mine - target) / target <= METRES_TOLERANCE
      const sameGauge = overlaps(GAUGE_TOLERANCE)
      const sameThickness = !sameGauge && overlaps(THICKNESS_GAUGE_TOLERANCE) && sameMetres
      // No gauge on one side: the meterage alone, as a last resort.
      const metresOnly = !sameGauge && !sameThickness && (ymin === null || lo === null) && sameMetres
      if (!sameGauge && !sameThickness && !metresOnly) continue
      const list = sameGauge ? out : sameThickness ? byThickness : byMetres
      list.push({
        source: sameGauge ? 'same_gauge' : sameThickness ? 'same_thickness' : 'same_metres', members: [{ yarn: y, strands: 1 }],
        gauge_stitches_10cm: y.gauge_stitches_min, gauge_rows_10cm: null, needle_mm: y.needle_mm_min,
        note: sameGauge ? 'Samme strikkefasthet og hovedfiber i katalogen'
          : sameThickness ? 'Samme hovedfiber og løpelengde i katalogen; produsenten oppgir litt annen strikkefasthet'
          : 'Samme hovedfiber og løpelengde; strikkefasthet ikke oppgitt',
        source_url: null,
      })
    }
    out.push(...byThickness, ...byMetres)
  }

  const multi = new Set([...combos, ...swatches].flatMap(c => c.members.filter(m => m.strands > 1 && m.yarn_id).map(m => m.yarn_id!)))
  const original = args.original
  const owned = args.owned
  // Within the same source, nearest the original first: fabric notes, then weight step, then
  // without the gauge warning before with it, then most of the suggestion on the stash, then
  // least plastic (SKILL.md «Velge de beste»). Without an original, the old rule (plastic alone).
  const bySource = (a: Alternative, b: Alternative) => {
    const rank = SOURCE_RANK[a.source] - SOURCE_RANK[b.source]
    if (rank !== 0 || !original) return rank || plasticOf(a) - plasticOf(b)
    const fa = compareFabric(original, a.members), fb = compareFabric(original, b.members)
    const notes = Number(fa.notes.length > 0) - Number(fb.notes.length > 0)
    if (notes !== 0) return notes
    const weight = (f: FabricComparison) => (f.weightRatio === null ? Infinity : Math.round(Math.abs(f.weightRatio - 1) / WEIGHT_STEP))
    const w = weight(fa) - weight(fb)
    if (w !== 0) return w
    const warns = (alt: Alternative) => (alt.members.length === 1 && alt.members[0].strands === 1 && gaugeWarning(alt.members[0].yarn, 1, targetGauge) !== null ? 1 : 0)
    const nb = warns(a) - warns(b)
    if (nb !== 0) return nb
    const ownedCount = (alt: Alternative) => alt.members.filter(m => (owned?.get(m.yarn.id) ?? 0) > 0).length
    const own = ownedCount(b) - ownedCount(a)
    return own || plasticOf(a) - plasticOf(b)
  }
  return out
    .filter((a, i, all) => all.findIndex(b => sameSuggestion(a, b)) === i)
    .sort(bySource)
    .map(a => (a.members.some(m => m.strands === 1 && multi.has(m.yarn.id))
      ? { ...a, members: a.members.map(m => (m.strands === 1 && multi.has(m.yarn.id) ? { ...m, showStrands: true } : m)) }
      : a))
}

// ── Søk på strikkefasthet (Garnlager › Alternativ › Strikkefasthet) ─────────────
// The whole catalogue, whatever the fibre: every yarn that is not discontinued and whose gauge
// (a single value or a range) lies within ±1 stitch of the search, plus Maria's swatches and
// the combination tables at that gauge.

export interface GaugeQuery { min: number; max: number }

// «22», «22,5», «20–22», «20-22» or «20 – 22» (stitches per 10 cm); anything else is null.
export function parseGaugeQuery(input: string): GaugeQuery | null {
  const m = input.trim().replace(/,/g, '.').match(/^(\d+(?:\.\d+)?)\s*(?:[-–—]\s*(\d+(?:\.\d+)?))?\s*(?:m|masker)?$/i)
  if (!m) return null
  const a = Number(m[1]), b = m[2] !== undefined ? Number(m[2]) : a
  const min = Math.min(a, b), max = Math.max(a, b)
  return min > 0 && max <= 80 ? { min, max } : null
}

export type GaugeGroup = 'equal' | 'covers' | 'near'
export const GAUGE_GROUPS: GaugeGroup[] = ['equal', 'covers', 'near']

// equal: the same gauge as the search; covers: a range that overlaps it (20–22 for 22);
// near: within ±1 stitch.
export function gaugeGroup(lo: number, hi: number, q: GaugeQuery): GaugeGroup | null {
  if (lo === q.min && hi === q.max) return 'equal'
  if (lo <= q.max && hi >= q.min) return 'covers'
  if (lo <= q.max + GAUGE_TOLERANCE && hi >= q.min - GAUGE_TOLERANCE) return 'near'
  return null
}

export function searchByGauge(args: {
  query: GaugeQuery
  catalogue: YarnRow[]
  combos: RawCombo[]
  swatches: RawSwatch[]
}): { group: GaugeGroup; alternative: Alternative }[] {
  const { query, catalogue, combos, swatches } = args
  const byId = new Map(catalogue.map(y => [y.id, y]))
  const out: { group: GaugeGroup; alternative: Alternative }[] = []
  const add = (lo: number | null, hi: number | null, alternative: Alternative) => {
    if (lo === null) return
    const group = gaugeGroup(Number(lo), Number(hi ?? lo), query)
    if (group) out.push({ group, alternative })
  }
  for (const s of swatches) {
    const members = resolveMembers(s.members, byId)
    if (members) add(s.gauge_stitches_10cm, s.gauge_stitches_10cm, { source: 'own_swatch', members, gauge_stitches_10cm: s.gauge_stitches_10cm, gauge_rows_10cm: s.gauge_rows_10cm, needle_mm: s.needle_mm, note: s.notes, source_url: null })
  }
  for (const c of combos) {
    const members = resolveMembers(c.members, byId)
    if (members) add(c.gauge_stitches_10cm, c.gauge_stitches_10cm, {
      source: c.source === 'skaberglaede' || c.source === 'yarn_info' ? c.source : 'drops', members,
      gauge_stitches_10cm: c.gauge_stitches_10cm, gauge_rows_10cm: c.gauge_rows_10cm, needle_mm: c.needle_mm, note: c.note, source_url: c.source_url,
    })
  }
  for (const y of catalogue) {
    if (!suggestable(y)) continue
    add(y.gauge_stitches_min, y.gauge_stitches_max, {
      source: 'same_gauge', members: [{ yarn: y, strands: 1 }],
      gauge_stitches_10cm: y.gauge_stitches_min, gauge_rows_10cm: null, needle_mm: y.needle_mm_min, note: null, source_url: null,
    })
  }
  const label = (a: Alternative) => a.members.map(m => `${m.yarn.brand} ${m.yarn.name}`).join(' + ')
  return out
    .sort((a, b) => GAUGE_GROUPS.indexOf(a.group) - GAUGE_GROUPS.indexOf(b.group)
      || SOURCE_RANK[a.alternative.source] - SOURCE_RANK[b.alternative.source]
      || plasticOf(a.alternative) - plasticOf(b.alternative)
      || label(a.alternative).localeCompare(label(b.alternative), 'nb'))
    .filter((x, i, all) => all.findIndex(o => sameSuggestion(o.alternative, x.alternative)) === i)
}

function sameSuggestion(a: Alternative, b: Alternative): boolean {
  if (a.members.length !== b.members.length) return false
  const key = (alt: Alternative) => alt.members.map(m => `${m.yarn.id}x${m.strands}`).sort().join('+')
  return key(a) === key(b)
}

// Re-exported so callers that already have a fibre string (e.g. from a linked catalogue
// yarn) don't need their own import of fibreFamily just to build targetFibre.
export { fibreFamily, mainFibre }
