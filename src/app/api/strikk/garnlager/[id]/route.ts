import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { MISSING_COLUMN, STASH_SELECTS, STASH_STATUSES, checkAllocations, isActiveProject, parseAllocations, type AllocationInput } from '@/app/strikk/_lib/stash'
import { TrashError, moveToTrash } from '@/lib/soppelkurv-server'

// anon/authenticated har bare SELECT på strikk_yarn_stash og strikk_yarn_stash_project
// (migrasjon 024/035). Alt Maria retter, tildeler, slår sammen, godkjenner eller sletter i
// Garnlager, går herfra.
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)
// The anon key for the sewing, technique and embroidery tables (src/lib/soppelkurv-server.ts).
const trashDb = {
  admin: supabaseAdmin,
  app: createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!),
}

class BadRequest extends Error {}

async function readRow(id: string) {
  let res = null as { data: unknown; error: { code?: string; message: string } | null } | null
  for (const select of STASH_SELECTS) {
    res = await supabaseAdmin.from('strikk_yarn_stash').select(select).eq('id', id).maybeSingle()
    if (res.error?.code !== MISSING_COLUMN) break
  }
  return res!
}

// allocations: the row's whole list of shares in planned and in-progress projects; it
// replaces the active ones. Shares in done projects are history and are left alone.
export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/strikk/garnlager/[id]'>) {
  try {
    const { id } = await ctx.params
    const body = await req.json() as Record<string, unknown>
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }

    const str = (k: string) => {
      if (body[k] === undefined) return
      if (body[k] !== null && typeof body[k] !== 'string') throw new BadRequest(`${k} må være tekst eller null`)
      patch[k] = body[k] === null ? null : (body[k] as string).trim() || null
    }
    const num = (k: string) => {
      if (body[k] === undefined) return
      if (body[k] !== null && typeof body[k] !== 'number') throw new BadRequest(`${k} må være tall eller null`)
      patch[k] = body[k]
    }
    str('color_number'); str('color_name'); str('note')
    num('skein_count'); num('leftover_g')

    let allocs: AllocationInput[] | null = null
    if (body.allocations !== undefined) {
      const parsed = parseAllocations(body.allocations)
      if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
      allocs = parsed
    }

    // The shares must fit in the row, whether the shares or the row's skeins change.
    let active: { project_id: string }[] = []
    if (allocs || typeof patch.skein_count === 'number') {
      const [{ data: cur, error: curErr }, { data: shares, error: sharesErr }] = await Promise.all([
        supabaseAdmin.from('strikk_yarn_stash').select('skein_count').eq('id', id).maybeSingle(),
        supabaseAdmin.from('strikk_yarn_stash_project').select('project_id, skeins, strikk_project(status)').eq('stash_id', id),
      ])
      if (curErr || sharesErr) return NextResponse.json({ error: (curErr ?? sharesErr)!.message }, { status: 500 })
      if (!cur) return NextResponse.json({ error: 'Fant ikke raden' }, { status: 404 })
      active = ((shares ?? []) as unknown as { project_id: string; skeins: number | null; strikk_project: { status: string } | null }[])
        .filter(a => isActiveProject(a.strikk_project))
      const total = typeof patch.skein_count === 'number' ? patch.skein_count : Number(cur.skein_count)
      if (allocs && allocs.length) {
        const { data: projects, error: projErr } = await supabaseAdmin.from('strikk_project').select('id, status').in('id', allocs.map(a => a.project_id))
        if (projErr) return NextResponse.json({ error: projErr.message }, { status: 500 })
        for (const a of allocs) {
          const p = (projects ?? []).find(x => x.id === a.project_id)
          if (!p) return NextResponse.json({ error: 'Fant ikke prosjektet' }, { status: 404 })
          if (!isActiveProject(p)) return NextResponse.json({ error: 'Garn kan bare tildeles planlagte og pågående prosjekter herfra' }, { status: 400 })
        }
      }
      const checked = checkAllocations(total, allocs ?? (active as unknown as AllocationInput[]))
      if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 400 })
      if (allocs) allocs = checked.allocs
    }

    if (body.status !== undefined) {
      if (!STASH_STATUSES.includes(body.status as never)) return NextResponse.json({ error: 'Ukjent status' }, { status: 400 })
      patch.status = body.status
      patch.approved_at = body.status === 'godkjent' ? new Date().toISOString() : null
    }
    // Rettet felt er ikke lenger usikkert.
    if (body.clear_uncertain !== undefined) {
      const clear = new Set(Array.isArray(body.clear_uncertain) ? body.clear_uncertain as string[] : [])
      const { data: current } = await supabaseAdmin.from('strikk_yarn_stash').select('uncertain_fields, uncertain_reasons').eq('id', id).maybeSingle()
      if (current) {
        patch.uncertain_fields = (current.uncertain_fields as string[]).filter(f => !clear.has(f))
        patch.uncertain_reasons = Object.fromEntries(Object.entries(current.uncertain_reasons as Record<string, string>).filter(([f]) => !clear.has(f)))
      }
    }

    const { data: updated, error } = await supabaseAdmin.from('strikk_yarn_stash').update(patch).eq('id', id).select('id').maybeSingle()
    if (error) return NextResponse.json({ error: `Klarte ikke lagre: ${error.message}` }, { status: 500 })
    if (!updated) return NextResponse.json({ error: 'Fant ikke raden' }, { status: 404 })

    if (allocs) {
      const keep = new Set(allocs.map(a => a.project_id))
      const gone = active.map(a => a.project_id).filter(p => !keep.has(p))
      if (gone.length) {
        const { error: delErr } = await supabaseAdmin.from('strikk_yarn_stash_project').delete().eq('stash_id', id).in('project_id', gone)
        if (delErr) return NextResponse.json({ error: `Lagret raden, men ikke tildelingene: ${delErr.message}` }, { status: 500 })
      }
      if (allocs.length) {
        const { error: upErr } = await supabaseAdmin.from('strikk_yarn_stash_project')
          .upsert(allocs.map(a => ({ stash_id: id, project_id: a.project_id, skeins: a.skeins })), { onConflict: 'stash_id,project_id' })
        if (upErr) return NextResponse.json({ error: `Lagret raden, men ikke tildelingene: ${upErr.message}` }, { status: 500 })
      }
    }

    const res = await readRow(id)
    if (res.error) return NextResponse.json({ error: res.error.message }, { status: 500 })
    return NextResponse.json(res.data)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Ukjent feil' }, { status: err instanceof BadRequest ? 400 : 500 })
  }
}

// Til søppelkurven med andelene i prosjekter; bildet slettes først når kurven tømmes.
export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/strikk/garnlager/[id]'>) {
  try {
    const { id } = await ctx.params
    return NextResponse.json({ ok: true, ...await moveToTrash(trashDb, 'strikk_yarn_stash', id) })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Ukjent feil' }, { status: err instanceof TrashError ? err.status : 500 })
  }
}
