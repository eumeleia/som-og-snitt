// Uttrykket i stoffet: hva et bytte gjør med plagget ved samme strikkefasthet. Regnet ut fra
// katalogen (løpelengde, nøstevekt og fiber), ikke målt. Pure, testes uten database.
// Brukt av alternativkortene i «Alternativ» og av garnskillen, så de sier det samme.
import { fibreFamily, isEffectYarn, mainFibre, type YarnRow } from './yarns'

export interface FabricMember {
  yarn: Pick<YarnRow, 'fibers' | 'meterage_m' | 'skein_weight_g'> & { name?: string | null }
  strands: number
}

// Beyond this share heavier or lighter, the difference is named (Marias valg 2026-12-02).
export const WEIGHT_NOTICE = 0.2
// A fibre counts for halo or sheen from this share of a member.
const TRAIT_SHARE = 20

const ELASTIC = new Set(['ull', 'merinoull', 'kasjmir'])
const DRAPEY = new Set(['alpakka', 'silke', 'bomull', 'lin', 'viskose'])

// Grams per 100 m of knitting with every strand: the strands' weights added up. The same as
// comparing the combined meterage L1·L2/(L1+L2) of a pair with a single yarn.
export function gramsPer100m(members: FabricMember[]): number | null {
  let sum = 0
  for (const m of members) {
    const { meterage_m: metres, skein_weight_g: grams } = m.yarn
    if (!metres || !grams) return null
    sum += (Number(grams) / Number(metres)) * 100 * m.strands
  }
  return members.length ? sum : null
}

function traits(members: FabricMember[]) {
  const share = (test: (fibre: string) => boolean) =>
    members.some(m => m.yarn.fibers.some(f => test(f.fiber) && (f.percent === null || Number(f.percent) >= TRAIT_SHARE)))
  const main = members[0] ? mainFibre(members[0].yarn.fibers) : null
  return {
    halo: share(f => fibreFamily(f) === 'mohair'),
    // Silk and viscose shine; glitter, sequins and metallic thread are their own trait.
    sheen: share(f => ['silke', 'viskose'].includes(fibreFamily(f))),
    effect: members.some(m => isEffectYarn(m.yarn)),
    elastic: main === null ? null : ELASTIC.has(main) ? true : DRAPEY.has(main) ? false : null,
  }
}

const pct = (n: number) => `${Math.round(Math.abs(n) * 100)} %`
const times = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('nb-NO')}×`

export interface FabricComparison {
  // Alternative ÷ original, grams per 100 m; null when a meterage or weight is missing.
  weightRatio: number | null
  // Short Norwegian notes, empty when nothing differs enough to mention.
  notes: string[]
}

export function compareFabric(original: FabricMember[], alternative: FabricMember[]): FabricComparison {
  const a = gramsPer100m(original)
  const b = gramsPer100m(alternative)
  const weightRatio = a && b ? b / a : null
  const notes: string[] = []
  if (weightRatio !== null && Math.abs(weightRatio - 1) > WEIGHT_NOTICE) {
    if (weightRatio >= 1.5) notes.push(`ca. ${times(weightRatio)} tyngre stoff, kan henge og dra mer`)
    else if (weightRatio > 1) notes.push(`ca. ${pct(weightRatio - 1)} tyngre stoff`)
    else if (weightRatio <= 2 / 3) notes.push(`ca. ${times(1 / weightRatio)} lettere stoff, luftigere`)
    else notes.push(`ca. ${pct(1 - weightRatio)} lettere stoff`)
  }
  const o = traits(original)
  const n = traits(alternative)
  if (o.halo && !n.halo) notes.push('uten mohairglorie')
  if (!o.halo && n.halo) notes.push('med mohairglorie')
  if (o.sheen && !n.sheen) notes.push('uten glans')
  if (!o.sheen && n.sheen) notes.push('med glans')
  if (o.effect && !n.effect) notes.push('uten glitter/effekt')
  if (!o.effect && n.effect) notes.push('med glitter/effekt')
  if (o.elastic === true && n.elastic === false) notes.push('faller mer og er mindre elastisk, vrangbord kan bli slappe')
  if (o.elastic === false && n.elastic === true) notes.push('mer elastisk, faller mindre')
  return { weightRatio, notes }
}
