import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { fetchProduct } from '@/lib/product-fetch'
import { matchShopYarn } from '@/lib/product-page'
import { spellingKey } from '@/app/strikk/_lib/yarns'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)

// { url } → what the shop says about the product (src/lib/product-page.ts), and the yarn in
// the catalogue when it is one, unambiguously. Nothing is saved here.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null) as { url?: unknown } | null
    const raw = typeof body?.url === 'string' ? body.url.trim() : ''
    if (!raw) return NextResponse.json({ error: 'Lim inn en lenke' }, { status: 400 })
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    try { new URL(url) } catch { return NextResponse.json({ error: 'Lenken er ikke en nettadresse' }, { status: 400 }) }
    const product = await fetchProduct(url)
    const { data: yarns } = await supabase.from('strikk_yarn').select('id, brand, name, discontinued').eq('status', 'approved')
    const yarn = matchShopYarn(yarns ?? [], product.brand, product.title, spellingKey)
    return NextResponse.json({ ...product, url, yarn: yarn ? { id: yarn.id, label: `${yarn.brand} ${yarn.name}`.trim() } : null })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Klarte ikke hente lenken' }, { status: 502 })
  }
}
