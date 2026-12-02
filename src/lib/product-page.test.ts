import { describe, it, expect } from 'vitest'
import { fromGarnius, fromJsonLd, fromOpenGraph, fromPage, fromStrikkemekka, fromWooCommerce, garniusQuery, matchShopYarn, shopKind } from './product-page'

// Shaped like what the shops answered on 2026-12-02 (only the parts that are read).
describe('shopKind', () => {
  it('knows Garnius, WooCommerce product paths and the rest', () => {
    expect(shopKind(new URL('https://www.garnius.no/dale-lille-lerke'))).toEqual({ kind: 'garnius', key: 'dale-lille-lerke' })
    expect(shopKind(new URL('https://kremmerloftet.no/produkt/fnugg/'))).toEqual({ kind: 'woocommerce', key: 'fnugg' })
    expect(shopKind(new URL('https://strikkeliv.no/produkt/mild-mohair/?farge=3'))).toEqual({ kind: 'woocommerce', key: 'mild-mohair' })
    expect(shopKind(new URL('https://www.strikkemekka.no/dale-lerke'))).toEqual({ kind: 'page', key: null })
  })
  it('puts the url key in the GraphQL query as a string', () => {
    expect(garniusQuery('dale-lille-lerke')).toContain('url_key:{eq:"dale-lille-lerke"}')
  })
})

describe('Garnius and WooCommerce', () => {
  it('reads Garnius, with an offer only when the final price is lower', () => {
    const answer = (regular: number, final: number) => ({ data: { products: { items: [{ name: 'Lille Lerke', image: { url: 'https://checkout.garnius.no/media/l.png' }, price_range: { minimum_price: { regular_price: { value: regular }, final_price: { value: final } } } }] } } })
    expect(fromGarnius(answer(50, 50))).toEqual({ title: 'Lille Lerke', brand: null, price_nok: 50, sale_price_nok: null, image_url: 'https://checkout.garnius.no/media/l.png', source: 'garnius' })
    expect(fromGarnius(answer(50, 40))?.sale_price_nok).toBe(40)
    expect(fromGarnius({ data: { products: { items: [] } } })).toBeNull()
  })
  it('reads the WooCommerce Store API in øre, with the sale price', () => {
    const p = fromWooCommerce([{ name: 'FNUGG in Florence', prices: { price: '8900', regular_price: '12900', currency_minor_unit: 2 }, images: [{ src: 'https://kremmerloftet.no/f.jpg' }], brands: [] }])
    expect(p).toEqual({ title: 'FNUGG in Florence', brand: null, price_nok: 129, sale_price_nok: 89, image_url: 'https://kremmerloftet.no/f.jpg', source: 'woocommerce' })
    expect(fromWooCommerce([])).toBeNull()
  })
})

describe('pages', () => {
  const strikkemekka = '<head><meta property="og:image" content="https://www.strikkemekka.no/a/l.jpg" />\n<meta property="og:title" content="Dale - Lerke" /></head><div class="price_box"><span class="price priceValue">51</span> kr</div>'
  it('splits Strikkemekka\'s «Produsent - Navn» and reads the price in the page', () => {
    expect(fromStrikkemekka(strikkemekka)).toEqual({ title: 'Lerke', brand: 'Dale', price_nok: 51, sale_price_nok: null, image_url: 'https://www.strikkemekka.no/a/l.jpg', source: 'strikkemekka' })
    expect(fromPage(strikkemekka, new URL('https://www.strikkemekka.no/dale-lerke'))?.source).toBe('strikkemekka')
  })
  it('reads a JSON-LD Product in a @graph, with an aggregate offer and a brand object', () => {
    const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Product","name":"Mild mohair","image":["https://strikkeliv.no/m.jpg"],"brand":{"@type":"Brand","name":"Strikkeliv"},"offers":{"@type":"AggregateOffer","lowPrice":"115.00","priceCurrency":"NOK"}}]}</script>`
    expect(fromJsonLd(html)).toEqual({ title: 'Mild mohair', brand: 'Strikkeliv', price_nok: 115, sale_price_nok: null, image_url: 'https://strikkeliv.no/m.jpg', source: 'json-ld' })
    expect(fromPage(html, new URL('https://example.no/x'))?.source).toBe('json-ld')
  })
  it('falls back to Open Graph and the title, decoding entities, and skips broken JSON-LD', () => {
    const html = '<script type="application/ld+json">{broken</script><title>Panduro &amp; co</title><meta content="https://x/i.jpg" property="og:image"><meta property="product:price:amount" content="49,90">'
    expect(fromOpenGraph(html)).toEqual({ title: 'Panduro & co', brand: null, price_nok: 49.9, sale_price_nok: null, image_url: 'https://x/i.jpg', source: 'open-graph' })
    expect(fromPage('<p>ingenting</p>', new URL('https://example.no'))).toBeNull()
  })
})

describe('matchShopYarn', () => {
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const Y = [
    { id: 'lerke', brand: 'Dale Garn', name: 'Lerke' }, { id: 'lille', brand: 'Dale Garn', name: 'Lille Lerke' },
    { id: 'fnugg', brand: 'Camilla Pihl', name: 'Fnugg' }, { id: 'mild', brand: 'Strikkeliv', name: 'Mild Mohair' },
    { id: 'sunday-s', brand: 'Sandnes Garn', name: 'Sunday' }, { id: 'sunday-p', brand: 'PetiteKnit', name: 'Sunday' },
  ]
  it('finds the yarn whose whole name is in the title, the longest name first', () => {
    expect(matchShopYarn(Y, null, 'Lille Lerke', key)?.id).toBe('lille')
    expect(matchShopYarn(Y, 'Dale', 'Lerke', key)?.id).toBe('lerke')
    expect(matchShopYarn(Y, null, 'FNUGG in Florence', key)?.id).toBe('fnugg')
    expect(matchShopYarn([{ ...Y[2], discontinued: true }], null, 'FNUGG in Florence', key)).toBeNull()
  })
  it('lets the brand decide between namesakes, and gives nothing when it cannot', () => {
    expect(matchShopYarn(Y, 'PetiteKnit', 'Sunday', key)?.id).toBe('sunday-p')
    expect(matchShopYarn(Y, null, 'Sandnes Garn Sunday 1002', key)?.id).toBe('sunday-s')
    expect(matchShopYarn(Y, null, 'Sunday', key)).toBeNull()
    expect(matchShopYarn(Y, 'Drops', 'Lerke', key)).toBeNull()
    expect(matchShopYarn(Y, null, 'Kos', key)).toBeNull()
  })
})
