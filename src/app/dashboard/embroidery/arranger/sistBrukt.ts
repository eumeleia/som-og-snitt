import type { PlassertMotiv, VirtuelMotiv } from './types'

// «Sist brukt» i motivvelgeren: motivene fra de sist endrede lagrede komposisjonene, ett
// element per motiv (virtuelt motiv) eller font. Bokstavene i en tekst er én font, ikke
// ett kort per bokstav.
export type SistBruktElement =
  | { type: 'motiv'; vm: VirtuelMotiv }
  | { type: 'font'; bundleId: string }

export interface KomposisjonMotiver {
  created_at: string
  sistEndret?: string | null
  motiver: PlassertMotiv[] | null
}

export function finnSistBrukt(
  komposisjoner: KomposisjonMotiver[],
  vms: VirtuelMotiv[],
  fontBundleIds: Set<string>,
  maks = 8,
): SistBruktElement[] {
  const vmFor = new Map<string, VirtuelMotiv>()
  for (const vm of vms) {
    for (const s of vm.sizes) vmFor.set(`${s.embroideryId}:${s.sizeId}`, vm)
  }
  const tid = (k: KomposisjonMotiver) => Date.parse(k.sistEndret || k.created_at) || 0
  const sortert = [...komposisjoner].sort((a, b) => tid(b) - tid(a))

  const sett = new Set<string>()
  const ut: SistBruktElement[] = []
  for (const k of sortert) {
    // Bakfra: det som ble plassert sist i komposisjonen kommer først.
    const motiver = k.motiver ?? []
    for (let i = motiver.length - 1; i >= 0; i--) {
      const pm = motiver[i]
      const vm = vmFor.get(`${pm.embroideryId}:${pm.sizeId}`)
      const fontId = pm.fontKilde && fontBundleIds.has(pm.fontKilde.bundleId) ? pm.fontKilde.bundleId
        : vm?.bundleId && fontBundleIds.has(vm.bundleId) ? vm.bundleId
        : null
      // Et motiv som er slettet fra biblioteket (ingen vm) hoppes over.
      const element: SistBruktElement | null = fontId ? { type: 'font', bundleId: fontId } : vm ? { type: 'motiv', vm } : null
      if (!element) continue
      const nokkel = element.type === 'font' ? `font:${element.bundleId}` : `motiv:${element.vm.key}`
      if (sett.has(nokkel)) continue
      sett.add(nokkel)
      ut.push(element)
      if (ut.length >= maks) return ut
    }
  }
  return ut
}
