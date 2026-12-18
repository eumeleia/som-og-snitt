import { describe, expect, it } from 'vitest'
import { KATEGORIER_FOR, teknikkModus, toKategorier } from './teknikk-modus'

describe('teknikkModus', () => {
  it('uses the stored mode when it is valid', () => {
    expect(teknikkModus({ modus: 'strikk', kategorier: ['Søm'] })).toBe('strikk')
    expect(teknikkModus({ modus: 'sy', kategorier: ['Strikk'] })).toBe('sy')
  })

  it('derives the mode from the category when the field is missing or unknown', () => {
    expect(teknikkModus({ kategorier: ['Strikk', 'Pynt & detaljer'] })).toBe('strikk')
    expect(teknikkModus({ kategori: 'Strikk' })).toBe('strikk')
    expect(teknikkModus({ kategorier: ['Søm'] })).toBe('sy')
    expect(teknikkModus({})).toBe('sy')
    expect(teknikkModus({ modus: 'tull', kategorier: ['Strikk'] })).toBe('strikk')
  })
})

describe('kategorier', () => {
  it('reads both the old and the new format', () => {
    expect(toKategorier({ kategori: 'Søm' })).toEqual(['Søm'])
    expect(toKategorier({ kategori: 'Søm', kategorier: ['Avfelling'] })).toEqual(['Avfelling'])
    expect(toKategorier({ kategorier: [] })).toEqual([])
  })

  it('keeps Strikk out of the sewing list', () => {
    expect(KATEGORIER_FOR.sy).not.toContain('Strikk')
    expect(KATEGORIER_FOR.strikk).toEqual(['Opplegg', 'Avfelling', 'Økninger og fellinger', 'Mønsterteknikk', 'Montering og kanter'])
  })
})
