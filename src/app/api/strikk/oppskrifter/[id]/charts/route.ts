import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { MIGRATION_040, MIGRATION_041, MIGRATION_043, chartSchemaMissing, parseChart } from '@/app/strikk/_lib/charts'
import { chartKindExists, chartQuadExists, chartSourceExists, loadCharts } from '@/app/strikk/_lib/chart-store'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

// Diagrammene i en oppskrift (strikk_chart, migrasjon 040). POST lager eller endrer ett
// diagram (samme id = endre), DELETE sletter ett. Begge svarer med hele lista.
export async function POST(req: NextRequest, ctx: RouteContext<'/api/strikk/oppskrifter/[id]/charts'>) {
  try {
    const { id } = await ctx.params
    const parsed = parseChart(await req.json().catch(() => null))
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { quad, kind, ...rest } = parsed.chart

    const existing = await loadCharts(supabaseAdmin, id)
    if (!existing) return NextResponse.json({ error: MIGRATION_040 }, { status: 409 })
    // Without quad a slanted chart turns straight instead of keeping corners that no longer
    // match its box (a save from an older copy of the app).
    const hasQuad = await chartQuadExists(supabaseAdmin)
    if (quad && !hasQuad) return NextResponse.json({ error: MIGRATION_041 }, { status: 409 })
    // A frame saved in the app is Maria's own from then on (migration 042), and settled;
    // what the recipe says about it (note) stays.
    const own = await chartSourceExists(supabaseAdmin) ? { source: 'manual' as const, review: null } : {}
    // Before migration 043 every frame is a chart, and a piece of the symbol key cannot be
    // saved as one.
    const hasKind = await chartKindExists(supabaseAdmin)
    if (kind === 'legend' && !hasKind) return NextResponse.json({ error: MIGRATION_043 }, { status: 409 })
    const chart = { ...(hasQuad ? { ...rest, quad: quad ?? null } : rest), ...own, ...(hasKind ? { kind } : {}) }
    const { data: recipe, error: rErr } = await supabaseAdmin.from('strikk_oppskrift').select('id').eq('id', id).maybeSingle()
    if (rErr) return NextResponse.json({ error: `Klarte ikke lese oppskriften: ${rErr.message}` }, { status: 500 })
    if (!recipe) return NextResponse.json({ error: 'Fant ikke oppskriften' }, { status: 404 })

    const old = existing.find(c => c.id === chart.id)
    // A chart may be linked to counters; it never turns into a piece of the key, or back.
    if (old && (old.kind ?? 'chart') !== kind) return NextResponse.json({ error: 'Rammen er av en annen type' }, { status: 400 })
    if (old) {
      const { error } = await supabaseAdmin.from('strikk_chart')
        .update({ ...chart, updated_at: new Date().toISOString() })
        .eq('id', chart.id).eq('oppskrift_id', id)
      if (error) return NextResponse.json({ error: `Klarte ikke lagre: ${error.message}` }, { status: 500 })
    } else {
      const sort_order = existing.reduce((m, c) => Math.max(m, c.sort_order + 1), 0)
      // A retry after a lost answer finds the row there and changes nothing.
      const { error } = await supabaseAdmin.from('strikk_chart')
        .upsert({ ...chart, oppskrift_id: id, sort_order }, { onConflict: 'id', ignoreDuplicates: true })
      if (error) return NextResponse.json({ error: `Klarte ikke lagre: ${error.message}` }, { status: 500 })
    }
    return NextResponse.json({ charts: await loadCharts(supabaseAdmin, id) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Ukjent feil' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext<'/api/strikk/oppskrifter/[id]/charts'>) {
  try {
    const { id } = await ctx.params
    const body = await req.json().catch(() => null) as { chartId?: unknown } | null
    if (typeof body?.chartId !== 'string') return NextResponse.json({ error: 'chartId er påkrevd' }, { status: 400 })
    const { error } = await supabaseAdmin.from('strikk_chart').delete().eq('id', body.chartId).eq('oppskrift_id', id)
    if (chartSchemaMissing(error)) return NextResponse.json({ error: MIGRATION_040 }, { status: 409 })
    if (error) return NextResponse.json({ error: `Klarte ikke slette: ${error.message}` }, { status: 500 })
    return NextResponse.json({ charts: await loadCharts(supabaseAdmin, id) ?? [] })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Ukjent feil' }, { status: 500 })
  }
}
