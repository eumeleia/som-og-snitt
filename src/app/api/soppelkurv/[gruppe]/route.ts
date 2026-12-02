import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { TrashError, purgeGroup, restoreGroup } from '@/lib/soppelkurv-server'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)
// The anon key for the sewing, technique and embroidery tables (src/lib/soppelkurv-server.ts).
const trashDb = {
  admin: supabaseAdmin,
  app: createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!),
}

const fail = (err: unknown) => NextResponse.json(
  { error: err instanceof Error ? err.message : 'Ukjent feil' },
  { status: err instanceof TrashError ? err.status : 500 },
)

// Gjenopprett (also «Angre» right after deleting).
export async function POST(_req: NextRequest, ctx: RouteContext<'/api/soppelkurv/[gruppe]'>) {
  try {
    const { gruppe } = await ctx.params
    return NextResponse.json(await restoreGroup(trashDb, gruppe))
  } catch (err) {
    return fail(err)
  }
}

// «Slett for godt nå».
export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/soppelkurv/[gruppe]'>) {
  try {
    const { gruppe } = await ctx.params
    const r = await purgeGroup(trashDb, gruppe)
    return NextResponse.json({ rows: r.rows, files: r.files.length })
  } catch (err) {
    return fail(err)
  }
}
