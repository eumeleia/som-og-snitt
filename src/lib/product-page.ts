// Navn, merke, pris og bilde fra en produktlenke til ønskelista. Ren lesing av det butikken
// selv oppgir, uten Claude-API. Hver butikk på den veien som faktisk gir data (sjekket
// 2026-12-02):
//   Garnius        siden bygges i nettleseren; GraphQL på checkout.garnius.no med url_key.
//   WooCommerce    Kremmerloftet, Strikkeliv (/produkt/<slug>/): Store API med slug, pris i øre.
//   Strikkemekka   Open Graph-tittel «Produsent - Navn» og prisen i <span class="price priceValue">.
//   Andre          JSON-LD Product, så Open Graph (og product:price:amount).
// Pure; nettverket er i product-fetch.ts.

export interface ProductInfo {
  title: string | null
  brand: string | null
  // The regular price, and the offer when the shop has one below it.
  price_nok: number | null
  sale_price_nok: number | null
  image_url: string | null
  source: 'garnius' | 'woocommerce' | 'strikkemekka' | 'json-ld' | 'open-graph'
}

const clean = (s: unknown): string | null => {
  if (typeof s !== 'string') return null
  const t = decodeEntities(s).replace(/\s+/g, ' ').trim()
  return t || null
}
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
}

export type ShopKind = 'garnius' | 'woocommerce' | 'page'

// Which way to read a link. A WooCommerce shop is known by its /produkt/<slug>/ path.
export function shopKind(url: URL): { kind: ShopKind; key: string | null } {
  const host = url.hostname.replace(/^www\./, '')
  const segments = url.pathname.split('/').filter(Boolean)
  if (host === 'garnius.no') return { kind: 'garnius', key: segments.at(-1) ?? null }
  const i = segments.indexOf('produkt')
  if (i >= 0 && segments[i + 1]) return { kind: 'woocommerce', key: segments[i + 1] }
  return { kind: 'page', key: null }
}

export const garniusQuery = (urlKey: string) =>
  `{products(filter:{url_key:{eq:${JSON.stringify(urlKey)}}}){items{name url_key image{url} price_range{minimum_price{regular_price{value} final_price{value}}}}}}`

const offer = (regular: number | null, now: number | null) => (regular !== null && now !== null && now < regular ? now : null)

export function fromGarnius(json: unknown): ProductInfo | null {
  const item = (json as { data?: { products?: { items?: Record<string, unknown>[] } } })?.data?.products?.items?.[0]
  if (!item) return null
  const min = (item.price_range as { minimum_price?: { regular_price?: { value?: unknown }; final_price?: { value?: unknown } } } | undefined)?.minimum_price
  const regular = num(min?.regular_price?.value)
  return {
    title: clean(item.name), brand: null, price_nok: regular, sale_price_nok: offer(regular, num(min?.final_price?.value)),
    image_url: clean((item.image as { url?: string } | undefined)?.url), source: 'garnius',
  }
}

export function fromWooCommerce(json: unknown): ProductInfo | null {
  const p = (Array.isArray(json) ? json[0] : null) as Record<string, unknown> | null
  if (!p) return null
  const prices = p.prices as { regular_price?: string; price?: string; currency_minor_unit?: number } | undefined
  const minor = prices?.currency_minor_unit ?? 2
  const kr = (v: unknown) => { const n = num(v); return n === null ? null : Math.round((n / 10 ** minor) * 100) / 100 }
  const regular = kr(prices?.regular_price ?? prices?.price)
  const brands = p.brands as { name?: string }[] | undefined
  return {
    title: clean(p.name), brand: clean(brands?.[0]?.name),
    price_nok: regular, sale_price_nok: offer(regular, kr(prices?.price)),
    image_url: clean((p.images as { src?: string }[] | undefined)?.[0]?.src), source: 'woocommerce',
  }
}

function meta(html: string, property: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${property.replace(/[.:]/g, '\\$&')}["'][^>]*>`, 'i')
  const tag = html.match(re)?.[0]
  return clean(tag?.match(/content=["']([^"']*)["']/i)?.[1])
}

type Node = Record<string, unknown>
function jsonLdNodes(html: string): Node[] {
  const out: Node[] = []
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const d = JSON.parse(m[1].trim())
      for (const n of Array.isArray(d) ? d : [d]) {
        if (n && typeof n === 'object') out.push(...(Array.isArray(n['@graph']) ? n['@graph'] : [n]))
      }
    } catch { /* a broken block does not stop the rest */ }
  }
  return out
}
const isProduct = (n: Node) => n['@type'] === 'Product' || (Array.isArray(n['@type']) && n['@type'].includes('Product'))

export function fromJsonLd(html: string): ProductInfo | null {
  const p = jsonLdNodes(html).find(isProduct)
  if (!p) return null
  const o = (Array.isArray(p.offers) ? p.offers[0] : p.offers) as Node | undefined
  const image = Array.isArray(p.image) ? p.image[0] : p.image
  const brand = typeof p.brand === 'string' ? p.brand : (p.brand as Node | undefined)?.name
  return {
    title: clean(p.name), brand: clean(brand),
    price_nok: num(o?.price ?? o?.lowPrice), sale_price_nok: null,
    image_url: clean(typeof image === 'string' ? image : (image as Node | undefined)?.url), source: 'json-ld',
  }
}

// Strikkemekka writes «Produsent - Navn» in og:title and the price only in the page.
export function fromStrikkemekka(html: string): ProductInfo | null {
  const og = meta(html, 'og:title')
  if (!og) return null
  const [brand, ...name] = og.split(' - ')
  const price = html.match(/class=["']price priceValue["'][^>]*>\s*([\d\s.,]+)\s*</i)?.[1]
  return {
    title: name.length ? name.join(' - ').trim() : og, brand: name.length ? brand.trim() : null,
    price_nok: num(price?.replace(/\.(?=\d{3}\b)/g, '')), sale_price_nok: null, image_url: meta(html, 'og:image'), source: 'strikkemekka',
  }
}

export function fromOpenGraph(html: string): ProductInfo | null {
  const title = meta(html, 'og:title') ?? clean(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1])
  if (!title) return null
  return { title, brand: meta(html, 'product:brand'), price_nok: num(meta(html, 'product:price:amount')), sale_price_nok: null, image_url: meta(html, 'og:image'), source: 'open-graph' }
}

// A page: JSON-LD first, Strikkemekka by its host, then Open Graph.
export function fromPage(html: string, url: URL): ProductInfo | null {
  if (url.hostname.replace(/^www\./, '') === 'strikkemekka.no') return fromStrikkemekka(html) ?? fromJsonLd(html) ?? fromOpenGraph(html)
  return fromJsonLd(html) ?? fromOpenGraph(html)
}

// ── The catalogue yarn behind a shop title ───────────────────────────────────────────
// «FNUGG in Florence» is Fnugg in a colour; «Dale» + «Lerke» is Dale Garn Lerke. The yarn
// whose whole name is in the title, the longest name first; a given brand must fit the
// yarn's. More than one such yarn is not a match: never a guess. A discontinued yarn is never
// matched: a shop that sells the product suggests it is another yarn, or the catalogue is wrong.
// (Kremmerloftet sells «FNUGG» while the catalogue has Camilla Pihl Fnugg as discontinued.)
interface CatalogueYarn { id: string; brand: string; name: string; discontinued?: boolean | null }
export function matchShopYarn<Y extends CatalogueYarn>(yarns: Y[], brand: string | null, title: string | null, key: (s: string) => string): Y | null {
  if (!title) return null
  const words = key(`${brand ?? ''} ${title}`).split(' ').filter(Boolean)
  const has = (phrase: string) => {
    const p = key(phrase).split(' ').filter(Boolean)
    if (!p.length) return false
    for (let i = 0; i + p.length <= words.length; i++) if (p.every((w, j) => words[i + j] === w)) return true
    return false
  }
  const brandFits = (y: Y) => !brand || key(y.brand).startsWith(key(brand)) || key(brand).startsWith(key(y.brand))
  const hits = yarns.filter(y => !y.discontinued && has(y.name) && brandFits(y))
  if (!hits.length) return null
  const longest = Math.max(...hits.map(y => key(y.name).length))
  const best = hits.filter(y => key(y.name).length === longest)
  // The same yarn from the maker also named with the brand in the title wins over a namesake.
  const withBrand = best.filter(y => has(y.brand))
  const pick = withBrand.length === 1 ? withBrand : best
  return pick.length === 1 ? pick[0] : null
}
