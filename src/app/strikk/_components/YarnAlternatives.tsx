'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { COMBO_SELECT, SWATCH_SELECT, comboFromRow, swatchFromRow, type ComboRow, type SwatchRow } from '../_lib/combos'
import { GAUGE_GROUPS, parseGaugeQuery, rankAlternatives, searchByGauge, strandText, type Alternative, type GaugeGroup, type RawCombo, type RawSwatch } from '../_lib/yarn-alternatives'
import { formatRange, mainFibre, spellingKey, type YarnRow } from '../_lib/yarns'
import { RECIPE_FILTER_SELECT, type FilterRecipe } from '../_lib/recipe-filter'
import {
  FACT_FIELDS, FACT_LABEL, HIT_GROUP, HIT_GROUP_LABEL, HIT_SOURCE_LABEL, factDiffs, formatPair, pairAlternatives, pairGaugeWithSource,
  parsePair, patternAltsForColour, recipeYarnSummary, recipesForGauge, recipesForPair, recipesForYarn, threadSwaps, yarnFacts,
  type HitGroup, type PairMember, type RecipeForYarn, type SourcedGauge, type ThreadSwap,
} from '../_lib/yarn-recipes'
import type { StashRow } from '../_lib/stash'
import YarnFavoriteStar from './YarnFavoriteStar'
import { compareFabric, type FabricMember } from '../_lib/fabric'
import { readQuery, writeQuery } from '../_lib/url-query'
import { MAX_STRANDS, MAX_YARNS, RULE_TEXT, estimateGauge, matchingSwatches, parseNeedle } from '../_lib/gauge-calc'

const SOURCE_LABEL: Record<Alternative['source'], string> = {
  own_swatch: 'Egen strikkeprøve', skaberglaede: 'Skaberglæde', pattern: 'Oppskriftens alternativ',
  drops: 'DROPS', yarn_info: 'Garnets opplysninger', same_gauge: 'Samme strikkefasthet', same_thickness: 'Samme tykkelse', same_metres: 'Samme løpelengde',
}

function yarnLabel(y: YarnRow): string {
  return [y.brand, y.name].filter(Boolean).join(' ') + (y.discontinued ? ' (utgått)' : '')
}

async function addYarn(brand: string, name: string): Promise<YarnRow> {
  const res = await fetch('/api/strikk/yarn', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand, name }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error ?? `Lagring feilet (${res.status})`)
  return j as YarnRow
}

const toNumber = (s: string) => { const n = Number(s.replace(',', '.')); return s.trim() && Number.isFinite(n) && n > 0 ? n : null }

// Type-ahead over the catalogue: every word somewhere in brand + name, in any order.
function YarnSearch({ yarns, picked, onPick, placeholder, onAddMissing }: {
  yarns: YarnRow[]
  picked: YarnRow | null
  onPick: (y: YarnRow | null) => void
  placeholder: string
  onAddMissing?: (query: string) => void
}) {
  const [query, setQuery] = useState('')
  const words = useMemo(() => spellingKey(query).split(' ').filter(Boolean), [query])
  const matches = useMemo(() => {
    if (picked || !words.length) return []
    return yarns.filter(y => { const hay = spellingKey(`${y.brand} ${y.name}`); return words.every(w => hay.includes(w)) }).slice(0, 8)
  }, [yarns, words, picked])
  return (
    <div className="relative">
      <input className="w-full px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" placeholder={placeholder}
        value={picked ? yarnLabel(picked) : query} onChange={e => { onPick(null); setQuery(e.target.value) }} />
      {matches.length > 0 && (
        <div className="absolute z-10 mt-1 w-full rounded-lg border border-stone-200 bg-white shadow-md max-h-64 overflow-y-auto">
          {matches.map(y => (
            <button key={y.id} onClick={() => { onPick(y); setQuery(yarnLabel(y)) }}
              className="block w-full text-left px-3 py-2 text-sm hover:bg-stone-50">{yarnLabel(y)}</button>
          ))}
        </div>
      )}
      {onAddMissing && query.trim() && !picked && matches.length === 0 && (
        <div className="mt-2 rounded-lg border border-dashed border-stone-300 px-3 py-2.5 flex items-center gap-2">
          <p className="text-sm text-stone-500 flex-1">Finnes ikke «{query.trim()}» i katalogen.</p>
          <button onClick={() => { onAddMissing(query.trim()); setQuery('') }} className="text-sm px-3 py-1.5 rounded-lg bg-stone-800 text-white">Legg til</button>
        </div>
      )}
    </div>
  )
}

// One yarn's fibre, meterage, skein weight, gauge and needle, with the fields that differ
// from the yarn being replaced marked.
function Facts({ yarn, target }: { yarn: YarnRow; target?: YarnRow | null }) {
  const facts = yarnFacts(yarn)
  const diff = target && target.id !== yarn.id ? factDiffs(target, yarn) : new Set()
  return (
    <dl data-facts className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
      {FACT_FIELDS.map(f => (
        <div key={f} className="contents">
          <dt className="text-stone-500">{FACT_LABEL[f]}</dt>
          <dd data-diff={diff.has(f) ? 'true' : undefined}
            className={`min-w-0 break-words ${diff.has(f) ? 'text-amber-900 bg-amber-100 rounded px-1 -mx-1 font-medium' : 'text-stone-800'}`}>
            {facts[f]}{diff.has(f) && <span className="sr-only"> (avviker)</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function AlternativeCard({ a, target, original, ownedByYarn, onYarnUpdated }: {
  a: Alternative
  target: YarnRow | null
  // The yarn or pair being replaced, for what the swap does to the fabric.
  original?: FabricMember[] | null
  ownedByYarn: Map<string, number>
  onYarnUpdated: (yarnId: string, patch: { favorite?: boolean | null; price_per_skein?: number | null }) => void
}) {
  const fabric = original?.length ? compareFabric(original, a.members) : null
  return (
    <li className="rounded-xl border border-stone-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs rounded-full bg-stone-100 text-stone-600 px-2 py-0.5">{SOURCE_LABEL[a.source]}</span>
      </div>
      <ul className="mt-2 flex flex-col gap-2">
        {a.members.map((m, j) => {
          const owned = ownedByYarn.get(m.yarn.id) ?? 0
          return (
            <li key={j}>
              <div className="flex items-center gap-2">
                <span className="text-sm text-stone-800 flex-1 min-w-0 break-words">
                  {yarnLabel(m.yarn)}{strandText(m)}
                  {owned > 0 && <span className="block text-xs text-emerald-700">Du har {owned} nøste{owned === 1 ? '' : 'r'} på lager</span>}
                </span>
                <YarnFavoriteStar yarnId={m.yarn.id} favorite={m.yarn.favorite} pricePerSkein={m.yarn.price_per_skein} fetchedPrice={m.yarn.pris_per_noste} fetchedSource={m.yarn.pris_kilde}
                  onChange={patch => onYarnUpdated(m.yarn.id, patch)} />
              </div>
              {/* A combination's members are not compared one by one with a single yarn. */}
              <Facts yarn={m.yarn} target={a.members.length === 1 && m.strands === 1 ? target : null} />
            </li>
          )
        })}
      </ul>
      {(a.members.length > 1 || a.members.some(m => m.strands > 1)) && (
        <p className="text-xs text-stone-600 mt-1.5">
          Sammen: {[a.gauge_stitches_10cm !== null && `${formatRange(a.gauge_stitches_10cm, a.gauge_stitches_10cm)} m/10 cm`, a.needle_mm !== null && `pinne ${fmt(a.needle_mm)} mm`].filter(Boolean).join(' · ') || 'strikkefasthet ikke oppgitt'}
        </p>
      )}
      {fabric && fabric.notes.length > 0 && (
        <p data-fabric className="text-xs text-amber-900 bg-amber-50 rounded px-2 py-1 mt-1.5 break-words">Uttrykk: {fabric.notes.join(' · ')}</p>
      )}
      {a.note && <p className="text-xs text-stone-500 mt-1 break-words">{a.note}</p>}
    </li>
  )
}

const fmt = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })

// Kalkulator: one to three catalogue yarns with strands and a needle → an estimated gauge
// (gauge-calc.ts), with Maria's own swatch of the same yarns and needle shown first.
function GaugeCalculator({ yarns, swatches, onSwatchSaved }: {
  yarns: YarnRow[]
  swatches: RawSwatch[]
  onSwatchSaved: (row: SwatchRow) => void
}) {
  const [rows, setRows] = useState<{ key: number; yarn: YarnRow | null; strands: number }[]>([{ key: 0, yarn: null, strands: 1 }])
  const [needleInput, setNeedleInput] = useState('')
  const [saving, setSaving] = useState<null | 'form' | 'busy'>(null)
  const [measured, setMeasured] = useState({ stitches: '', rows: '', notes: '' })
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)

  const chosen = rows.filter((r): r is { key: number; yarn: YarnRow; strands: number } => r.yarn !== null)
  const needle = parseNeedle(needleInput)
  const estimate = chosen.length ? estimateGauge(chosen.map(r => ({ yarn: r.yarn, strands: r.strands })), needle) : null
  const own = matchingSwatches(swatches, chosen.map(r => ({ yarnId: r.yarn.id, strands: r.strands })), needle)
  const ready = chosen.length > 0 && needle !== null && estimate !== null && (estimate.ok || !estimate.error.startsWith('Pinnen'))
  const update = (key: number, patch: Partial<{ yarn: YarnRow | null; strands: number }>) => {
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
    setSavedNote(null)
  }

  async function save() {
    setSaveError(null)
    setSaving('busy')
    try {
      const res = await fetch('/api/strikk/swatches', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          members: chosen.map(r => ({ yarn_id: r.yarn.id, strands: r.strands })), needle_mm: needle,
          gauge_stitches_10cm: measured.stitches, gauge_rows_10cm: measured.rows, notes: measured.notes,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error ?? `Lagring feilet (${res.status})`)
      onSwatchSaved(j as SwatchRow)
      setSaving(null)
      setMeasured({ stitches: '', rows: '', notes: '' })
      setSavedNote('Strikkeprøven er lagret og brukes neste gang du velger samme garn og pinne.')
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Noe gikk galt')
      setSaving('form')
    }
  }

  return (
    <section data-calculator className="flex flex-col gap-3">
      <p className="text-sm text-stone-600">Velg garnene som strikkes sammen, antall tråder av hvert og pinnen du vil bruke.</p>
      {rows.map((r, i) => (
        <div key={r.key} className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <YarnSearch yarns={yarns} picked={r.yarn} onPick={y => update(r.key, { yarn: y })} placeholder={i === 0 ? 'Garn' : 'Garn nr. ' + (i + 1)} />
          </div>
          <select aria-label="Antall tråder" value={r.strands} onChange={e => update(r.key, { strands: Number(e.target.value) })}
            className="shrink-0 px-2 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm">
            {Array.from({ length: MAX_STRANDS }, (_, k) => k + 1).map(n => <option key={n} value={n}>{n} {n === 1 ? 'tråd' : 'tråder'}</option>)}
          </select>
          {rows.length > 1 && (
            <button aria-label="Fjern garnet" onClick={() => { setRows(rs => rs.filter(x => x.key !== r.key)); setSavedNote(null) }}
              className="shrink-0 px-2 py-2 text-stone-400 hover:text-red-500">✕</button>
          )}
        </div>
      ))}
      {rows.length < MAX_YARNS && (
        <button onClick={() => setRows(rs => [...rs, { key: Math.max(...rs.map(x => x.key)) + 1, yarn: null, strands: 1 }])}
          className="self-start text-sm text-[#8B6340] underline">+ Legg til garn</button>
      )}
      <label className="text-sm text-stone-700 flex items-center gap-2">
        Pinne
        <input className="w-24 px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" inputMode="decimal" placeholder="mm"
          value={needleInput} onChange={e => { setNeedleInput(e.target.value); setSavedNote(null) }} />
        mm
      </label>

      {own.length > 0 && needle !== null && (
        <div data-own-swatch className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-3">
          <p className="text-xs uppercase tracking-wide text-emerald-800">Din strikkeprøve</p>
          {own.map((s, i) => (
            <p key={i} className="text-sm text-stone-800 mt-0.5">
              {s.gauge_stitches_10cm !== null ? fmt(s.gauge_stitches_10cm) : '?'} masker{s.gauge_rows_10cm !== null ? ` × ${fmt(s.gauge_rows_10cm)} pinner/omganger` : ''} per 10 cm på pinne {fmt(needle)} mm
              {s.created_at && <span className="text-stone-500"> · målt {new Date(s.created_at).toLocaleDateString('nb-NO')}</span>}
              {s.notes && <span className="text-stone-500"> · {s.notes}</span>}
            </p>
          ))}
        </div>
      )}

      {estimate && ready && (estimate.ok ? (
        <div data-estimate className="rounded-xl border border-stone-200 bg-white p-3">
          <p className="text-xs uppercase tracking-wide text-stone-500">Anslag</p>
          <p className="text-lg text-stone-800">ca. {estimate.gauge} masker per 10 cm <span className="text-sm text-stone-500">({estimate.low}–{estimate.high})</span></p>
          <p className="text-sm text-stone-700">Naturlig pinne for kombinasjonen: ca. {fmt(estimate.naturalNeedle)} mm</p>
          {estimate.neutral.length > 0 && (
            <p className="text-xs text-stone-600 mt-1">{estimate.neutral.join(' og ')} er tatt med uten å endre utregningen: påvirker ikke strikkefastheten etter katalogen.</p>
          )}
          <p className="text-xs text-stone-500 mt-2">{RULE_TEXT}</p>
          <p className="text-xs text-stone-500 mt-1">Dette er et anslag, ikke en målt strikkeprøve.</p>
        </div>
      ) : (
        <p data-estimate-error className="text-sm text-amber-800 bg-amber-50 rounded-lg px-3 py-2">{estimate.error}</p>
      ))}
      {chosen.length > 0 && needleInput.trim() && needle === null && <p className="text-sm text-amber-800">Pinnen må være et tall i mm.</p>}

      {chosen.length > 0 && needle !== null && estimate !== null && (estimate.ok || !estimate.error.startsWith('Pinnen')) && (saving === null ? (
        <button onClick={() => { setSaving('form'); setSavedNote(null) }} className="self-start text-sm px-3 py-2 rounded-lg border border-stone-300 bg-white text-stone-800">
          Lagre som strikkeprøve
        </button>
      ) : (
        <div data-save-swatch className="rounded-xl border border-stone-200 bg-stone-50 p-3 flex flex-col gap-2">
          <p className="text-sm text-stone-700">Det du faktisk målte, på pinne {fmt(needle)} mm:</p>
          <div className="flex flex-wrap gap-2">
            <input className="w-32 px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" inputMode="decimal" placeholder="Masker/10 cm"
              value={measured.stitches} onChange={e => setMeasured(m => ({ ...m, stitches: e.target.value }))} />
            <input className="w-40 px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" inputMode="decimal" placeholder="Pinner/omg. (valgfritt)"
              value={measured.rows} onChange={e => setMeasured(m => ({ ...m, rows: e.target.value }))} />
          </div>
          <input className="px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" placeholder="Notat (valgfritt)"
            value={measured.notes} onChange={e => setMeasured(m => ({ ...m, notes: e.target.value }))} />
          {saveError && <p className="text-sm text-red-600">{saveError}</p>}
          <div className="flex gap-2">
            <button disabled={saving === 'busy'} onClick={() => void save()} className="text-sm px-3 py-2 rounded-lg bg-stone-800 text-white disabled:opacity-50">
              {saving === 'busy' ? 'Lagrer …' : 'Lagre'}
            </button>
            <button onClick={() => { setSaving(null); setSaveError(null) }} className="text-sm px-3 py-2 rounded-lg text-stone-600">Avbryt</button>
          </div>
        </div>
      ))}
      {savedNote && <p className="text-sm text-emerald-700">{savedNote}</p>}
    </section>
  )
}

// A thread swap: the threads after the swap, what was swapped for what and why, and the fabric.
function SwapCard({ s, ownedByYarn }: { s: ThreadSwap; ownedByYarn: Map<string, number> }) {
  return (
    <li className="rounded-xl border border-stone-200 bg-white p-3">
      <p className="text-sm text-stone-800 break-words">
        {s.members.map((m, i) => {
          const owned = ownedByYarn.get(m.yarn.id) ?? 0
          return <span key={i}>{i > 0 && ' + '}{yarnLabel(m.yarn)}{strandText(m)}{owned > 0 && <span className="text-emerald-700"> ({owned} på lager)</span>}</span>
        })}
      </p>
      {s.swaps.map((w, i) => (
        <div key={i} className="mt-1.5">
          <p className="text-xs text-stone-500">Bytter {yarnLabel(w.from)} → {yarnLabel(w.to)} <span className="rounded-full bg-stone-100 text-stone-600 px-2 py-0.5 ml-1">{SOURCE_LABEL[w.source]}</span></p>
          <Facts yarn={w.to} target={w.from} />
        </div>
      ))}
      <p data-fabric className={`text-xs rounded px-2 py-1 mt-1.5 break-words ${s.fabric.notes.length ? 'text-amber-900 bg-amber-50' : 'text-emerald-900 bg-emerald-50'}`}>
        Uttrykk: {s.fabric.notes.length ? s.fabric.notes.join(' · ') : 'som originalen'}
      </p>
    </li>
  )
}

// Hits for a yarn or a pair, grouped by where they come from: the recipe's own yarn, the
// recipe's own alternative, a suggestion from the app (with its source), or a thread swap.
function RecipeHitList({ hits, byPair, onOpenPair, onOpenSingle, ownedByYarn }: {
  hits: RecipeForYarn<FilterRecipe>[]
  byPair: boolean
  onOpenPair: (members: PairMember[], recipeId: string, group: number) => void
  onOpenSingle: (yarnId: string) => void
  ownedByYarn: Map<string, number>
}) {
  const grouped = new Map<HitGroup, RecipeForYarn<FilterRecipe>[]>()
  for (const r of hits) {
    const g = HIT_GROUP[r.best.source]
    grouped.set(g, [...(grouped.get(g) ?? []), r])
  }
  return (
    <section data-recipe-hits className="flex flex-col gap-3">
      <h3 className="font-serif text-lg text-stone-700">Oppskrifter {byPair ? 'paret' : 'garnet'} kan brukes til ({hits.length})</h3>
      {hits.length === 0 && <p className="text-sm text-stone-500">Ingen oppskrifter funnet.</p>}
      {(['recommended', 'pattern', 'alternatives', 'threadSwap'] as const).map(g => grouped.get(g) && (
        <div key={g} data-hit-group={g} className="flex flex-col gap-1.5">
          <h4 className="text-sm font-semibold text-stone-600">{HIT_GROUP_LABEL[g]} ({grouped.get(g)!.length})</h4>
          <ul className="flex flex-col gap-1.5">
            {grouped.get(g)!.map(({ recipe, best }) => {
              if (g === 'threadSwap' && best.swap) {
                const owned = (y: YarnRow) => ownedByYarn.get(y.id) ?? 0
                return (
                  <li key={recipe.id} className="rounded-lg border border-stone-200 bg-white px-3 py-2 flex flex-col gap-0.5">
                    <Link href={`/strikk/oppskrifter/${recipe.id}`} className="text-sm text-stone-800 min-w-0 truncate hover:underline">{recipe.title}</Link>
                    <p className="text-xs text-stone-500">
                      Bytter {best.swap.changed.map((c, i) => `${i > 0 ? ', ' : ''}${yarnLabel(c.from)} → ${yarnLabel(c.to)}`).join('')}
                      {best.swap.unchanged.length > 0 && `, ${best.swap.unchanged.map(y => `${yarnLabel(y)}${owned(y) > 0 ? ` (${owned(y)} på lager)` : ''}`).join(' + ')} blir stående`}
                    </p>
                    <p data-fabric className={`text-xs rounded px-2 py-1 mt-0.5 break-words ${best.swap.fabric.notes.length ? 'text-amber-900 bg-amber-50' : 'text-emerald-900 bg-emerald-50'}`}>
                      Uttrykk: {best.swap.fabric.notes.length ? best.swap.fabric.notes.join(' · ') : 'som originalen'} · strikkefastheten er ikke prøvd
                    </p>
                  </li>
                )
              }
              const pairLines = recipe.strikk_yarn_line.filter(l => l.color_group === best.colorGroup)
              const canOpenPair = !byPair && best.heldTogether && pairLines.length > 1 && pairLines.every(l => l.yarn_id)
              const canOpenSingle = !byPair && !best.heldTogether && pairLines.length === 1 && pairLines[0].yarn_id && best.source !== 'recommended'
              return (
                <li key={recipe.id} className="rounded-lg border border-stone-200 bg-white px-3 py-2 flex flex-col gap-0.5">
                  <Link href={`/strikk/oppskrifter/${recipe.id}`} className="text-sm text-stone-800 min-w-0 truncate hover:underline">{recipe.title}</Link>
                  <p className="text-xs text-stone-500">
                    {best.source === 'recommended' ? `Oppskriften bruker ${byPair ? 'dette paret' : 'dette garnet'}` : `I stedet for ${best.instead.join(' + ')}`}
                    {best.source !== 'recommended' && best.source !== 'pattern' && ` · ${HIT_SOURCE_LABEL[best.source].toLowerCase()}`}
                    {best.with.length > 0 && ` · sammen med ${best.with.join(' + ')}`}
                    {!byPair && best.heldTogether && best.source === 'recommended' && ' · med følgetråd'}
                  </p>
                  {canOpenPair && (
                    <button onClick={() => onOpenPair(pairLines.map(l => ({ yarnId: l.yarn_id!, strands: l.strands ?? 1 })), recipe.id, best.colorGroup)}
                      className="text-xs text-[#8B6340] underline self-start">Finn alternativer til paret</button>
                  )}
                  {canOpenSingle && (
                    <button onClick={() => onOpenSingle(pairLines[0].yarn_id!)}
                      className="text-xs text-[#8B6340] underline self-start">Finn alternativer til fargen</button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}

type Goal = 'yarn' | 'recipes' | 'calc'
type SearchBy = 'yarn' | 'gauge'
// In the address: ?finn=oppskrifter|kalkulator&sok=fasthet&t1=<id>&t2=<id>&fasthet=…&parfasthet=…,
// and from a recipe &pair=…&recipe=…&group=…. The defaults (Finn garn, søk på garn) are left out.
const GOAL_PARAM: Record<Goal, string | null> = { yarn: null, recipes: 'oppskrifter', calc: 'kalkulator' }

// «Alternativ»: finn garn (alternativer til et garn, et par eller en strikkefasthet), finn
// oppskrifter (hva garnet, paret eller strikkefastheten kan brukes til), eller kalkulatoren
// (anslått strikkefasthet for garn strikket sammen). Tråd 2 er følgetråden; uten den er det
// et søk på ett garn. Oppskriftstreffene deles i originalgarn, oppskriftens eget alternativ
// og forslag fra appen (yarn-recipes.ts, samme regel som garnfilteret i Oppskrifter).
export default function YarnAlternatives({ yarns, stash, onYarnUpdated, onYarnAdded }: {
  yarns: YarnRow[]
  stash: StashRow[] | null
  onYarnUpdated: (yarnId: string, patch: { favorite?: boolean | null; price_per_skein?: number | null }) => void
  onYarnAdded: (yarn: YarnRow) => void
}) {
  const [goal, setGoal] = useState<Goal>('yarn')
  const [by, setBy] = useState<SearchBy>('yarn')
  const [thread1, setThread1] = useState<YarnRow | null>(null)
  const [thread2, setThread2] = useState<YarnRow | null>(null)
  const [showThread2, setShowThread2] = useState(false)
  // A pair opened from a recipe: its yarns, and the recipe and colour whose gauge it uses.
  const [linked, setLinked] = useState<{ members: PairMember[]; recipeId: string | null; group: string | null } | null>(null)
  const [pairGaugeInput, setPairGaugeInput] = useState('')
  const [gauge, setGauge] = useState('')
  const [combos, setCombos] = useState<RawCombo[]>([])
  const [swatches, setSwatches] = useState<RawSwatch[]>([])
  const [recipes, setRecipes] = useState<FilterRecipe[]>([])
  const [addError, setAddError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('strikk_yarn_combo').select(COMBO_SELECT),
      supabase.from('strikk_swatch').select(SWATCH_SELECT),
      supabase.from('strikk_oppskrift').select(RECIPE_FILTER_SELECT),
    ]).then(([c, s, r]) => {
      if (cancelled) return
      if (!c.error) setCombos((c.data as unknown as ComboRow[] ?? []).map(comboFromRow))
      if (!s.error) setSwatches((s.data as unknown as SwatchRow[] ?? []).map(swatchFromRow))
      if (!r.error) setRecipes((r.data ?? []) as unknown as FilterRecipe[])
    })
    return () => { cancelled = true }
  }, [])

  // The search comes back from the address once the catalogue is in (the threads are ids).
  const restored = useRef(false)
  // Set in the render after the restore, so the address is never written from the empty
  // defaults first (which would drop the pair from it).
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (restored.current || yarns.length === 0) return
    restored.current = true
    const q = readQuery()
    const find = (id: string | null) => (id ? yarns.find(y => y.id === id) ?? null : null)
    const goalParam = q.get('finn')
    /* eslint-disable react-hooks/set-state-in-effect -- read from the address once, after the first render */
    setGoal(goalParam === 'oppskrifter' ? 'recipes' : goalParam === 'kalkulator' ? 'calc' : 'yarn')
    setBy(q.get('sok') === 'fasthet' ? 'gauge' : 'yarn')
    setThread1(find(q.get('t1')))
    const t2 = find(q.get('t2'))
    setThread2(t2)
    setShowThread2(!!t2)
    setGauge(q.get('fasthet') ?? '')
    setPairGaugeInput(q.get('parfasthet') ?? '')
    const members = parsePair(q.get('pair'))
    if (members.length >= 2) setLinked({ members, recipeId: q.get('recipe'), group: q.get('group') })
    setReady(true)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [yarns])

  useEffect(() => {
    if (!ready) return
    writeQuery({
      finn: GOAL_PARAM[goal], sok: by === 'gauge' ? 'fasthet' : null,
      t1: thread1?.id ?? null, t2: thread2?.id ?? null, fasthet: gauge, parfasthet: pairGaugeInput,
      pair: linked ? formatPair(linked.members) : null, recipe: linked?.recipeId ?? null, group: linked?.group ?? null,
    })
  }, [ready, goal, by, thread1, thread2, gauge, pairGaugeInput, linked])

  function openPair(members: PairMember[], recipeId: string, group: number) {
    setLinked({ members, recipeId, group: String(group) })
    setGoal('yarn')
    setBy('yarn')
    // A new history entry, so the back button returns to the recipe list it came from.
    window.history.pushState(null, '', `/strikk/garnlager?tab=alternativ&pair=${formatPair(members)}&recipe=${recipeId}&group=${group}`)
  }

  const byId = useMemo(() => new Map(yarns.map(y => [y.id, y])), [yarns])

  function openSingle(yarnId: string) {
    setLinked(null)
    setThread1(byId.get(yarnId) ?? null)
    setThread2(null)
    setShowThread2(false)
    setGoal('yarn')
    setBy('yarn')
    // A new history entry, so the back button returns to the recipe list it came from.
    window.history.pushState(null, '', `/strikk/garnlager?tab=alternativ&t1=${yarnId}`)
  }

  const ownedByYarn = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of stash ?? []) {
      if (r.status !== 'godkjent' || !r.yarn_id) continue
      m.set(r.yarn_id, (m.get(r.yarn_id) ?? 0) + r.skein_count)
    }
    return m
  }, [stash])
  const ownedFirst = (list: Alternative[]) => {
    const owned = (a: Alternative) => a.members.some(m => (ownedByYarn.get(m.yarn.id) ?? 0) > 0)
    return [...list].sort((a, b) => Number(owned(b)) - Number(owned(a)))
  }
  const ctx = useMemo(() => ({ catalogue: byId, combos, swatches }), [byId, combos, swatches])

  const searching = goal !== 'calc'
  const byYarn = searching && by === 'yarn'
  const byGauge = searching && by === 'gauge'

  // ── One yarn: tråd 1 alone ──
  const single = byYarn && !linked && thread1 && !thread2 ? thread1 : null
  const yarnAlternatives = useMemo<Alternative[] | null>(() => {
    if (goal !== 'yarn' || !single) return null
    // The yarn's whole gauge range (Tilia 24–32 also finds Friendly at 32), not its middle.
    return rankAlternatives({
      targetGauge: single.gauge_stitches_min, targetGaugeMax: single.gauge_stitches_max,
      targetFibre: mainFibre(single.fibers), targetYarn: single, excludeYarnId: single.id,
      catalogue: yarns, combos, swatches, patternAlternativeYarnIds: [],
      original: [{ yarn: single, strands: 1 }], owned: ownedByYarn,
    })
  }, [goal, single, yarns, combos, swatches, ownedByYarn])
  const singleRecipeHits = useMemo(() => (goal === 'recipes' && single ? recipesForYarn(recipes, single.id, ctx, ownedByYarn) : null),
    [goal, single, recipes, ctx, ownedByYarn])

  // ── A pair: tråd 1 + tråd 2, or a pair opened from a recipe ──
  const linkedPair = byYarn ? linked?.members ?? null : null
  const pair: PairMember[] | null = !byYarn ? null
    : linkedPair ?? (thread1 && thread2 ? [{ yarnId: thread1.id, strands: 1 }, { yarnId: thread2.id, strands: 1 }] : null)
  const pairKey = pair ? formatPair(pair) : null
  const pairFabric: FabricMember[] | null = pair?.every(m => byId.has(m.yarnId))
    ? pair.map(m => ({ yarn: byId.get(m.yarnId)!, strands: m.strands })) : null
  const pairRecipe = linked?.recipeId ? recipes.find(r => r.id === linked.recipeId) ?? null : null
  const recipeGauge = pairRecipe?.gauge_stitches_10cm !== undefined && pairRecipe?.gauge_stitches_10cm !== null ? Number(pairRecipe.gauge_stitches_10cm) : null
  const tableGauge = pair ? pairGaugeWithSource(pair, combos, swatches) : null
  const typedGauge = toNumber(pairGaugeInput)
  const resolvedPairGauge: (SourcedGauge & { from: string }) | null = linkedPair && recipeGauge !== null ? { value: recipeGauge, source: 'same_gauge', from: 'oppskriften' }
    : tableGauge ? { ...tableGauge, from: tableGauge.source === 'own_swatch' ? 'strikkeprøven din' : 'kombinasjonstabellene' }
    : typedGauge !== null ? { value: typedGauge, source: 'same_gauge', from: 'det du skrev inn' } : null
  // The pattern's own alternatives: for the whole colour (with strands) go with the other
  // combinations and single yarns, those for one thread («bytt ut Paia med Sunday») are swaps.
  const pairPattern = useMemo(() => {
    if (!pairRecipe || linked?.group === null || linked?.group === undefined) return { whole: [], perThread: [] }
    return patternAltsForColour(pairRecipe, Number(linked.group))
  }, [pairRecipe, linked])
  const pairResult = useMemo(() => {
    if (goal !== 'yarn' || !pair || !resolvedPairGauge) return null
    return pairAlternatives({ members: pair, gauge: resolvedPairGauge.value, catalogue: yarns, combos, swatches, patternAlternatives: pairPattern.whole, owned: ownedByYarn })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, pairKey, resolvedPairGauge?.value, yarns, combos, swatches, pairPattern, ownedByYarn])
  // Needs no gauge for the pair: each thread is matched on its own.
  const swaps = useMemo(() => (goal === 'yarn' && pair ? threadSwaps({ members: pair, catalogue: yarns, perThread: pairPattern.perThread, owned: ownedByYarn }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [goal, pairKey, yarns, pairPattern, ownedByYarn])
  const pairRecipeHits = useMemo(() => {
    if (goal !== 'recipes' || !pair) return null
    return recipesForPair(recipes, pair, ctx, resolvedPairGauge, ownedByYarn)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, pairKey, resolvedPairGauge?.value, resolvedPairGauge?.source, recipes, ctx, ownedByYarn])

  // ── Gauge ──
  // Yarns: the whole catalogue within ±1 stitch, any fibre (searchByGauge), grouped: the same
  // gauge first, then ranges that cover it, then within ±1. Yarns in the stash first within a
  // group. Recipes: knitted at the gauge, then within ±1.
  const gaugeQuery = byGauge ? parseGaugeQuery(gauge) : null
  const gaugeHits = useMemo(() => {
    if (goal !== 'yarn' || !gaugeQuery) return null
    const hits = searchByGauge({ query: gaugeQuery, catalogue: yarns, combos, swatches })
    return GAUGE_GROUPS.map(group => ({ group, alternatives: ownedFirst(hits.filter(h => h.group === group).map(h => h.alternative)) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, gaugeQuery?.min, gaugeQuery?.max, yarns, combos, swatches, ownedByYarn])
  const gaugeRecipes = useMemo(() => (goal === 'recipes' && gaugeQuery ? recipesForGauge(recipes, gaugeQuery) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [goal, gaugeQuery?.min, gaugeQuery?.max, recipes])
  const gaugeText = gaugeQuery ? (gaugeQuery.min === gaugeQuery.max ? fmt(gaugeQuery.min) : `${fmt(gaugeQuery.min)}–${fmt(gaugeQuery.max)}`) : ''
  const GROUP_LABEL: Record<GaugeGroup, string> = {
    equal: `Lik strikkefasthet (${gaugeText} m)`, covers: `Spenn som dekker ${gaugeText} m`, near: 'Innen ±1 maske',
  }

  async function handleAdd(query: string) {
    const [brand, ...rest] = query.split(' ')
    setAddError(null)
    try {
      const yarn = await addYarn(rest.length ? brand : '', rest.join(' ') || brand)
      onYarnAdded(yarn)
      setThread1(yarn)
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Noe gikk galt')
    }
  }

  const segment = (active: boolean) =>
    `px-3 py-1.5 text-sm rounded-lg font-medium transition-colors ${active ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'}`
  const owned = (y: YarnRow) => ownedByYarn.get(y.id) ?? 0

  return (
    <div className="flex flex-col gap-4 max-w-2xl">
      <div role="tablist" aria-label="Hva vil du finne" className="flex flex-wrap gap-1 p-1 bg-stone-100 rounded-xl w-fit max-w-full">
        {([['yarn', 'Finn garn'], ['recipes', 'Finn oppskrifter'], ['calc', 'Kalkulator']] as const).map(([g, label]) => (
          <button key={g} role="tab" aria-selected={goal === g} onClick={() => setGoal(g)} className={segment(goal === g)}>{label}</button>
        ))}
      </div>

      {searching && (
        <div className="flex items-center gap-2 text-sm text-stone-600">
          Søk på
          <div role="radiogroup" aria-label="Søk på" className="flex gap-1 p-0.5 bg-stone-100 rounded-lg">
            {([['yarn', 'Garn'], ['gauge', 'Strikkefasthet']] as const).map(([b, label]) => (
              <button key={b} role="radio" aria-checked={by === b} onClick={() => setBy(b)}
                className={`px-2.5 py-1 text-sm rounded-md transition-colors ${by === b ? 'bg-white text-stone-800 shadow-sm' : 'text-stone-500'}`}>{label}</button>
            ))}
          </div>
        </div>
      )}

      {byYarn && !linked && (
        <div data-threads className="flex flex-col gap-2">
          <div>
            <p className="text-xs text-stone-500 mb-1">Tråd 1</p>
            <YarnSearch yarns={yarns} picked={thread1} onPick={setThread1} placeholder="Skriv inn et garn, f.eks. Sandnes Garn Sunday"
              onAddMissing={q => void handleAdd(q)} />
          </div>
          {showThread2 ? (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs text-stone-500">Tråd 2 (følgetråd)</p>
                <button onClick={() => { setShowThread2(false); setThread2(null) }} className="text-xs text-stone-500 underline">Fjern tråd 2</button>
              </div>
              <YarnSearch yarns={yarns} picked={thread2} onPick={setThread2} placeholder="F.eks. Sandnes Garn Tynn Silk Mohair" />
            </div>
          ) : (
            <button onClick={() => setShowThread2(true)} className="self-start text-sm text-[#8B6340] underline">+ Tråd 2 (følgetråd)</button>
          )}
        </div>
      )}
      {byGauge && (
        <input className="w-full sm:w-64 px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" inputMode="decimal"
          placeholder="Masker per 10 cm, f.eks. 22 eller 20–22" value={gauge} onChange={e => setGauge(e.target.value)} />
      )}
      {addError && <p className="text-sm text-red-600">{addError}</p>}

      {/* ── One yarn ── */}
      {single && (
        <section data-target className="rounded-xl border-2 border-stone-300 bg-stone-50 p-3">
          <p className="text-xs uppercase tracking-wide text-stone-500">{goal === 'yarn' ? 'Garnet som skal byttes ut' : 'Garnet'}</p>
          <p className="text-sm font-medium text-stone-800 mt-0.5">{yarnLabel(single)}</p>
          {owned(single) > 0 && <p className="text-xs text-emerald-700">Du har {owned(single)} nøste{owned(single) === 1 ? '' : 'r'} på lager</p>}
          {single.status === 'draft' && <p className="text-xs text-stone-500">Ikke slått opp ennå, så det gir ingen treff fra katalogen.</p>}
          <Facts yarn={single} />
        </section>
      )}
      {single && goal === 'yarn' && (
        <section className="flex flex-col gap-2">
          <h3 className="font-serif text-lg text-stone-700">Alternativer</h3>
          {yarnAlternatives && yarnAlternatives.length === 0 && <p className="text-sm text-stone-500">Ingen alternativer funnet.</p>}
          <ul className="flex flex-col gap-2">
            {ownedFirst(yarnAlternatives ?? []).map((a, i) => (
              <AlternativeCard key={i} a={a} target={single} original={[{ yarn: single, strands: 1 }]} ownedByYarn={ownedByYarn} onYarnUpdated={onYarnUpdated} />
            ))}
          </ul>
        </section>
      )}
      {singleRecipeHits && <RecipeHitList hits={singleRecipeHits} byPair={false} onOpenPair={openPair} onOpenSingle={openSingle} ownedByYarn={ownedByYarn} />}

      {/* ── A pair ── */}
      {pair && (
        <section data-target className="rounded-xl border-2 border-stone-300 bg-stone-50 p-3">
          <p className="text-xs uppercase tracking-wide text-stone-500">{goal === 'yarn' ? 'Paret som skal byttes ut' : 'Paret'}{pairRecipe ? ` (${pairRecipe.title})` : ''}</p>
          {pair.map((m, i) => {
            const y = byId.get(m.yarnId)
            return (
              <div key={i} className="mt-1.5">
                <p className="text-sm font-medium text-stone-800">{i === 0 ? 'Tråd 1' : 'Tråd 2'}: {y ? yarnLabel(y) : 'ukjent garn'}{m.strands > 1 ? ` (${m.strands} tråder)` : ''}</p>
                {y && owned(y) > 0 && <p className="text-xs text-emerald-700">Du har {owned(y)} nøste{owned(y) === 1 ? '' : 'r'} på lager</p>}
                {y && <Facts yarn={y} />}
              </div>
            )
          })}
          {resolvedPairGauge && (resolvedPairGauge.from !== 'det du skrev inn') ? (
            <p className="text-xs text-stone-700 mt-2">Sammen: {formatRange(resolvedPairGauge.value, resolvedPairGauge.value)} m/10 cm (fra {resolvedPairGauge.from})</p>
          ) : (
            <label className="block text-xs text-stone-700 mt-2">
              Strikkefastheten for paret finnes verken i oppskriften, strikkeprøvene eller kombinasjonstabellene. Skriv den inn{goal === 'recipes' ? ' for å få forslag utover oppskrifter som bruker paret' : ''}:
              <input className="mt-1 w-40 px-3 py-2 rounded-lg border border-stone-200 bg-white text-base sm:text-sm" inputMode="decimal"
                placeholder="Masker per 10 cm" value={pairGaugeInput} onChange={e => setPairGaugeInput(e.target.value)} />
            </label>
          )}
          {linkedPair && <button onClick={() => setLinked(null)} className="mt-2 text-xs text-stone-500 underline">Velg et annet par</button>}
        </section>
      )}
      {pairResult && (
        <section className="flex flex-col gap-2">
          <h3 className="font-serif text-lg text-stone-700">Andre trådkombinasjoner ({pairResult.combinations.length})</h3>
          {pairResult.combinations.length === 0 && <p className="text-sm text-stone-500">Ingen funnet.</p>}
          <ul className="flex flex-col gap-2">
            {ownedFirst(pairResult.combinations).map((a, i) => <AlternativeCard key={i} a={a} target={null} original={pairFabric} ownedByYarn={ownedByYarn} onYarnUpdated={onYarnUpdated} />)}
          </ul>
        </section>
      )}
      {swaps && (
        <section data-thread-swaps className="flex flex-col gap-2">
          <h3 className="font-serif text-lg text-stone-700">Trådbytte ({swaps.length})</h3>
          <p className="text-xs text-stone-500">Én eller begge trådene byttet med garn av samme hovedfiber. Strikkefastheten for kombinasjonen er ikke prøvd: strikk en prøvelapp.</p>
          {swaps.length === 0 && <p className="text-sm text-stone-500">Ingen funnet.</p>}
          <ul className="flex flex-col gap-2">
            {swaps.map((s, i) => <SwapCard key={i} s={s} ownedByYarn={ownedByYarn} />)}
          </ul>
        </section>
      )}
      {pairResult && (
        <>
          <section className="flex flex-col gap-2">
            <h3 className="font-serif text-lg text-stone-700">Enkeltgarn med samme strikkefasthet ({pairResult.singles.length})</h3>
            {pairResult.singles.length === 0 && <p className="text-sm text-stone-500">Ingen funnet.</p>}
            <ul className="flex flex-col gap-2">
              {ownedFirst(pairResult.singles).map((a, i) => <AlternativeCard key={i} a={a} target={byId.get(pair![0].yarnId) ?? null} original={pairFabric} ownedByYarn={ownedByYarn} onYarnUpdated={onYarnUpdated} />)}
            </ul>
          </section>
        </>
      )}
      {pairRecipeHits && <RecipeHitList hits={pairRecipeHits} byPair onOpenPair={openPair} onOpenSingle={openSingle} ownedByYarn={ownedByYarn} />}

      {goal === 'calc' && (
        <GaugeCalculator yarns={yarns} swatches={swatches}
          onSwatchSaved={row => setSwatches(s => [...s, swatchFromRow(row)])} />
      )}

      {/* ── Gauge ── */}
      {byGauge && gauge.trim() !== '' && !gaugeQuery && (
        <p className="text-sm text-amber-800">Skriv masker per 10 cm som et tall (22) eller et spenn (20–22).</p>
      )}
      {gaugeHits && (
        <section data-gauge-hits className="flex flex-col gap-4">
          {gaugeHits.every(g => g.alternatives.length === 0) && <p className="text-sm text-stone-500">Ingen garn i katalogen innen ±1 maske.</p>}
          {gaugeHits.filter(g => g.alternatives.length > 0).map(({ group, alternatives }) => (
            <div key={group} className="flex flex-col gap-2">
              <h3 className="font-serif text-lg text-stone-700">{GROUP_LABEL[group]} ({alternatives.length})</h3>
              <ul className="flex flex-col gap-2">
                {alternatives.map((a, i) => <AlternativeCard key={i} a={a} target={null} ownedByYarn={ownedByYarn} onYarnUpdated={onYarnUpdated} />)}
              </ul>
            </div>
          ))}
        </section>
      )}
      {gaugeRecipes && (
        <section data-gauge-recipes className="flex flex-col gap-3">
          <h3 className="font-serif text-lg text-stone-700">Oppskrifter på {gaugeText} masker ({gaugeRecipes.length})</h3>
          {gaugeRecipes.length === 0 && <p className="text-sm text-stone-500">Ingen oppskrifter innen ±1 maske.</p>}
          {(['equal', 'near'] as const).map(g => {
            const list = gaugeRecipes.filter(r => r.group === g)
            if (!list.length) return null
            return (
              <div key={g} className="flex flex-col gap-1.5">
                <h4 className="text-sm font-semibold text-stone-600">{g === 'equal' ? 'Samme strikkefasthet' : 'Innen ±1 maske'} ({list.length})</h4>
                <ul className="flex flex-col gap-1.5">
                  {list.map(({ recipe, gauge: g2 }) => (
                    <li key={recipe.id} className="rounded-lg border border-stone-200 bg-white px-3 py-2 flex flex-col gap-0.5">
                      <Link href={`/strikk/oppskrifter/${recipe.id}`} className="text-sm text-stone-800 min-w-0 truncate hover:underline">{recipe.title}</Link>
                      <p className="text-xs text-stone-500">{fmt(g2)} m/10 cm · originalgarn: {recipeYarnSummary(recipe, byId) || 'ikke oppgitt'}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </section>
      )}
    </div>
  )
}
