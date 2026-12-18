// Utledning av tomme-størrelse og motividentitet fra PES-filnavn,
// samt gjenkjenning av enkelt-tegn i alfabetbundles.

export interface TommeResultat {
  tomme: string      // tomme-verdien: "2", "3.5", "1.5" osv.
  identitet: string  // filnavnbase uten tomme-indikator og prefiks
}

export interface Karakter {
  tegn: string
  type: 'stor' | 'liten' | 'tall' | 'symbol'
}

// Tegnsettingsnavn brukt av bl.a. Seraphine-fonten → faktiske tegn
export const TEGNSETTING_NAVN: Record<string, string> = {
  Amperzand: '&', AtSign: '@', Comma: ',', Dash: '-',
  DollarSign: '$', Exclamation: '!', Hashtag: '#', Period: '.',
  QuestionMark: '?', Quotation: '"', Apostrophe: "'", Slash: '/',
  Star: '*', Plus: '+', Equals: '=', Tilde: '~', Caret: '^',
}

// Trekker ut tomme-verdi og motividentitet fra et PES-filnavn.
// To mønstre (prøves i rekkefølge):
//   _N_Minch  → N.M tommer (f.eks. 3_5inch = 3.5") — krever "inch" for å unngå
//              falske treff mot _02_6in-former der 02 er motivnummer
//   _Nin/_N.Min → N tommer (f.eks. _5in, _4.5in)
// Returnerer null hvis ingen tomme-indikator er funnet.
export function utledTomme(pesFilename: string): TommeResultat | null {
  const fn = pesFilename.replace(/\\/g, '/').split('/').pop() ?? pesFilename
  const base = fn.replace(/\.pes$/i, '')

  // Mønster 1: enkelt-siffer_enkelt-siffer + inch (f.eks. 3_5inch, 1_5inch)
  const p1 = /_(\d)_(\d)inch(?=[_.]|$)/i.exec(base)
  if (p1) {
    const tomme = `${p1[1]}.${p1[2]}`
    const identitet = (base.slice(0, p1.index) + base.slice(p1.index + p1[0].length))
      .replace(/^_+|_+$/g, '')
    return { tomme, identitet }
  }

  // Mønster 2: desimaltall + in/inch (f.eks. _5in, _4in, _2inch, _3.5in)
  const p2 = /_(\d+(?:\.\d+)?)in(?:ch)?(?=[_.]|$)/i.exec(base)
  if (p2) {
    const tomme = p2[1]
    const identitet = (base.slice(0, p2.index) + base.slice(p2.index + p2[0].length))
      .replace(/^_+|_+$/g, '')
    return { tomme, identitet }
  }

  return null
}

// Utleder tomme-verdi(er) fra en sizeLabel, f.eks. BX Floral sin «1.5"», «2"», «3.5"» —
// eller et SPENN som BX Florals småbokstaver bruker («1.5-2"», «2-2.5"»), der én fil er
// ment for begge endepunktene. 12Berries sine «Smallest»/«Small»/«Medium»/«Large»/«Largest»
// har ingen siffer og treffer aldri dette — tom liste. Floral Font (2) bruker komma som
// desimaltegn og «in» i stedet for anførselstegn, med en etterhengt verdi i mm som bare
// gjentar samme størrelse i en annen enhet, f.eks. «1,5in-38mm», «3,5in-89mm» — LEST fra
// basen (docs/onsker-2026-09-08.md, punkt F), ikke gjettet fra filnavn.
// Brukes bare når utledTomme(pesFilename) ikke fant noe (BX Floral og Floral Font sine
// filnavn er bare «A.PES», uten tomme-indikator).
export function utledTommeFraSizeLabel(sizeLabel: string): string[] {
  const norm = sizeLabel.replace(/,/g, '.')

  // Én størrelse i to enheter («1,5in-38mm») — venstre side av bindestreken bærer sin
  // EGEN enhet (in/inch), så dette er IKKE et spenn. Den etterhengte verdien i en annen
  // enhet ignoreres i sin helhet — se skillet mot ekte spenn under.
  const toEnheter = /^(\d+(?:\.\d+)?)(?:in|inch)-\d+(?:\.\d+)?[a-zA-Z]*$/i.exec(norm)
  if (toEnheter) return [toEnheter[1]]

  // Ekte spenn: to tall adskilt av bindestrek, enhet bare helt til slutt («1.5-2"»).
  const spenn = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?:"|in|inch)$/i.exec(norm)
  if (spenn) return [spenn[1], spenn[2]]

  const enkelt = /^(\d+(?:\.\d+)?)(?:"|in|inch)$/i.exec(norm)
  if (enkelt) return [enkelt[1]]

  return []
}

// Tomme fra en mappe i stien til en PES-fil, for pakker der filene bare heter «A.pes»:
// «3a8inches» og «0a4in» (fontpakken lastet opp 4. desember 2026, a = desimaltegn) og
// «1_5inches» (StitchConcept). Brukes bare når filnavnet og størrelsesetiketten ikke har noen.
const TOMMEMAPPE = /^(\d+)(?:[_a](\d))?in(?:ch(?:es)?)?$/i
export function utledTommeFraMappe(sti: string): string | null {
  const mapper = sti.replace(/\\/g, '/').split('/').slice(0, -1)
  for (const mappe of mapper.reverse()) {
    const m = TOMMEMAPPE.exec(mappe)
    if (m) return m[2] ? `${m[1]}.${m[2]}` : m[1]
  }
  return null
}

// Tegn i fontpakker der hvert tegn er én fil med tegnets navn: «a_low» for små bokstaver,
// og tegnsetting skrevet ut (også med pakkens egne stavefeil: «Coma», «peiod», «Quatations»).
// Bare for bundler merket som font: utenfor en font kan «Plus» eller «Star» være et motiv.
const FONTTEGN_NAVN: Record<string, string> = {
  ...Object.fromEntries(Object.entries(TEGNSETTING_NAVN).map(([k, v]) => [k.toLowerCase(), v])),
  amp: '&', coma: ',', dot: '.', peiod: '.', quest: '?', quatations: '"',
  // Exclamation mark in AE satinstitch font («SYG») and ArtSatin Flowers («SYGN»), checked
  // against the stitches. «Accent» (a loose accent mark) and «Dash2» (a longer dash next to
  // «Dash») stay unread: neither is a character of their own that could be confirmed.
  syg: '!', sygn: '!',
}
export function trekkUtFonttegn(identitet: string): Karakter | null {
  const liten = /^([a-zæøå])_low$/i.exec(identitet)
  if (liten) return { tegn: liten[1].toLowerCase(), type: 'liten' }
  const tegn = FONTTEGN_NAVN[identitet.toLowerCase()]
  if (tegn) return { tegn, type: 'symbol' }
  // A motif named after the character itself, e.g. «&» in Floral Font (2).
  return /^[^\s\p{L}\p{N}]$/u.test(identitet) ? { tegn: identitet, type: 'symbol' } : null
}

// Tomme for en BX-fil ut fra stien. StitchConcept-pakker legger én BX per størrelse i en
// mappe som «1_5inches/BX/Seraphine_Satin_ 1_5''.bx» — mappenavnet prøves først, så
// filnavnets «1_5''»/«2''», så PES-mønstrene i utledTomme. Resultatet MÅ kryssjekkes mot
// fontens mHeight med bxTommeStemmer før det brukes.
export function utledTommeFraBxSti(sti: string): string | null {
  const deler = sti.replace(/\\/g, '/').split('/')
  const filnavn = deler.pop() ?? sti
  for (const del of [...deler].reverse()) {
    const m = /^(\d+)(?:_(\d))?inch(?:es)?$/i.exec(del)
    if (m) return m[2] ? `${m[1]}.${m[2]}` : m[1]
  }
  const base = filnavn.replace(/\.bx$/i, '')
  const anf = /(?:^|[_\s])(\d+)(?:_(\d))?(?:''|")$/.exec(base)
  if (anf) return anf[2] ? `${anf[1]}.${anf[2]}` : anf[1]
  return utledTomme(base)?.tomme ?? null
}

// mHeight er fontens høyde i tiendedels mm. Seraphine ligger 0,03–0,04" over nominell
// størrelse i alle åtte filene, så 0,1" skiller en riktig tomme fra nabostørrelsen (0,5").
export function bxTommeStemmer(tomme: string, mHeightTiendedelMm: number): boolean {
  const t = parseFloat(tomme)
  return Number.isFinite(t) && Math.abs(mHeightTiendedelMm / 254 - t) <= 0.1
}

// Gjenkjenner enkelt-tegn fra en motividentitet.
// Håndterer:
//   - Direkte enkelt-tegn: "J", "a", "3"
//   - _Upper_X / _lower_x (Seraphine-stil)
//   - _Number_N (Seraphine-stil for tall)
//   - _Punct_Navn (Seraphine-stil for tegnsetting)
//   - "X (stor)" / "X (liten)" (bibliotek-navngiving)
export function trekktUtKarakter(identitet: string): Karakter | null {
  if (identitet.length === 1) {
    if (/[A-ZÆØÅ]/.test(identitet)) return { tegn: identitet, type: 'stor' }
    if (/[a-zæøå]/.test(identitet)) return { tegn: identitet, type: 'liten' }
    if (/\d/.test(identitet)) return { tegn: identitet, type: 'tall' }
  }

  const upperM = /_[Uu]pper_([A-ZÆØÅ])$/.exec(identitet)
  if (upperM) return { tegn: upperM[1], type: 'stor' }

  const lowerM = /_[Ll]ower_([a-zæøå])$/.exec(identitet)
  if (lowerM) return { tegn: lowerM[1], type: 'liten' }

  const numM = /_[Nn]umber_(\d)$/.exec(identitet)
  if (numM) return { tegn: numM[1], type: 'tall' }

  const punctM = /_[Pp]unct_(.+)$/.exec(identitet)
  if (punctM) {
    const tegn = TEGNSETTING_NAVN[punctM[1]] ?? null
    if (tegn) return { tegn, type: 'symbol' }
  }

  // The folder decides the case, not the file name: BX Floral's «o.PES» and «w.PES» under
  // CAPITAL are named «o (stor)» and «w (stor)» (see parsePesPath), and are capital O and W.
  const storM = /^(.) \(stor\)$/.exec(identitet)
  if (storM) return { tegn: storM[1].toUpperCase(), type: 'stor' }

  const litenM = /^(.) \(liten\)$/.exec(identitet)
  if (litenM) return { tegn: litenM[1].toLowerCase(), type: 'liten' }

  return null
}
