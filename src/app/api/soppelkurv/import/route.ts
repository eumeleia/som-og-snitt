import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { TrashError, moveImportToTrash } from '@/lib/soppelkurv-server'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)
// The anon key for the embroidery tables (src/lib/soppelkurv-server.ts).
const trashDb = {
  admin: supabaseAdmin,
  app: createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!),
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// «Angre importen»: { importId } moves everything that embroidery upload made to the trash
// as one group; answers with the group, for «Angre».
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null) as { importId?: unknown } | null
    if (!body || typeof body.importId !== 'string' || !UUID.test(body.importId)) {
      return NextResponse.json({ error: 'importId er påkrevd' }, { status: 400 })
    }
    return NextResponse.json(await moveImportToTrash(trashDb, body.importId))
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Ukjent feil' },
      { status: err instanceof TrashError ? err.status : 500 },
    )
  }
}
