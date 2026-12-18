import { describe, expect, it } from 'vitest'
import { finnSistBrukt, type KomposisjonMotiver } from './sistBrukt'
import type { PlassertMotiv, VirtuelMotiv } from './types'

function vm(key: string, embroideryId: string, bundleId: string | null = null): VirtuelMotiv {
  return {
    key, bundleId, identitet: key, navn: key, coverImage: '', kats: [], katArvet: false,
    sizes: [{ embroideryId, sizeId: `${embroideryId}-s`, tommeLabel: null, sizeLabel: 'S' }],
  }
}

function pm(embroideryId: string, fontBundle?: string): PlassertMotiv {
  return {
    id: `${embroideryId}-${Math.random()}`, embroideryId, sizeId: `${embroideryId}-s`, navn: embroideryId,
    posisjonXTiendedelMm: 0, posisjonYTiendedelMm: 0, rotasjonGrader: 0,
    ...(fontBundle ? { fontKilde: { bundleId: fontBundle, bundleNavn: 'F', tegn: 'a' } } : {}),
  }
}

const vms = [vm('rose', 'e1'), vm('fugl', 'e2'), vm('a', 'f1', 'font'), vm('b', 'f2', 'font'), vm('hjerte', 'e3')]
const fonter = new Set(['font'])
const keys = (r: ReturnType<typeof finnSistBrukt>) => r.map(e => (e.type === 'font' ? `font:${e.bundleId}` : e.vm.key))

describe('finnSistBrukt', () => {
  it('takes the most recently changed composition first, last placed motif first', () => {
    const k: KomposisjonMotiver[] = [
      { created_at: '2026-12-01T00:00:00Z', motiver: [pm('e3')] },
      { created_at: '2026-11-01T00:00:00Z', sistEndret: '2026-12-10T00:00:00Z', motiver: [pm('e1'), pm('e2')] },
    ]
    expect(keys(finnSistBrukt(k, vms, fonter))).toEqual(['fugl', 'rose', 'hjerte'])
  })

  it('gives one card per font and per motif, and skips deleted motifs', () => {
    const k: KomposisjonMotiver[] = [
      { created_at: '2026-12-01T00:00:00Z', motiver: [pm('e1'), pm('f1', 'font'), pm('f2', 'font'), pm('slettet'), pm('e1')] },
    ]
    expect(keys(finnSistBrukt(k, vms, fonter))).toEqual(['rose', 'font:font'])
  })

  it('treats a single letter of a font bundle as the font, also without fontKilde', () => {
    const k: KomposisjonMotiver[] = [{ created_at: '2026-12-01T00:00:00Z', motiver: [pm('f2')] }]
    expect(keys(finnSistBrukt(k, vms, fonter))).toEqual(['font:font'])
  })

  it('stops at the limit and handles compositions without motifs', () => {
    const mange = Array.from({ length: 12 }, (_, i) => vm(`m${i}`, `x${i}`))
    const k: KomposisjonMotiver[] = [
      { created_at: '2026-12-02T00:00:00Z', motiver: null },
      { created_at: '2026-12-01T00:00:00Z', motiver: mange.map(v => pm(v.sizes[0].embroideryId)) },
    ]
    const r = finnSistBrukt(k, mange, fonter)
    expect(r).toHaveLength(8)
    expect(keys(r)[0]).toBe('m11')
  })
})
