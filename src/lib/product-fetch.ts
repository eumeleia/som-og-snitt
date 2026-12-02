// Henter en produktlenke for ønskelista, på serveren. Se product-page.ts for hvordan hver
// butikk leses.
import { fromGarnius, fromPage, fromWooCommerce, garniusQuery, shopKind, type ProductInfo } from './product-page'

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Accept-Language': 'nb-NO,nb;q=0.9' }
const TIMEOUT_MS = 12_000

async function get(url: string, accept: string): Promise<Response> {
  const res = await fetch(url, { headers: { ...HEADERS, Accept: accept }, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`Butikken svarte ${res.status}`)
  return res
}

export async function fetchProduct(raw: string): Promise<ProductInfo> {
  const url = new URL(raw)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Lenken må være en nettadresse')
  const { kind, key } = shopKind(url)
  if (kind === 'garnius' && key) {
    const res = await get(`https://checkout.garnius.no/graphql?query=${encodeURIComponent(garniusQuery(key))}`, 'application/json')
    const p = fromGarnius(await res.json())
    if (p) return p
  }
  if (kind === 'woocommerce' && key) {
    // The Store API answers JSON for the same product; the page is the fallback when it is off.
    try {
      const res = await get(`${url.origin}/wp-json/wc/store/v1/products?slug=${encodeURIComponent(key)}`, 'application/json')
      const p = fromWooCommerce(await res.json())
      if (p?.title) return p
    } catch { /* read the page instead */ }
  }
  const res = await get(url.toString(), 'text/html')
  const p = fromPage(await res.text(), new URL(res.url || url.toString()))
  if (!p) throw new Error('Fant ingen produktopplysninger på siden; fyll inn selv')
  return p
}
