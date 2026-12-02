// Garnoppslag for garnskillen; se scripts/strikk/garn.mjs for bruk. Ren JavaScript med
// statiske importer, så samme fil kan kjøres lokalt (via jiti) og pakkes til chat-skillen
// (scripts/strikk/build-garn-chat.mjs).
import { createClient } from '@supabase/supabase-js'
import { spellingKey, formatFibers, formatRange, plasticPercent, mainFibre } from '../../src/app/strikk/_lib/yarns.ts'
import { rankAlternatives, searchByGauge, parseGaugeQuery, strandText, gaugeWarning } from '../../src/app/strikk/_lib/yarn-alternatives.ts'
import {
  recipesForYarn, recipesForPair, recipesForGauge, pairAlternatives, pairGaugeWithSource, recipeYarnSummary, patternAltsForColour, threadSwaps,
  colourSections, colourGroupLabel,
  HIT_GROUP, HIT_GROUP_LABEL, HIT_SOURCE_LABEL,
} from '../../src/app/strikk/_lib/yarn-recipes.ts'
import { compareFabric } from '../../src/app/strikk/_lib/fabric.ts'
import { COMBO_SELECT, SWATCH_SELECT, comboFromRow, swatchFromRow } from '../../src/app/strikk/_lib/combos.ts'
import { RECIPE_FILTER_SELECT } from '../../src/app/strikk/_lib/recipe-filter.ts'

export async function main(argv, env) {
  const [cmd, ...rest] = argv
  const opt = name => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] ?? null : null }
  const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--'))).join(' ')
  const MAX = Number(opt('maks') ?? 15)

  const db = createClient(env.url, env.anonKey)

  async function all(table, select) {
    const out = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(table).select(select).range(from, from + 999)
      if (error) throw new Error(`${table}: ${error.message}`)
      out.push(...data)
      if (data.length < 1000) return out
    }
  }

  const [yarns, comboRows, swatchRows, recipes, stash] = await Promise.all([
    all('strikk_yarn', '*'),
    all('strikk_yarn_combo', COMBO_SELECT),
    all('strikk_swatch', SWATCH_SELECT),
    all('strikk_oppskrift', RECIPE_FILTER_SELECT),
    all('strikk_yarn_stash', 'yarn_id, skein_count, status'),
  ])
  const combos = comboRows.map(comboFromRow)
  const swatches = swatchRows.map(swatchFromRow)
  const byId = new Map(yarns.map(y => [y.id, y]))
  const ctx = { catalogue: byId, combos, swatches }
  const owned = new Map()
  for (const r of stash) if (r.status === 'godkjent' && r.yarn_id) owned.set(r.yarn_id, (owned.get(r.yarn_id) ?? 0) + r.skein_count)

  const fmt = n => Number(n).toLocaleString('nb-NO', { maximumFractionDigits: 1 })
  const label = y => [y.brand, y.name].filter(Boolean).join(' ') + (y.discontinued ? ' (utgått)' : '')
  const ownText = y => (owned.get(y.id) ? ` · ${owned.get(y.id)} nøster på lager` : '')
  function facts(y) {
    const p = plasticPercent(y.fibers ?? [])
    return [
      formatFibers(y.fibers ?? []) || 'fiber ukjent',
      y.meterage_m && y.skein_weight_g ? `${y.meterage_m} m/${y.skein_weight_g} g` : 'løpelengde ukjent',
      formatRange(y.gauge_stitches_min, y.gauge_stitches_max) ? `${formatRange(y.gauge_stitches_min, y.gauge_stitches_max)} m/10 cm` : 'strikkefasthet ukjent',
      formatRange(y.needle_mm_min, y.needle_mm_max) ? `pinne ${formatRange(y.needle_mm_min, y.needle_mm_max)}` : null,
      p ? `${p} % plast` : null,
      y.status !== 'approved' ? `status: ${y.status}` : null,
    ].filter(Boolean).join(' · ')
  }

  // A full id, or its start as printed (at least 6 characters).
  const idHits = (list, q) => (/^[0-9a-f-]{6,}$/i.test(q) ? list.filter(x => x.id.startsWith(q.toLowerCase())) : [])
  // Every yarn with all the words, the exact name first. «Fraya Charming» lists Charming Glitter
  // too, so a longer name is never hidden behind an exact one. oneYarn takes the exact one.
  function findYarns(q) {
    if (idHits(yarns, q).length) return idHits(yarns, q)
    const words = spellingKey(q).split(' ').filter(Boolean)
    const hits = yarns.filter(y => {
      const hay = spellingKey([y.brand, y.name, ...(y.aliases ?? []).map(a => `${a.brand} ${a.name}`)].join(' '))
      return words.every(w => hay.includes(w))
    })
    const isExact = y => spellingKey(`${y.brand} ${y.name}`) === words.join(' ') || spellingKey(y.name) === words.join(' ')
    return [...hits.filter(isExact), ...hits.filter(y => !isExact(y))]
  }
  function exactOrAll(q) {
    const hits = findYarns(q)
    const words = spellingKey(q).split(' ').filter(Boolean).join(' ')
    const exact = hits.filter(y => spellingKey(`${y.brand} ${y.name}`) === words || spellingKey(y.name) === words)
    return exact.length === 1 ? exact : hits
  }
  // One yarn, or the list to choose from and exit.
  function oneYarn(q, what) {
    const hits = exactOrAll(q)
    if (hits.length === 1) return hits[0]
    if (!hits.length) { console.log(`Fant ikke «${q}» i katalogen (${what}).`); process.exit(2) }
    console.log(`«${q}» gir ${hits.length} garn (${what}); bruk id:`)
    for (const y of hits.slice(0, 20)) console.log(`  ${y.id}  ${label(y)}`)
    process.exit(2)
  }
  function oneRecipe(q) {
    if (idHits(recipes, q).length === 1) return idHits(recipes, q)[0]
    const words = spellingKey(q).split(' ').filter(Boolean)
    const hits = recipes.filter(r => words.every(w => spellingKey(`${r.title} ${r.designer ?? ''}`).includes(w)))
    const exact = hits.filter(r => spellingKey(r.title) === words.join(' '))
    if (exact.length === 1 || hits.length === 1) return exact[0] ?? hits[0]
    if (!hits.length) { console.log(`Fant ingen oppskrift som heter «${q}».`); process.exit(2) }
    console.log(`«${q}» gir ${hits.length} oppskrifter; bruk id:`)
    for (const r of hits.slice(0, 20)) console.log(`  ${r.id}  ${r.title}${r.designer ? ` (${r.designer})` : ''}`)
    process.exit(2)
  }

  const members = list => list.map(m => ({ yarn: byId.get(m.yarnId), strands: m.strands }))
  const SOURCE = {
    own_swatch: 'Din strikkeprøve', skaberglaede: 'Skaberglæde', pattern: 'Oppskriftens eget alternativ', drops: 'DROPS',
    yarn_info: 'Garnets opplysninger', same_gauge: 'Samme strikkefasthet og hovedfiber', same_thickness: 'Samme tykkelse og hovedfiber',
    same_metres: 'Samme hovedfiber og løpelengde',
  }
  const SAME = 'som originalen (vekt innen 20 %, samme glorie, glans, glitter og fall)'
  function fabricLine(original, alt) {
    const c = compareFabric(original, alt)
    return `      uttrykk: ${c.notes.length ? c.notes.join(' · ') : SAME}`
  }
  // Metres the original needs in the size, per member, from the recipe's amounts.
  function metresNeeded(recipe, group, sizeLabel) {
    const size = recipe.strikk_size.find(s => spellingKey(s.label) === spellingKey(sizeLabel))
    if (!size) return { error: `Størrelsen «${sizeLabel}» finnes ikke; størrelser: ${recipe.strikk_size.map(s => s.label).join(', ')}` }
    const lines = recipe.strikk_yarn_line.filter(l => l.color_group === group).sort((a, b) => a.position - b.position)
    const out = []
    for (const l of lines) {
      const a = recipe.strikk_yarn_amount.find(x => x.size_id === size.id && x.color_group === group && (x.yarn_line_id === l.id || (x.yarn_line_id === null && lines.length === 1)))
      const y = l.yarn_id ? byId.get(l.yarn_id) : null
      if (!a || a.amount === null || !y?.meterage_m || !y?.skein_weight_g) return { error: `Mangler mengde eller løpelengde for ${y ? label(y) : l.yarn_name} i ${size.label}` }
      const metres = a.unit === 'g' ? Number(a.amount) * Number(y.meterage_m) / Number(y.skein_weight_g) : Number(a.amount) * Number(y.meterage_m)
      out.push({ metres, text: `${fmt(a.amount)} ${a.unit === 'g' ? 'g' : 'nøster'} ${label(y)} ≈ ${Math.round(metres)} m` })
    }
    return { size: size.label, lines: out }
  }
  // Each strand of an alternative needs the metres of the strand it replaces (the main strand's
  // when the counts differ).
  function skeinCount(metres, yarn) {
    return yarn.meterage_m ? Math.ceil(metres / Number(yarn.meterage_m)) : null
  }
  function skeinLabel(count, yarn) {
    return count === null ? `? nøster ${label(yarn)}` : `${count} nøster ${label(yarn)}`
  }
  // need: { size, perColour: [{ group, lines }, …] }, one metresNeeded() result per colour in
  // the section. One colour: the plain skein count, as before. Several (merged because they
  // use the same yarn): one count per colour, each rounded up on its own since every colour is
  // bought separately, then the total across colours.
  function skeinsText(need, alt) {
    if (!need) return ''
    if (need.perColour.length === 1) {
      const lines = need.perColour[0].lines
      const parts = alt.members.map((m, i) => skeinLabel(skeinCount((lines[i] ?? lines[0]).metres * m.strands, m.yarn), m.yarn))
      return `\n      str. ${need.size}: ${parts.join(' + ')}`
    }
    const perColour = need.perColour.map(({ group, lines }) => ({
      group,
      skeins: alt.members.map((m, i) => skeinCount((lines[i] ?? lines[0]).metres * m.strands, m.yarn)),
    }))
    const colourParts = perColour.map(({ group, skeins }) => `farge ${group}: ${alt.members.map((m, i) => skeinLabel(skeins[i], m.yarn)).join(' + ')}`)
    const totals = alt.members.map((m, i) => (perColour.some(({ skeins }) => skeins[i] === null) ? null : perColour.reduce((sum, { skeins }) => sum + skeins[i], 0)))
    const totalText = totals.length === 1 ? (totals[0] === null ? '?' : `${totals[0]}`) + ' totalt' : `${alt.members.map((m, i) => skeinLabel(totals[i], m.yarn)).join(' + ')} totalt`
    return `\n      str. ${need.size}: ${colourParts.join(' · ')} (${totalText})`
  }

  function printAlternatives(list, original, need, target = null) {
    if (!list.length) { console.log('  Ingen funnet.'); return }
    for (const a of list.slice(0, MAX)) {
      const names = a.members.map(m => `${label(m.yarn)}${strandText(m)}${ownText(m.yarn)}`).join(' + ')
      console.log(`  [${SOURCE[a.source] ?? a.source}] ${names}`)
      const warn = a.members.length === 1 ? gaugeWarning(a.members[0].yarn, a.members[0].strands, target) : null
      if (warn) console.log(`      ${warn}`)
      for (const m of a.members) console.log(`      ${facts(m.yarn)}`)
      if (a.members.length > 1 || a.members.some(m => m.strands > 1)) console.log(`      sammen: ${a.gauge_stitches_10cm ?? '?'} m/10 cm${a.needle_mm ? `, pinne ${fmt(a.needle_mm)}` : ''}`)
      if (a.note) console.log(`      ${a.note}`)
      if (a.source_url) console.log(`      kilde: ${a.source_url}`)
      if (original) console.log(fabricLine(original, a.members))
      const s = skeinsText(need, a)
      if (s) console.log(s.slice(1))
    }
    if (list.length > MAX) console.log(`  … ${list.length - MAX} til (--maks N)`)
  }

  // searched: the yarn or pair searched for, to compare with the yarns of the colour it replaces.
  // One or both threads swapped (threadSwaps), nearest the original first.
  function printSwaps(list, need) {
    if (!list.length) { console.log('  Ingen funnet.'); return }
    for (const s of list) {
      const what = s.swaps.map(w => `${label(w.from)} → ${label(w.to)} (${(SOURCE[w.source] ?? w.source).toLowerCase()})`).join(', ')
      console.log(`  ${s.members.map(m => `${label(m.yarn)}${strandText(m)}${ownText(m.yarn)}`).join(' + ')}`)
      console.log(`      bytter ${what}`)
      for (const w of s.swaps) console.log(`      ${facts(w.to)}`)
      console.log(`      uttrykk: ${s.fabric.notes.length ? s.fabric.notes.join(' · ') : SAME}${s.fabric.weightRatio !== null ? ` (vekt ${fmt(s.fabric.weightRatio)}×)` : ''}`)
      console.log('      strikkefastheten for kombinasjonen er ikke prøvd: strikk en prøvelapp')
      const k = skeinsText(need, { members: s.members })
      if (k) console.log(k.slice(1))
    }
  }

  function printRecipeHits(hits, byPair, searched) {
    console.log(`Oppskrifter ${byPair ? 'paret' : 'garnet'} kan brukes til: ${hits.length}`)
    for (const g of ['recommended', 'pattern', 'alternatives', 'threadSwap']) {
      const list = hits.filter(h => HIT_GROUP[h.best.source] === g)
      if (!list.length) continue
      console.log(`\n${HIT_GROUP_LABEL[g]} (${list.length})`)
      for (const { recipe, best } of list) {
        if (g === 'threadSwap') {
          const what = best.swap.changed.map(c => `${label(c.from)} → ${label(c.to)} (${(SOURCE[c.source] ?? c.source).toLowerCase()})`).join(', ')
          const stay = best.swap.unchanged.map(y => `${label(y)}${ownText(y)}`).join(' + ')
          console.log(`  ${recipe.title} (${recipe.gauge_stitches_10cm ?? '?'} m/10 cm) — bytter ${what}${stay ? `, ${stay} blir stående` : ''}  [${recipe.id}]`)
          console.log(`      uttrykk: ${best.swap.fabric.notes.length ? best.swap.fabric.notes.join(' · ') : SAME}`)
          continue
        }
        const why = best.source === 'recommended' ? 'bruker garnet' : `i stedet for ${best.instead.join(' + ')}${best.source !== 'pattern' ? ` · ${HIT_SOURCE_LABEL[best.source].toLowerCase()}` : ''}`
        const lines = recipe.strikk_yarn_line.filter(l => l.color_group === best.colorGroup)
        const strands = !byPair && best.source === 'recommended' ? lines.find(l => l.yarn_id === searched[0].yarn.id)?.strands ?? 1 : 1
        console.log(`  ${recipe.title} (${recipe.gauge_stitches_10cm ?? '?'} m/10 cm) — ${why}${strands > 1 ? ` · ${strands} tråder i oppskriften` : ''}${best.with.length ? ` · sammen med ${best.with.join(' + ')}` : ''}  [${recipe.id}]`)
        if (best.source !== 'recommended' && !best.with.length && lines.every(l => l.yarn_id && byId.has(l.yarn_id))) {
          console.log(fabricLine(lines.map(l => ({ yarn: byId.get(l.yarn_id), strands: l.strands ?? 1 })), searched))
        }
        const g2 = recipe.gauge_stitches_10cm === null ? null : Number(recipe.gauge_stitches_10cm)
        const warn = !byPair && best.source !== 'recommended' && !best.with.length ? gaugeWarning(searched[0].yarn, 1, g2) : null
        if (warn) console.log(`      ${warn}`)
      }
    }
  }

  function pairFrom(a, b) {
    return [{ yarnId: a.id, strands: 1 }, { yarnId: b.id, strands: 1 }]
  }

  if (cmd === 'garn') {
    const hits = findYarns(positional)
    if (!hits.length) { console.log(`Fant ikke «${positional}» i katalogen.`); process.exit(2) }
    for (const y of hits.slice(0, 20)) console.log(`${y.id}  ${label(y)}${ownText(y)}\n  ${facts(y)}${y.source_url ? `\n  kilde: ${y.source_url}` : ''}`)
  } else if (cmd === 'oppskrift') {
    const r = oneRecipe(positional)
    console.log(`${r.title}${r.designer ? ` (${r.designer})` : ''}  [${r.id}]`)
    console.log(`Strikkefasthet: ${r.gauge_stitches_10cm ?? 'ikke oppgitt'} m/10 cm · størrelser: ${[...r.strikk_size].sort((a, b) => a.position - b.position).map(s => s.label).join(', ')}`)
    const groups = [...new Set(r.strikk_yarn_line.map(l => l.color_group))].sort((a, b) => a - b)
    for (const g of groups) {
      console.log(`\nFarge ${g}:`)
      for (const l of r.strikk_yarn_line.filter(x => x.color_group === g).sort((a, b) => a.position - b.position)) {
        const y = l.yarn_id ? byId.get(l.yarn_id) : null
        console.log(`  ${y ? label(y) : `${l.brand ?? ''} ${l.yarn_name} (ikke i katalogen)`}${(l.strands ?? 1) > 1 ? ` (${l.strands} tråder)` : ''}${y ? ownText(y) : ''}`)
        if (y) console.log(`    ${facts(y)}`)
        const amounts = r.strikk_yarn_amount.filter(a => a.yarn_line_id === l.id || (a.yarn_line_id === null && a.color_group === g))
        const sizes = new Map(r.strikk_size.map(s => [s.id, s.label]))
        if (amounts.length) console.log(`    mengde: ${amounts.map(a => `${sizes.get(a.size_id)} ${fmt(a.amount)}${a.amount_max ? `–${fmt(a.amount_max)}` : ''} ${a.unit === 'g' ? 'g' : 'nøster'}`).join(', ')}`)
      }
      const alts = r.strikk_yarn_alternative.filter(a => a.source === 'pattern' && (a.color_group === g || r.strikk_yarn_line.some(l => l.id === a.yarn_line_id && l.color_group === g)))
      if (alts.length) console.log(`  oppskriftens egne alternativer: ${alts.map(a => (a.yarn_id && byId.get(a.yarn_id) ? label(byId.get(a.yarn_id)) : '(ikke koblet)')).join(', ')}`)
    }
  } else if (cmd === 'alternativer') {
    const gauge = opt('fasthet') ? Number(String(opt('fasthet')).replace(',', '.')) : null
    if (opt('oppskrift')) {
      const r = oneRecipe(opt('oppskrift'))
      const recipeGauge = gauge ?? (r.gauge_stitches_10cm !== null ? Number(r.gauge_stitches_10cm) : null)
      if (recipeGauge === null) { console.log('Oppskriften har ingen strikkefasthet; oppgi --fasthet N.'); process.exit(2) }
      // One block per colour section: the explicit --farge (unchanged, never merged with
      // other colours even if they share its yarn), or every distinct yarn-setup in the
      // recipe, each covering the colours that use it.
      function printColourBlock(groups, lines, representativeGroup) {
        const headerLabel = colourGroupLabel(groups)
        if (!lines.length || lines.some(l => !l.yarn_id)) {
          console.log(`${headerLabel.charAt(0).toUpperCase()}${headerLabel.slice(1)} i ${r.title} har garn som ikke er koblet til katalogen.`)
          process.exit(2)
        }
        const pair = lines.map(l => ({ yarnId: l.yarn_id, strands: l.strands ?? 1 }))
        // The pattern's own alternatives: for the whole colour (with strands), or for one thread.
        const pattern = patternAltsForColour(r, representativeGroup)
        const original = members(pair)
        const perColourNeeds = []
        console.log(`${r.title}, ${headerLabel}: ${original.map(m => label(m.yarn) + strandText(m)).join(' + ')} · ${recipeGauge} m/10 cm`)
        if (opt('str')) {
          for (const g of groups) {
            const n = metresNeeded(r, g, opt('str'))
            const tag = groups.length > 1 ? ` (farge ${g})` : ''
            if (n.error) console.log(n.error + tag)
            else { console.log(`Originalen i str. ${n.size}${tag}: ${n.lines.map(l => l.text).join(' + ')}`); perColourNeeds.push({ group: g, lines: n.lines, size: n.size }) }
          }
        }
        const need = perColourNeeds.length ? { size: perColourNeeds[0].size, perColour: perColourNeeds } : null
        if (pair.length === 1 && pair[0].strands === 1) {
          const y = byId.get(pair[0].yarnId)
          printAlternatives(rankAlternatives({ targetGauge: recipeGauge, targetFibre: mainFibre(y.fibers), targetYarn: y, excludeYarnId: y.id, catalogue: yarns, combos, swatches, patternAlternativeYarnIds: [], patternAlternatives: pattern.whole, original, owned }), original, need, recipeGauge)
        } else {
          const res = pairAlternatives({ members: pair, gauge: recipeGauge, catalogue: yarns, combos, swatches, patternAlternatives: pattern.whole, owned })
          console.log('\nAndre trådkombinasjoner:'); printAlternatives(res.combinations, original, need, recipeGauge)
          console.log('\nTrådbytte:'); printSwaps(threadSwaps({ members: pair, catalogue: yarns, perThread: pattern.perThread, owned }), need)
          console.log('\nEnkeltgarn (og oppskriftens egne alternativer):'); printAlternatives(res.singles, original, need, recipeGauge)
        }
      }
      if (opt('farge')) {
        const group = Number(opt('farge'))
        const lines = r.strikk_yarn_line.filter(l => l.color_group === group).sort((a, b) => a.position - b.position)
        printColourBlock([group], lines, group)
      } else {
        const sections = colourSections(r)
        sections.forEach(({ groups, lines }, i) => {
          printColourBlock(groups, lines, groups[0])
          if (i < sections.length - 1) console.log()
        })
      }
    } else if (opt('garn')) {
      const a = oneYarn(opt('garn'), 'tråd 1')
      const b = opt('garn2') ? oneYarn(opt('garn2'), 'tråd 2') : null
      if (!b) {
          console.log(`${label(a)}${ownText(a)}\n  ${facts(a)}\n`)
        // --fasthet N overrides; otherwise the yarn's whole range, as in the app.
        const lo = gauge ?? (a.gauge_stitches_min === null ? null : Number(a.gauge_stitches_min))
        const hi = gauge ?? (a.gauge_stitches_max === null ? lo : Number(a.gauge_stitches_max))
        printAlternatives(rankAlternatives({ targetGauge: lo, targetGaugeMax: hi, targetFibre: mainFibre(a.fibers), targetYarn: a, excludeYarnId: a.id, catalogue: yarns, combos, swatches, patternAlternativeYarnIds: [], original: [{ yarn: a, strands: 1 }], owned }), [{ yarn: a, strands: 1 }], null)
      } else {
        const pair = pairFrom(a, b)
        const g = gauge !== null ? { value: gauge, from: 'oppgitt' } : (() => { const t = pairGaugeWithSource(pair, combos, swatches); return t ? { value: t.value, from: t.source } : null })()
        console.log(`${label(a)} + ${label(b)} · ${g ? `${g.value} m/10 cm (${g.from})` : 'strikkefasthet ukjent'}`)
        if (!g) {
          // No gauge for the pair and none given: thread swaps don't need one, so show
          // those; combinations and single yarns do, so skip them rather than exit.
          const swaps = threadSwaps({ members: pair, catalogue: yarns, owned })
          if (!swaps.length) { console.log('Strikkefastheten for paret finnes ikke i strikkeprøvene eller kombinasjonstabellene; oppgi --fasthet N.'); process.exit(2) }
          console.log('\nTrådbytte:'); printSwaps(swaps, null)
          console.log('\n(Andre trådkombinasjoner og enkeltgarn krever strikkefasthet: oppgi --fasthet N.)')
          return
        }
        const res = pairAlternatives({ members: pair, gauge: g.value, catalogue: yarns, combos, swatches, owned })
        console.log('\nAndre trådkombinasjoner:'); printAlternatives(res.combinations, members(pair), null)
        console.log('\nTrådbytte:'); printSwaps(threadSwaps({ members: pair, catalogue: yarns, owned }), null)
        console.log('\nEnkeltgarn med samme strikkefasthet:'); printAlternatives(res.singles, members(pair), null)
      }
    } else if (gauge !== null) {
      const q = parseGaugeQuery(opt('fasthet'))
      for (const g of ['equal', 'covers', 'near']) {
        const list = searchByGauge({ query: q, catalogue: yarns, combos, swatches }).filter(h => h.group === g).map(h => h.alternative)
        console.log(`\n${{ equal: 'Lik strikkefasthet', covers: 'Spenn som dekker', near: 'Innen ±1 maske' }[g]} (${list.length})`)
        printAlternatives(list, null, null)
      }
    } else { console.log('Oppgi --garn, --oppskrift eller --fasthet.'); process.exit(2) }
  } else if (cmd === 'oppskrifter') {
    if (opt('garn')) {
      const a = oneYarn(opt('garn'), 'tråd 1')
      const b = opt('garn2') ? oneYarn(opt('garn2'), 'tråd 2') : null
      console.log(`${label(a)}${ownText(a)} · ${facts(a)}`)
      if (!b) printRecipeHits(recipesForYarn(recipes, a.id, ctx, owned), false, [{ yarn: a, strands: 1 }])
      else {
        const pair = pairFrom(a, b)
        console.log(`${label(b)}${ownText(b)} · ${facts(b)}`)
        const g = opt('fasthet') ? { value: Number(opt('fasthet').replace(',', '.')), source: 'same_gauge' } : pairGaugeWithSource(pair, combos, swatches)
        const hits = recipesForPair(recipes, pair, ctx, g, owned)
        if (!g && !hits.some(h => h.best.source === 'thread_swap')) console.log('(Parets strikkefasthet er ukjent; bare oppskrifter som bruker paret eller nevner det. Oppgi --fasthet N for flere.)')
        printRecipeHits(hits, true, members(pair))
      }
    } else if (opt('fasthet')) {
      const q = parseGaugeQuery(opt('fasthet'))
      if (!q) { console.log('Strikkefastheten må være et tall eller et spenn, f.eks. 22 eller 20–22.'); process.exit(2) }
      const hits = recipesForGauge(recipes, q)
      console.log(`Oppskrifter på ${opt('fasthet')} m/10 cm: ${hits.length}`)
      for (const g of ['equal', 'near']) {
        const list = hits.filter(h => h.group === g)
        if (!list.length) continue
        console.log(`\n${g === 'equal' ? 'Samme strikkefasthet' : 'Innen ±1 maske'} (${list.length})`)
        for (const { recipe, gauge } of list) console.log(`  ${recipe.title} (${fmt(gauge)} m/10 cm) — originalgarn: ${recipeYarnSummary(recipe, byId) || 'ikke oppgitt'}  [${recipe.id}]`)
      }
    } else { console.log('Oppgi --garn eller --fasthet.'); process.exit(2) }
  } else if (cmd === 'sammenlign') {
    const orig = [oneYarn(opt('garn'), 'originalen'), opt('garn2') && oneYarn(opt('garn2'), 'originalens tråd 2')].filter(Boolean)
    const alt = [oneYarn(opt('mot'), 'alternativet'), opt('mot2') && oneYarn(opt('mot2'), 'alternativets tråd 2')].filter(Boolean)
    const c = compareFabric(orig.map(y => ({ yarn: y, strands: 1 })), alt.map(y => ({ yarn: y, strands: 1 })))
    console.log(`Original:    ${orig.map(label).join(' + ')}\n  ${orig.map(facts).join('\n  ')}`)
    console.log(`Alternativ:  ${alt.map(label).join(' + ')}\n  ${alt.map(facts).join('\n  ')}`)
    console.log(`Vekt per 100 m: ${c.weightRatio === null ? 'ukjent (mangler løpelengde eller vekt)' : `${fmt(c.weightRatio)}× originalen`}`)
    console.log(`Uttrykk: ${c.notes.length ? c.notes.join(' · ') : SAME}`)
  } else {
    console.log('Kommandoer: garn, oppskrift, alternativer, oppskrifter, sammenlign. Se toppen av fila.')
    process.exit(1)
  }
}
