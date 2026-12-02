import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { MAX_FILES_PER_RUN, isTrashKind } from '@/lib/soppelkurv'
import { TrashError, expiredGroups, listTrash, moveToTrash, purgeGroup } from '@/lib/soppelkurv-server'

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

// The trash, newest first. What is older than 30 days is emptied first; there is no
// background job in the app, so it happens when the trash is opened, as for compositions.
export async function GET() {
  try {
    let files = 0
    const emptied: string[] = []
    for (const g of await expiredGroups(trashDb, new Date())) {
      if (files >= MAX_FILES_PER_RUN) break
      const r = await purgeGroup(trashDb, g)
      files += r.files.length
      emptied.push(g)
    }
    return NextResponse.json({ entries: await listTrash(trashDb), emptied: emptied.length })
  } catch (err) {
    return fail(err)
  }
}

// { kind, id }: moves it to the trash; answers with the group, for «Angre».
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null) as { kind?: unknown; id?: unknown } | null
    if (!body || !isTrashKind(body.kind) || typeof body.id !== 'string') {
      return NextResponse.json({ error: 'kind og id er påkrevd' }, { status: 400 })
    }
    return NextResponse.json(await moveToTrash(trashDb, body.kind, body.id))
  } catch (err) {
    return fail(err)
  }
}
