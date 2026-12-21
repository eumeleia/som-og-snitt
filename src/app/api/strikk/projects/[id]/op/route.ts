import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { applyOps, isChartLinkOp, type Op, type DocState } from '@/app/strikk/_lib/markup-ops'
import { applyCounterOps, counterTablesExist, isCounterOp, isNoteOp, supabaseCounterDb } from '@/app/strikk/_lib/counter-store'
import { chartLinksExist } from '@/app/strikk/_lib/chart-store'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

const MAX_ATTEMPTS = 5

// Strokes: les–flett–skriv mot versjonen, så to enheter som skriver samtidig på samme
// prosjekt ikke overskriver hverandres streker. Tellere og radnotater ligger i egne tabeller
// (migrasjon 034) og skrives rett dit; før migrasjonen er kjørt, ligger tellerne i jsonb
// sammen med strekene som før, og radnotater kan ikke lagres. Koblinger fra diagram til teller
// ligger i strikk_project.chart_links (migrasjon 040) og skrives med strekene, under samme
// versjonslås; før migrasjonen er kjørt, forkastes de.
export async function POST(req: NextRequest, ctx: RouteContext<'/api/strikk/projects/[id]/op'>) {
  try {
    const { id } = await ctx.params
    const { ops } = await req.json() as { ops?: Op[] }
    if (!Array.isArray(ops) || ops.length === 0) {
      return NextResponse.json({ error: 'ops er påkrevd' }, { status: 400 })
    }

    const tables = await counterTablesExist(supabaseAdmin)
    const links = ops.some(isChartLinkOp) && await chartLinksExist(supabaseAdmin)
    const jsonbOps = (tables ? ops.filter(op => !isCounterOp(op)) : ops.filter(op => !isNoteOp(op)))
      .filter(op => links || !isChartLinkOp(op))
    let counters: unknown = undefined
    let notes: unknown = undefined

    if (jsonbOps.length > 0 || !tables) {
      const result = await applyToRow(id, jsonbOps, links)
      if (result instanceof NextResponse) return result
      if (!tables) counters = result.counters
    }

    if (tables) {
      const { data: exists, error } = await supabaseAdmin.from('strikk_project').select('id').eq('id', id).maybeSingle()
      if (error) return NextResponse.json({ error: `Klarte ikke lese prosjektet: ${error.message}` }, { status: 500 })
      if (!exists) return NextResponse.json({ error: `Fant ikke prosjektet: ${id}` }, { status: 404 })
      const state = await applyCounterOps(supabaseCounterDb(supabaseAdmin), id, ops.filter(isCounterOp))
      counters = state.counters
      notes = state.notes
    }

    return NextResponse.json({ ok: true, counters, notes })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Ukjent feil' },
      { status: 500 },
    )
  }
}

// withLinks: the batch has chart link ops and the column exists, so chart_links is read and
// written with the strokes.
async function applyToRow(id: string, ops: Op[], withLinks: boolean): Promise<{ counters: unknown } | NextResponse> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 20 + Math.random() * 60))
    const { data: row, error: readErr } = await supabaseAdmin
      .from('strikk_project')
      .select(withLinks ? 'strokes, counters, chart_links, version' : 'strokes, counters, version')
      .eq('id', id)
      .single()
    if (readErr?.code === 'PGRST116' || (!readErr && !row)) {
      return NextResponse.json({ error: `Fant ikke prosjektet: ${id}` }, { status: 404 })
    }
    if (readErr || !row) {
      return NextResponse.json({ error: `Klarte ikke lese prosjektet: ${readErr?.message}` }, { status: 500 })
    }
    const current = row as unknown as { strokes: DocState['strokes']; counters: DocState['counters']; chart_links?: DocState['links']; version: number }
    if (ops.length === 0) return { counters: current.counters }

    const next = applyOps(withLinks
      ? { strokes: current.strokes, counters: current.counters, links: current.chart_links ?? [] }
      : { strokes: current.strokes, counters: current.counters }, ops)
    const { data: updated, error: writeErr } = await supabaseAdmin
      .from('strikk_project')
      .update({
        strokes: next.strokes, counters: next.counters, version: current.version + 1, updated_at: new Date().toISOString(),
        ...(withLinks ? { chart_links: next.links ?? [] } : {}),
      })
      .eq('id', id)
      .eq('version', current.version)
      .select('version')
    if (writeErr) {
      return NextResponse.json({ error: `Klarte ikke lagre: ${writeErr.message}` }, { status: 500 })
    }
    if (updated && updated.length > 0) return { counters: next.counters }
  }
  return NextResponse.json({ error: 'For mange samtidige skrivinger' }, { status: 409 })
}
