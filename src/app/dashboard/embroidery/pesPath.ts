// Tolker stien til en PES-fil som motivnavn og størrelse. Flyttet uendret ut av page.tsx,
// så opplastingen og bundle-sjekken (bundleSjekk.ts) kan testes.

export function splitCamelCase(s: string): string {
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-zA-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

export const SIZE_WORDS_ORDERED = ['smallest', 'small', 'medium', 'large', 'largest']
export const SIZE_ABBREVS = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl']

export function isSizeFolder(s: string): boolean {
  const lower = s.toLowerCase()
  if (SIZE_WORDS_ORDERED.includes(lower)) return true
  if (SIZE_ABBREVS.includes(lower)) return true
  if (/^\d+x\d+$/i.test(s)) return true
  if (/^str\d+$/i.test(s)) return true  // str1, str2, str3 (størrelse/storlek)
  return false
}

export function normaliseSizeLabel(raw: string): string {
  const lower = raw.toLowerCase()
  if (SIZE_WORDS_ORDERED.includes(lower)) return lower.charAt(0).toUpperCase() + lower.slice(1)
  if (SIZE_ABBREVS.includes(lower)) return raw.toUpperCase()
  const strNum = lower.match(/^str(\d+)$/)
  if (strNum) return `Str ${strNum[1]}`
  return raw
}

export function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length
  const dp = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  )
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] : 1 + Math.min(dp[i-1][j], dp[i][j-1], dp[i-1][j-1])
  return dp[m][n]
}

export function closestSizeWord(s: string): string | null {
  const lower = s.toLowerCase()
  if (SIZE_WORDS_ORDERED.includes(lower)) return lower
  if (lower.length < 4) return null
  let best: string | null = null, bestDist = 3
  for (const sw of SIZE_WORDS_ORDERED) {
    if (Math.abs(sw.length - lower.length) > 2) continue
    const d = levenshtein(lower, sw)
    if (d < bestDist) { bestDist = d; best = sw }
  }
  return best
}

export function parsePesPath(relativePath: string): { motifName: string; sizeLabel: string } {
  const parts = relativePath.replace(/\\/g, '/').split('/')
  const filename = parts[parts.length - 1]
  const nameNoExt = filename.replace(/\.pes$/i, '')

  // ── SIZES X / "Size X and Y" intermediate folder (alphabet packs)
  // Matches: "SIZES 2.5", "Size 1.5 and 2", "SIZES 3.5 and 4", etc.
  // Trust CAPITAL/SMALL/NUMBERS folder for char-type, not filename case —
  // e.g. "A.PES" under SMALL becomes "a (liten)", misfiled "w.PES" under CAPITAL → "w (stor)".
  const SIZES_RE = /^sizes?\s+(\d+(?:\.\d+)?)(?:\s+and\s+(\d+(?:\.\d+)?))?$/i
  const sizesIdx = parts.findIndex(p => SIZES_RE.test(p))
  if (sizesIdx >= 0) {
    const sm = parts[sizesIdx].match(SIZES_RE)!
    const sizeLabel = sm[2] ? `${sm[1]}-${sm[2]}"` : `${sm[1]}"`
    let suffix = ''
    for (const part of parts) {
      if (/^(capitals?|uppercase)$/i.test(part)) { suffix = ' (stor)'; break }
      if (/^(small|lowercase)$/i.test(part)) { suffix = ' (liten)'; break }
      if (/^(numbers?|tall)$/i.test(part)) break
    }
    const letter = suffix === ' (liten)' ? nameNoExt.toLowerCase() : nameNoExt
    return { motifName: `${letter}${suffix}`, sizeLabel }
  }

  // ── Inch/metric size FOLDER — use the motif folder name directly, ignore filename
  // Pattern: <pack>/<motif>/<Xin|Xinch|Xcm|Xmm>/<file.PES>
  // e.g. IN HOA/A/2in/A_2in.PES or IN HOA/B/3in/B3in.PES → motif="A"/"B", size=2"/3"
  // Takes priority over filename parsing because filenames in such packs are inconsistent.
  if (parts.length >= 3) {
    const sf2 = parts[parts.length - 2]
    const mf2 = parts[parts.length - 3]
    const inchCmM = sf2.match(/^(\d+(?:\.\d+)?)\s*(in(?:ch(?:es)?)?|cm|mm)$/i)
    if (inchCmM && mf2 && !/^\d+$/.test(mf2)) {
      const num = inchCmM[1]
      const unit = inchCmM[2].toLowerCase()
      const sizeLabel = unit.startsWith('in') ? `${num}"` : `${num}${unit}`
      return { motifName: splitCamelCase(mf2).trim(), sizeLabel }
    }
  }

  // ── Folder-structure heuristic (e.g. 6 Summer Bouquets/1/medium/Design1 medium.PES)
  if (parts.length >= 3) {
    const sizeFolder = parts[parts.length - 2]
    const motifFolder = parts[parts.length - 3]
    if (isSizeFolder(sizeFolder)) {
      const sizeLabel = normaliseSizeLabel(sizeFolder)
      let motifName: string
      // motifFolder is a bare number → derive name from filename
      if (/^\d+$/.test(motifFolder)) {
        const sizeLower = sizeFolder.toLowerCase()
        const stripped = nameNoExt.replace(new RegExp('[\\s_]' + sizeLower + '$', 'i'), '').trim()
        motifName = stripped ? splitCamelCase(stripped) : `Design ${motifFolder}`
      } else {
        // Derive motif name from filename (strip pack-name prefix and size suffix) so that
        // Pack/4x4/A.pes and Pack/4x4/a.pes become separate motifs "A" and "a" instead
        // of both collapsing to the pack name.
        const sfEsc = sizeFolder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const packRegex = motifFolder.split(/\s+/).filter(Boolean)
          .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[\\s_-]*')
        const fileBase = nameNoExt
          .replace(new RegExp('[\\s_-]+' + sfEsc + '$', 'i'), '')   // strip size from end
          .replace(new RegExp('^' + packRegex + '[\\s_-]*', 'i'), '') // strip pack from start
          .replace(/^[\s_-]+|[\s_-]+$/g, '')                          // trim separators
          .trim()
        motifName = splitCamelCase(fileBase || motifFolder)
      }
      return { motifName: motifName.trim(), sizeLabel }
    }
  }

  // ── General subfolder: parent folder = motif, filename remainder = size hint
  // Fires when the file is in a subfolder that is not a recognised size/alphabet folder.
  // e.g. SNOWDROP/SNOWDROP_2.31x3.95in.PES → motif="SNOWDROP", size="2.31x3.95""
  // e.g. Flowers/Aster/Aster_1.54x2.77in.PES → motif="Aster", size="1.54x2.77""
  // e.g. Pack/Rose/Rose_Medium.PES → motif="Rose", size="Medium"
  if (parts.length >= 2) {
    const parentFolder = parts[parts.length - 2]
    const motifName = splitCamelCase(parentFolder).trim()
    const escapedParent = parentFolder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rest = nameNoExt.replace(new RegExp('^' + escapedParent + '[\\s_-]*', 'i'), '').trim()
    // WxH dimension: 1.54x2.77in, 5x7, 3x5cm
    const dimM = rest.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(in(?:ch(?:es)?)?|cm|mm)?$/i)
    if (dimM) {
      const unit = (dimM[3] || '').toLowerCase()
      const sz = unit.startsWith('in') || !unit ? `${dimM[1]}x${dimM[2]}"` : `${dimM[1]}x${dimM[2]}${unit}`
      return { motifName, sizeLabel: sz }
    }
    const inM = rest.match(/^(\d+(?:\.\d+)?)\s*(in(?:ch(?:es)?)?|")$/i)
    if (inM) return { motifName, sizeLabel: `${inM[1]}"` }
    const metM = rest.match(/^(\d+(?:\.\d+)?)\s*(cm|mm)$/i)
    if (metM) return { motifName, sizeLabel: `${metM[1]}${metM[2].toLowerCase()}` }
    for (const sw of SIZE_WORDS_ORDERED) {
      if (rest.toLowerCase() === sw) return { motifName, sizeLabel: normaliseSizeLabel(sw) }
    }
    const snM = rest.match(/^size(\d+)$/i)
    if (snM) return { motifName, sizeLabel: `Size${snM[1]}` }
    const strM2 = rest.match(/^str(\d+)$/i)
    if (strM2) return { motifName, sizeLabel: normaliseSizeLabel(rest) }
    if (/^\d+$/.test(rest)) return { motifName, sizeLabel: rest }
    const fuzzy2 = rest.length >= 4 ? closestSizeWord(rest) : null
    if (fuzzy2) return { motifName, sizeLabel: normaliseSizeLabel(fuzzy2) }
    return { motifName, sizeLabel: rest || 'Standard' }
  }

  // ── Flat file: motif = full filename (no merging by name similarity).
  // Size label extracted from filename for display (loose-mode) only — never affects grouping.
  const flatMotifName = splitCamelCase(nameNoExt).trim()

  const sizeN = nameNoExt.match(/^(.+?)(Size\d+)$/i)
  if (sizeN) return { motifName: splitCamelCase(sizeN[1]).trim() || flatMotifName, sizeLabel: sizeN[2] }

  const nxn = nameNoExt.match(/^(.+?)(\d+x\d+)$/i)
  if (nxn) return { motifName: flatMotifName, sizeLabel: nxn[2] }

  const inchMatch = nameNoExt.match(/^(.+?)[ _](\d+(?:\.\d+)?)[ _]*(inc\w*|in(?![a-z])|")$/i)
  if (inchMatch) return { motifName: flatMotifName, sizeLabel: `${inchMatch[2]}"` }

  const metricMatch = nameNoExt.match(/^(.+?)[ _](\d+(?:\.\d+)?)[ _]*(cm|mm)$/i)
  if (metricMatch) return { motifName: flatMotifName, sizeLabel: `${metricMatch[2]}${metricMatch[3].toLowerCase()}` }

  const sml = nameNoExt.match(/^(.+?)[ _]([SML]|X[SL]|XXL|XXS)$/i)
  if (sml) return { motifName: flatMotifName, sizeLabel: sml[2].toUpperCase() }

  // str1 / str2 / str3 (størrelse/storlek)
  const strM = nameNoExt.match(/^(.+?)[ _](str\d+)$/i)
  if (strM) return { motifName: splitCamelCase(strM[1]).trim() || flatMotifName, sizeLabel: normaliseSizeLabel(strM[2]) }

  for (const sw of SIZE_WORDS_ORDERED) {
    const swm = nameNoExt.match(new RegExp(`^(.+?)[ _]${sw}$`, 'i'))
    if (swm) return { motifName: splitCamelCase(swm[1]).trim() || flatMotifName, sizeLabel: normaliseSizeLabel(sw) }
  }

  // Typo-tolerant SIZE_WORD match on the last underscore/space segment (e.g. "smallst" → "Small")
  const lastSeg = nameNoExt.split(/[ _]/).pop() ?? ''
  const fuzzy = closestSizeWord(lastSeg)
  if (fuzzy) {
    const motifPart = nameNoExt.slice(0, nameNoExt.length - lastSeg.length).replace(/[ _]+$/, '')
    return { motifName: splitCamelCase(motifPart).trim() || flatMotifName, sizeLabel: normaliseSizeLabel(fuzzy) }
  }

  return { motifName: flatMotifName, sizeLabel: 'Standard' }
}
