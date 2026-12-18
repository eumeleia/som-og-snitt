// «Sjekk fonter» in the library: runs every bundle with category Font through the same code
// the text tool uses (byggVirtuelleMotiver, buildFontData, layoutForInnstillinger) and
// reports what can be written. Reads only; changes no data.
import type { Embroidery, EmbroideryBundle, VirtuelMotiv } from './types'
import { getKats } from './types'
import { buildFontData } from './fontUtils'
import { byggVirtuelleMotiver } from './motivvalg'
import { fontTommer, layoutForInnstillinger } from './tekstBlokk'

export const PAAKREVDE_TEGN: string[] = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZÆØÅ', ...'abcdefghijklmnopqrstuvwxyzæøå', ...'0123456789',
  '.', ',', '!', '?', '-', '&', "'",
]
export const PROVETEKST = 'Aa Øø 09'

export type FontStatus = 'gronn' | 'gul' | 'rod'

export interface FontStorrelseRapport {
  tomme: string
  tegn: string[]                 // characters that can be laid out in this size
  mangler: string[]              // of PAAKREVDE_TEGN
  utenMaal: string[]             // has a file, but no measured size: cannot be laid out
  duplikater: Array<{ tegn: string; filer: string[] }>
  grunnlinje: { bx: number; manuell: number; utledet: number }
  bx: { filnavn: string; avvik: string[]; manglerFil: string[] } | null
  prove: { ok: boolean; melding: string }
}

export interface FontRapport {
  bundleId: string
  navn: string
  status: FontStatus
  statusGrunn: string
  storrelser: FontStorrelseRapport[]
  // Motifs in the font where no character can be read from the name or file name.
  uleselige: string[]
  // A character's file without an inch size: it cannot be picked in the text tool.
  utenTomme: string[]
  // Characters that exist in some sizes but have no file in others.
  ikkeIAlleStorrelser: Array<{ tegn: string; mangler: string[] }>
}

function erFont(b: EmbroideryBundle): boolean {
  return getKats(b.data).some(k => k.toLowerCase() === 'font')
}

function filnavn(biblioteket: Map<string, Embroidery>, embroideryId: string, sizeId: string): string {
  const emb = biblioteket.get(embroideryId)
  const s = emb?.data.sizes.find(x => x.id === sizeId)
  return s?.pesPath || s?.pesFilename || `${emb?.data.navn ?? embroideryId} (${sizeId})`
}

function sjekkEnFont(bundle: EmbroideryBundle, vms: VirtuelMotiv[], biblioteket: Embroidery[]): FontRapport {
  const embMap = new Map(biblioteket.map(m => [m.id, m]))
  const fontMetrikk = bundle.data.fontMetrikk
  const tommer = fontTommer(vms)

  const uleselige = vms.filter(vm => !vm.karakter).map(vm => vm.navn || vm.identitet)
  const utenTomme: string[] = []
  for (const vm of vms) {
    if (!vm.karakter) continue
    for (const s of vm.sizes) {
      if (!s.tommeLabel) utenTomme.push(`«${vm.karakter.tegn}» ${filnavn(embMap, s.embroideryId, s.sizeId)} (${s.sizeLabel || 'uten etikett'})`)
    }
  }

  const storrelser: FontStorrelseRapport[] = tommer.map(tomme => {
    const fd = buildFontData(vms, tomme, biblioteket, fontMetrikk)

    // Every file for each character in this size. buildFontData takes the first file per
    // motif and lets the last motif win, so more than one file here is silently dropped.
    const filerPerTegn = new Map<string, Set<string>>()
    for (const vm of vms) {
      if (!vm.karakter) continue
      for (const s of vm.sizes) {
        if (s.tommeLabel !== tomme) continue
        const set = filerPerTegn.get(vm.karakter.tegn) ?? new Set<string>()
        set.add(`${s.embroideryId}:${s.sizeId}`)
        filerPerTegn.set(vm.karakter.tegn, set)
      }
    }
    const duplikater = [...filerPerTegn.entries()]
      .filter(([, filer]) => filer.size > 1)
      .map(([tegn, filer]) => ({
        tegn,
        filer: [...filer].map(k => { const [e, s] = k.split(':'); return filnavn(embMap, e, s) }),
      }))
    const utenMaal = [...filerPerTegn.keys()].filter(t => !fd.tegn[t])
    const tegn = Object.keys(fd.tegn).sort()
    const mangler = PAAKREVDE_TEGN.filter(t => !fd.tegn[t])
    const grunnlinje = { bx: 0, manuell: 0, utledet: 0 }
    for (const t of Object.values(fd.tegn)) grunnlinje[t.grunnlinjeKilde]++

    let prove: FontStorrelseRapport['prove']
    try {
      const { layout } = layoutForInnstillinger({
        tekst: PROVETEKST, justering: 'midt', linjeavstandFaktor: 1, tomme,
        sporingAndel: null, mellomromFaktor: fontMetrikk?.mellomromAndel ?? 0.6,
      }, { vms, biblioteket, fontMetrikk })
      const tall = layout.bokstaver.flatMap(b => [b.posXTiendedelMm, b.posYTiendedelMm])
      if (!tall.every(Number.isFinite) || !Number.isFinite(layout.breddeMm) || !Number.isFinite(layout.hoydeMm)) {
        prove = { ok: false, melding: 'Utleggingen ga ugyldige posisjoner.' }
      } else if (layout.bokstaver.length === 0) {
        prove = { ok: false, melding: 'Ingen av tegnene i prøven kunne legges ut.' }
      } else if (layout.mangler.length > 0) {
        prove = { ok: false, melding: `Mangler ${layout.mangler.map(c => `«${c}»`).join(' ')} — ${layout.bokstaver.length} av 6 tegn lagt ut.` }
      } else {
        prove = { ok: true, melding: `Lagt ut, ${layout.breddeMm.toFixed(1)} × ${layout.hoydeMm.toFixed(1)} mm.` }
      }
    } catch (err) {
      prove = { ok: false, melding: `Feilet: ${err instanceof Error ? err.message : String(err)}` }
    }

    return {
      tomme, tegn, mangler, utenMaal, duplikater, grunnlinje,
      bx: fd.bx && {
        filnavn: fd.bx.filnavn,
        avvik: fd.bx.avvik.map(a => a.tegn),
        manglerFil: fd.bx.manglerFil,
      },
      prove,
    }
  })

  const alleTegn = new Set(storrelser.flatMap(s => s.tegn))
  const ikkeIAlleStorrelser = [...alleTegn].sort()
    .map(t => ({ tegn: t, mangler: storrelser.filter(s => !s.tegn.includes(t)).map(s => s.tomme) }))
    .filter(x => x.mangler.length > 0)

  let status: FontStatus
  let statusGrunn: string
  const brukbare = storrelser.filter(s => s.tegn.length > 0)
  if (tommer.length === 0) {
    status = 'rod'
    statusGrunn = vms.length === 0 ? 'Fonten har ingen motiver.' : 'Ingen fil har en tommestørrelse tekstverktøyet kan lese.'
  } else if (brukbare.length === 0) {
    status = 'rod'
    statusGrunn = 'Ingen tegn har målt størrelse, så ingenting kan legges ut.'
  } else {
    const mangler: string[] = []
    const minstMangler = Math.min(...brukbare.map(s => s.mangler.length))
    if (minstMangler > 0) mangler.push('tegn mangler')
    if (storrelser.some(s => !s.prove.ok)) mangler.push('prøven feiler i minst én størrelse')
    if (uleselige.length > 0) mangler.push('motiver uten lesbart tegn')
    if (storrelser.some(s => s.duplikater.length > 0)) mangler.push('tegn med flere filer')
    if (storrelser.some(s => s.utenMaal.length > 0)) mangler.push('tegn uten mål')
    if (ikkeIAlleStorrelser.length > 0) mangler.push('tegn som mangler i noen størrelser')
    if (utenTomme.length > 0) mangler.push('filer uten tommestørrelse')
    status = mangler.length > 0 ? 'gul' : 'gronn'
    statusGrunn = mangler.length > 0
      ? `Kan brukes, men: ${mangler.join(', ')}.`
      : 'Kan brukes. Alle tegn finnes i alle størrelser.'
  }

  return {
    bundleId: bundle.id, navn: bundle.data.navn || 'Uten navn',
    status, statusGrunn, storrelser, uleselige, utenTomme, ikkeIAlleStorrelser,
  }
}

export function sjekkFonter(biblioteket: Embroidery[], bundler: EmbroideryBundle[]): FontRapport[] {
  const fonter = bundler.filter(erFont)
  const bundlerMap = new Map(fonter.map(b => [b.id, b]))
  // Only the fonts' own rows: byggVirtuelleMotiver needs nothing else, and the rest of the
  // library would just cost time.
  const rader = biblioteket.filter(m => m.data.bundleId && bundlerMap.has(m.data.bundleId))
  const vms = byggVirtuelleMotiver(rader, bundlerMap)
  const rekkefolge: Record<FontStatus, number> = { rod: 0, gul: 1, gronn: 2 }
  return fonter
    .map(b => sjekkEnFont(b, vms.filter(vm => vm.bundleId === b.id), rader))
    .sort((a, b) => rekkefolge[a.status] - rekkefolge[b.status] || a.navn.localeCompare(b.navn, 'nb'))
}
