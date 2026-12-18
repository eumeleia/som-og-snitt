'use client'

export const dynamic = 'force-dynamic'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { moveImportToTrash, moveToTrash } from '@/lib/soppelkurv-client'
import { hentAllePaginert } from '@/lib/supabasePaginering'
import { describeError, type ErrorDetails } from '@/lib/error-details'
import { ErrorDetailsView } from '@/components/ErrorDetailsView'
import {
  DndContext, closestCenter, PointerSensor, TouchSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, useSortable, rectSortingStrategy, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { FontMetrikk } from './arranger/types'
import { lesBxFiler, slaaInnBx, tommerForSizes, type BxFil, type BxParseSvar } from './arranger/bxMetrikk'
import { SIZE_ABBREVS, SIZE_WORDS_ORDERED, parsePesPath } from './pesPath'
import { beskrivTegn, sjekkOpplasting, type OpplastingSjekk } from './bundleSjekk'
import { FontSjekkModal } from './FontSjekk'
import type { Embroidery as ArrangerEmbroidery, EmbroideryBundle as ArrangerBundle } from './arranger/types'

// ── Types ──────────────────────────────────────────────────────────────────────

interface EmbroiderySize {
  id: string
  sizeLabel: string
  pesUrl: string
  pesFilename: string
  // Rent additivt (kun nye opplastinger) — lagringsnavnet er flatt, så stien kan ikke
  // gjenvinnes for eksisterende rader. Ingen migrering, ingen backfill, og ingenting
  // leser dette feltet ennå.
  pesPath?: string
  widthMm?: number
  heightMm?: number
}

interface EmbroideryData {
  navn: string
  designer: string
  kategori: string        // legacy single-category field (read only for backward compat)
  kategorier?: string[]   // new multi-category field
  coverImage: string
  bmpPreview: string
  customImage: string
  useCustomImage: boolean
  sizes: EmbroiderySize[]
  notater: string
  rating?: number
  sortOrder?: number
  bundleId?: string
  // The upload that made the row (crypto.randomUUID()), for «Angre importen».
  importId?: string
}

interface Embroidery {
  id: string
  created_at: string
  data: EmbroideryData
}

interface EmbroideryBundleData {
  navn: string
  designer: string
  kategori: string        // legacy
  kategorier?: string[]   // new multi-category field
  coverImage: string
  customImage: string
  useCustomImage: boolean
  notater: string
  rating?: number
  sortOrder?: number
  fontMetrikk?: FontMetrikk
  importId?: string
}

interface EmbroideryBundle {
  id: string
  created_at: string
  data: EmbroideryBundleData
}

type GalleryItem =
  | { type: 'bundle'; bundle: EmbroideryBundle; motifCount: number }
  | { type: 'motif'; item: Embroidery }

type SortOrder = 'newest' | 'oldest' | 'name' | 'manual'
type SaveStatus = 'idle' | 'saving' | 'saved'
type View = 'gallery' | 'bundle' | 'motif'

export const KATEGORIER = [
  'Frukt', 'Bær', 'Dyr', 'Blomster', 'Natur', 'Rosemaling',
  'Høytider', 'Rammer', 'Figurer', 'Bunad', 'Baby', 'Bokstaver', 'Monogram', 'Annet', 'font',
]

// Returns the categories for a motif/bundle, handling both old string and new array format.
// Typed structurally (not EmbroideryData | EmbroideryBundleData) so EmbroideryCard stays
// callable with the arranger page's own, narrower Embroidery type (kategori is optional there).
function getKats(data: { kategori?: string; kategorier?: string[] }): string[] {
  if (data.kategorier && data.kategorier.length > 0) return data.kategorier
  if (data.kategori) return [data.kategori]
  return []
}

const STAR_PATH =
  'M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z'

// ── Helpers ────────────────────────────────────────────────────────────────────

function galleryItemId(gi: GalleryItem): string {
  return gi.type === 'bundle' ? `bundle-${gi.bundle.id}` : `motif-${gi.item.id}`
}

function uid() {
  return Math.random().toString(36).slice(2, 10)
}

function sizeOrder(label: string): number {
  const lower = label.toLowerCase()
  const wordIdx = SIZE_WORDS_ORDERED.indexOf(lower)
  if (wordIdx >= 0) return wordIdx
  const abbrevIdx = SIZE_ABBREVS.indexOf(lower)
  if (abbrevIdx >= 0) return abbrevIdx + 10
  const sizeNum = lower.match(/^size(\d+)$/)
  if (sizeNum) return 20 + parseInt(sizeNum[1])
  const pureNum = lower.match(/^\d+$/)
  if (pureNum) return 30 + parseInt(lower)
  if (lower === 'standard') return 3
  // inch labels e.g. 2", 2.5"
  const inchLbl = lower.match(/^(\d+(?:\.\d+)?)"$/)
  if (inchLbl) return 40 + parseFloat(inchLbl[1])
  // metric labels e.g. 10cm, 15mm
  const cmLbl = lower.match(/^(\d+(?:\.\d+)?)cm$/)
  if (cmLbl) return 50 + parseFloat(cmLbl[1])
  const mmLbl = lower.match(/^(\d+(?:\.\d+)?)mm$/)
  if (mmLbl) return 55 + parseFloat(mmLbl[1])
  const strNum = lower.match(/^str(\d+)$/)
  if (strNum) return 60 + parseInt(strNum[1])
  return 99
}

// Sort bundle motifs: paired by letter (A stor, a liten, B stor, b liten…), numbers last.
function sortBundleMotifs(motifs: Embroidery[]): Embroidery[] {
  return [...motifs].sort((a, b) => {
    const aName = a.data.navn || ''
    const bName = b.data.navn || ''
    const charA = aName.replace(/ \(.*?\)$/, '').trim()
    const charB = bName.replace(/ \(.*?\)$/, '').trim()
    const isNumA = /^\d+$/.test(charA)
    const isNumB = /^\d+$/.test(charB)
    if (isNumA && !isNumB) return 1
    if (!isNumA && isNumB) return -1
    if (isNumA && isNumB) return parseInt(charA) - parseInt(charB)
    const letterCmp = charA.localeCompare(charB, 'nb', { sensitivity: 'base' })
    if (letterCmp !== 0) return letterCmp
    const rankA = / \(stor\)$/.test(aName) ? 0 : / \(liten\)$/.test(aName) ? 1 : 2
    const rankB = / \(stor\)$/.test(bName) ? 0 : / \(liten\)$/.test(bName) ? 1 : 2
    return rankA - rankB
  })
}

// Sort sizes smallest-to-largest at render time (does not mutate state).
// Priority: (1) physical area when both have mm data, (2) sizeOrder label heuristic, (3) alphabetical.
function sortedSizes(sizes: EmbroiderySize[]): EmbroiderySize[] {
  return [...sizes].sort((a, b) => {
    const aArea = (a.widthMm && a.heightMm) ? a.widthMm * a.heightMm : null
    const bArea = (b.widthMm && b.heightMm) ? b.widthMm * b.heightMm : null
    if (aArea !== null && bArea !== null) return aArea - bArea
    const aOrd = sizeOrder(a.sizeLabel)
    const bOrd = sizeOrder(b.sizeLabel)
    if (aOrd !== bOrd) return aOrd - bOrd
    return a.sizeLabel.localeCompare(b.sizeLabel, 'nb')
  })
}

// Adds "(stor)"/"(liten)" to single-letter names so uppercase A and lowercase a
// are visually distinct on small gallery cards.
function displayMotifName(navn: string): string {
  if (/^[A-ZÆØÅ]$/.test(navn)) return `${navn} (stor)`
  if (/^[a-zæøå]$/.test(navn)) return `${navn} (liten)`
  return navn
}

// Returns 'capital' | 'small' | 'numbers' | null based on which category folder appears in a path.
// Used to prevent cross-category image matching (e.g. CAPITAL/A.PNG matching motif 'a (liten)').
function pathCategory(p: string): string | null {
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (/^(capitals?|uppercase)$/i.test(seg)) return 'capital'
    if (/^(small|lowercase)$/i.test(seg)) return 'small'
    if (/^(numbers?|tall)$/i.test(seg)) return 'numbers'
  }
  return null
}

// ── PES rendering helpers ──────────────────────────────────────────────────────

interface RenderResult {
  png_base64: string
  content_type?: string
  width_mm?: number
  height_mm?: number
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const len = bytes.byteLength
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mimeType })
}

const PES_RENDER_TIMEOUT_MS = 15000

// api/parse-bx svarer 422 med en feilmelding når fila ikke kan tolkes — kastes her og
// fanges per fil i lesBxFiler, som gjør den om til en melding.
async function parseBxViaApi(bx: Uint8Array): Promise<BxParseSvar> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch('/api/parse-bx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bx_data: uint8ToBase64(bx) }),
      signal: controller.signal,
    })
    const raw = await res.text()
    let body: unknown = null
    try { body = JSON.parse(raw) } catch { /* not JSON */ }
    if (!res.ok) {
      const melding = (body as { error?: string } | null)?.error ?? `HTTP ${res.status}`
      throw new Error(melding)
    }
    return body as BxParseSvar
  } finally {
    clearTimeout(timer)
  }
}

// Rendering happens server-side (/api/render-pes); on mobile networks a stalled request
// or a hung serverless invocation never rejects on its own, so a plain `await fetch(...)`
// blocks the upload loop forever. AbortController gives every attempt a hard deadline.
async function renderPesPreview(pesData: Uint8Array, bodyExtra?: Record<string, unknown>): Promise<RenderResult | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PES_RENDER_TIMEOUT_MS)
  try {
    const b64 = uint8ToBase64(pesData)
    const res = await fetch('/api/render-pes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pes_data: b64, ...bodyExtra }),
      signal: controller.signal,
    })
    if (!res.ok) return null
    const result = await res.json()
    if (result.error || !result.png_base64) return null
    return result as RenderResult
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function renderPesPreviewWithRetry(pesData: Uint8Array, maxRetries = 2): Promise<RenderResult | null> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 1500 * attempt))
    const result = await renderPesPreview(pesData)
    if (result) return result
  }
  return null
}

async function regenCoverFromSizes(sizes: EmbroiderySize[]): Promise<string | null> {
  if (sizes.length === 0) return null
  const repSize = sizes[Math.floor(sizes.length / 2)]
  try {
    const pesResp = await fetch(repSize.pesUrl)
    if (!pesResp.ok) return null
    const pesBytes = new Uint8Array(await pesResp.arrayBuffer())
    const result = await renderPesPreviewWithRetry(pesBytes, 1)
    if (!result?.png_base64) return null
    const mime = result.content_type || 'image/jpeg'
    const ext = mime === 'image/jpeg' ? 'jpg' : 'png'
    const pngBlob = base64ToBlob(result.png_base64, mime)
    const pngFilename = `embroidery-rendered-${Date.now()}-${uid()}.${ext}`
    const { error } = await supabase.storage.from('embroidery-files').upload(pngFilename, pngBlob, { contentType: mime })
    if (error) return null
    const { data: urlData } = supabase.storage.from('embroidery-files').getPublicUrl(pngFilename)
    return urlData.publicUrl
  } catch {
    return null
  }
}

async function fetchPesBounds(pesData: Uint8Array): Promise<{ widthMm: number; heightMm: number } | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PES_RENDER_TIMEOUT_MS)
  try {
    const b64 = uint8ToBase64(pesData)
    const res = await fetch('/api/render-pes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pes_data: b64, bounds_only: true }),
      signal: controller.signal,
    })
    if (!res.ok) return null
    const result = await res.json()
    if (result.width_mm && result.height_mm) {
      return { widthMm: result.width_mm, heightMm: result.height_mm }
    }
    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// iOS Safari drops/refuses canvases above these limits under memory pressure — cap
// so drawImage/toBlob never silently fail on a large embroidery cover BMP.
const MAX_CANVAS_SIDE = 2048
const MAX_CANVAS_PIXELS = 4_000_000

function bmpToDataUrl(data: Uint8Array<ArrayBuffer>): Promise<string | null> {
  return new Promise(resolve => {
    const blob = new Blob([data], { type: 'image/bmp' })
    const url = URL.createObjectURL(blob)
    const img = new window.Image()
    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || img.width
        const naturalH = img.naturalHeight || img.height
        let scale = Math.min(1, MAX_CANVAS_SIDE / naturalW, MAX_CANVAS_SIDE / naturalH)
        if (naturalW * naturalH * scale * scale > MAX_CANVAS_PIXELS) {
          scale = Math.min(scale, Math.sqrt(MAX_CANVAS_PIXELS / (naturalW * naturalH)))
        }
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(naturalW * scale))
        canvas.height = Math.max(1, Math.round(naturalH * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) { URL.revokeObjectURL(url); resolve(null); return }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(blob2 => {
          URL.revokeObjectURL(url)
          if (blob2) {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result as string)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob2)
            return
          }
          // toBlob can resolve null on iOS under memory pressure — fall back to toDataURL
          try { resolve(canvas.toDataURL('image/png')) } catch { resolve(null) }
        }, 'image/png')
      } catch { URL.revokeObjectURL(url); resolve(null) }
    }
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null) }
    img.src = url
  })
}

// ── Shared UI ──────────────────────────────────────────────────────────────────

function StarRating({
  rating,
  onRate,
  size = 'md',
}: {
  rating?: number
  onRate?: (r: number) => void
  size?: 'sm' | 'md'
}) {
  const sz = size === 'sm' ? 'w-3.5 h-3.5' : 'w-5 h-5'
  // Only showing the rating: a picture with a name, not five buttons that do nothing.
  if (!onRate) {
    const r = rating ?? 0
    return (
      <div role="img" aria-label={r ? `${r} av 5 stjerner` : 'Ingen stjerner'} className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map(n => (
          <svg key={n} className={sz} viewBox="0 0 18 18" aria-hidden fill={n <= r ? '#C9A57A' : 'none'}
            stroke={n <= r ? '#C9A57A' : '#d6cfc8'} strokeWidth={1}>
            <path d={STAR_PATH} />
          </svg>
        ))}
      </div>
    )
  }
  return (
    <div role="group" aria-label="Stjerner" className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(n => (
        <button
          key={n}
          type="button"
          onClick={() => onRate(n)}
          aria-label={`${n} av 5 stjerner`}
          aria-pressed={n <= (rating ?? 0)}
          className="cursor-pointer focus:outline-none"
        >
          <svg className={sz} viewBox="0 0 18 18" fill={n <= (rating ?? 0) ? '#C9A57A' : 'none'}
            stroke={n <= (rating ?? 0) ? '#C9A57A' : '#d6cfc8'} strokeWidth={1}>
            <path d={STAR_PATH} />
          </svg>
        </button>
      ))}
    </div>
  )
}

function Spinner() {
  return (
    <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-70" />
  )
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  if (status === 'idle') return null
  return (
    <span className={`text-xs transition-opacity ${status === 'saving' ? 'text-stone-400' : 'text-green-600'}`}>
      {status === 'saving' ? <span className="flex items-center gap-1"><Spinner /> Lagrer…</span> : 'Lagret'}
    </span>
  )
}

// ── Delete Dialog (motiv) ──────────────────────────────────────────────────────

function DeleteDialog({ onConfirm, onCancel }: { onConfirm: () => Promise<void>; onCancel: () => void }) {
  const [isDeleting, setIsDeleting] = useState(false)
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center">
        <p className="text-stone-700 font-medium mb-1">Slett broderi?</p>
        <p className="text-stone-400 text-sm mb-6">Motivet ligger i søppelkurven i 30 dager, med filene, og kan hentes tilbake der.</p>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            disabled={isDeleting}
            className="flex-1 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
          >
            Avbryt
          </button>
          <button
            onClick={async () => { setIsDeleting(true); await onConfirm() }}
            disabled={isDeleting}
            className="flex-1 py-2.5 bg-red-600 text-white rounded-xl text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-70 flex items-center justify-center gap-1.5"
          >
            {isDeleting ? <><Spinner /> Sletter…</> : 'Slett'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Bundle Delete Dialog ───────────────────────────────────────────────────────

function BundleDeleteDialog({
  bundleName,
  onConfirm,
  onCancel,
}: {
  bundleName: string
  onConfirm: (detachOnly: boolean) => Promise<void>
  onCancel: () => void
}) {
  const [detachOnly, setDetachOnly] = useState(true)
  const [isDeleting, setIsDeleting] = useState(false)

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <p className="text-stone-700 font-medium mb-1">Slett bundle «{bundleName}»?</p>
        <p className="text-stone-400 text-sm mb-4">Hva skal skje med motivene?</p>
        <div className="space-y-3 mb-6">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="radio"
              checked={detachOnly}
              onChange={() => setDetachOnly(true)}
              disabled={isDeleting}
              className="mt-0.5 accent-[#C9A57A]"
            />
            <div>
              <div className="text-sm font-medium text-stone-700">Løsriv motivene (anbefalt)</div>
              <div className="text-xs text-stone-400">Motivene beholdes som løse motiver i galleriet</div>
            </div>
          </label>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="radio"
              checked={!detachOnly}
              onChange={() => setDetachOnly(false)}
              disabled={isDeleting}
              className="mt-0.5 accent-red-500"
            />
            <div>
              <div className="text-sm font-medium text-stone-700">Slett motivene også</div>
              <div className="text-xs text-red-400">Settet og motivene ligger i søppelkurven i 30 dager</div>
            </div>
          </label>
        </div>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            disabled={isDeleting}
            className="flex-1 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
          >
            Avbryt
          </button>
          <button
            onClick={async () => { setIsDeleting(true); await onConfirm(detachOnly) }}
            disabled={isDeleting}
            className="flex-1 py-2.5 bg-red-600 text-white rounded-xl text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-70 flex items-center justify-center gap-1.5"
          >
            {isDeleting ? <><Spinner /> Sletter…</> : 'Slett bundle'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Create Bundle Modal ────────────────────────────────────────────────────────

function CreateBundleModal({
  suggestedName,
  motifCount,
  onConfirm,
  onCancel,
}: {
  suggestedName?: string
  motifCount: number
  onConfirm: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(suggestedName || '')

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <h2 className="font-serif text-xl text-stone-700 mb-1">Lag bundle</h2>
        <p className="text-stone-400 text-sm mb-5">
          {motifCount} {motifCount === 1 ? 'motiv' : 'motiver'} samles i én bundle.
        </p>
        <div className="mb-5">
          <label className="block text-xs text-stone-500 mb-1">Bundle-navn</label>
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onConfirm(name.trim()) }}
            placeholder="F.eks. Mini Fruits"
            className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
          />
        </div>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors"
          >
            Avbryt
          </button>
          <button
            onClick={() => { if (name.trim()) onConfirm(name.trim()) }}
            disabled={!name.trim()}
            className="flex-1 py-2.5 bg-[#C9A57A] text-white rounded-xl text-sm font-medium hover:bg-[#b8925f] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Lag bundle
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Merge Bundles Modal ────────────────────────────────────────────────────────

function MergeBundlesModal({
  suggestedName,
  bundleCount,
  onConfirm,
  onCancel,
}: {
  suggestedName?: string
  bundleCount: number
  onConfirm: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(suggestedName || '')

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <h2 className="font-serif text-xl text-stone-700 mb-1">Slå sammen bundles</h2>
        <p className="text-stone-400 text-sm mb-5">
          {bundleCount} bundles og alle motivene deres samles til én flat bundle.
        </p>
        <div className="mb-5">
          <label className="block text-xs text-stone-500 mb-1">Navn på sammenslått bundle</label>
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onConfirm(name.trim()) }}
            placeholder="F.eks. BX Floral Alphabet"
            className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
          />
        </div>
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors"
          >
            Avbryt
          </button>
          <button
            onClick={() => { if (name.trim()) onConfirm(name.trim()) }}
            disabled={!name.trim()}
            className="flex-1 py-2.5 bg-[#C9A57A] text-white rounded-xl text-sm font-medium hover:bg-[#b8925f] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Slå sammen
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Kategori Editor ────────────────────────────────────────────────────────────

function KategoriEditor({ kategorier, onChange }: {
  kategorier: string[]
  onChange: (ks: string[]) => void
}) {
  const [customInput, setCustomInput] = useState('')

  function toggle(k: string) {
    onChange(kategorier.includes(k) ? kategorier.filter(x => x !== k) : [...kategorier, k])
  }

  function addCustom() {
    const trimmed = customInput.trim()
    if (trimmed && !kategorier.includes(trimmed)) onChange([...kategorier, trimmed])
    setCustomInput('')
  }

  const customKats = kategorier.filter(k => !KATEGORIER.includes(k))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {KATEGORIER.map(k => (
          <button key={k} type="button" onClick={() => toggle(k)}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-colors ${
              kategorier.includes(k)
                ? 'bg-stone-800 text-white border-stone-800'
                : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
            }`}>
            {k}
          </button>
        ))}
      </div>
      {customKats.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {customKats.map(k => (
            <span key={k} className="flex items-center gap-1 pl-2.5 pr-1.5 py-1 bg-stone-100 text-stone-700 rounded-lg text-xs border border-stone-200">
              {k}
              <button type="button" onClick={() => onChange(kategorier.filter(x => x !== k))}
                className="hover:text-red-400 transition-colors">
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input
          value={customInput}
          onChange={e => setCustomInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom() } }}
          placeholder="Legg til egen kategori…"
          className="flex-1 px-3 py-1.5 border border-stone-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-stone-200"
        />
        <button type="button" onClick={addCustom} disabled={!customInput.trim()}
          className="px-3 py-1.5 text-xs border border-stone-200 rounded-lg hover:bg-stone-50 text-stone-600 transition-colors disabled:opacity-40">
          Legg til
        </button>
      </div>
    </div>
  )
}

// ── Upload Modal ───────────────────────────────────────────────────────────────

type PesEntry = { name: string; path: string; getData: () => Promise<Uint8Array> }
type ImgEntry = { name: string; path: string; ext: string; getData: () => Promise<Uint8Array> }
type UploadBatch = { pes: PesEntry[]; img: ImgEntry[]; bx: BxFil[]; name: string }
type UploadMode = 'loose' | 'bundle'

function fileBytes(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then(b => new Uint8Array(b))
}

function UploadModal({ onDone, onUndone, onClose }: {
  onDone: (results: Embroidery[], summary: string, importId: string) => void
  onUndone: () => void
  onClose: () => void
}) {
  const [progress, setProgress] = useState('')
  const [progressPct, setProgressPct] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorDetails, setErrorDetails] = useState<ErrorDetails | null>(null)
  const [doneResult, setDoneResult] = useState<{ results: Embroidery[]; summary: string; importId: string } | null>(null)
  const [uploadMode, setUploadMode] = useState<UploadMode>('loose')
  const [bxMeldinger, setBxMeldinger] = useState<string[]>([])
  const [bundleName, setBundleName] = useState('')
  const [dragOver, setDragOver] = useState(false)
  // «Dette ser ut som en bundle»: the batches are collected, nothing is uploaded yet.
  const [bundleVarsel, setBundleVarsel] = useState<{ batches: UploadBatch[]; meldinger: string[]; importId: string; sjekk: OpplastingSjekk } | null>(null)
  const [angrer, setAngrer] = useState(false)
  const zipRef = useRef<HTMLInputElement>(null)
  const pesRef = useRef<HTMLInputElement>(null)
  const folderRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (folderRef.current) folderRef.current.setAttribute('webkitdirectory', '')
  }, [])

  function fail(err: unknown) {
    setUploading(false)
    setError(err instanceof Error ? err.message : 'Noe gikk galt')
    setErrorDetails(describeError(err))
  }

  async function handleFiles(files: File[]) {
    // Every row this upload makes carries it, so «Angre importen» can take all of them.
    const importId = crypto.randomUUID()
    setUploading(true)
    setError(null)
    setErrorDetails(null)
    setDoneResult(null)
    setBxMeldinger([])
    setBundleVarsel(null)
    let samlet: { batches: UploadBatch[]; meldinger: string[] }
    try {
      samlet = await collectBatches(files)
    } catch (err) {
      fail(err)
      return
    }
    if (uploadMode === 'loose') {
      const sjekk = sjekkOpplasting(samlet.batches.filter(b => b.pes.length > 0)
        .map(b => ({ pesStier: b.pes.map(p => p.path), bxAntall: b.bx.length })))
      if (sjekk.erBundle) {
        setUploading(false)
        setProgress('')
        setBundleVarsel({ ...samlet, importId, sjekk })
        return
      }
    }
    await uploadBatches(samlet.batches, uploadMode, samlet.meldinger, importId)
  }

  function chooseAfterWarning(mode: UploadMode | null) {
    const v = bundleVarsel
    setBundleVarsel(null)
    if (!v || !mode) return
    setUploadMode(mode)
    setUploading(true)
    void uploadBatches(v.batches, mode, v.meldinger, v.importId)
  }

  async function undoImport() {
    if (!doneResult) return
    setAngrer(true)
    setError(null)
    try {
      await moveImportToTrash(doneResult.importId)
      onUndone()
    } catch (err) {
      setAngrer(false)
      setError(err instanceof Error ? err.message : 'Klarte ikke angre importen')
    }
  }

  // ── Phase 2: uploads the collected batches. The mode is a parameter, not read from
  //    state: after the bundle warning, this runs from a closure that still holds the old mode.
  async function uploadBatches(batches: UploadBatch[], mode: UploadMode, meldinger: string[], importId: string) {
    const bxMeldingerSamlet: string[] = [...meldinger]
    try {
      const results: Embroidery[] = []
      let failedFiles = 0
      let previewsAttempted = 0
      let previewsSucceeded = 0

      async function processBatch(
        pesFiles: PesEntry[],
        imageFiles: ImgEntry[],
        batchName: string,
        mode: UploadMode,
        onFileDone: () => void = () => {},
        bxFiles: BxFil[] = [],
      ) {
        if (pesFiles.length === 0) {
          if (bxFiles.length > 0) {
            bxMeldingerSamlet.push(`${batchName}: BX-filer uten PES-filer — bruk «Last inn BX» på bundlen i stedet`)
          }
          return
        }
        // batchName already holds the bundle name typed in the modal, when there is one.
        const zipBundleName = batchName

        const motifMap = new Map<string, { sizeLabel: string; pesFile: PesEntry }[]>()

        if (mode === 'loose') {
          // All PES files in this batch belong to ONE motif — the user said so.
          // Use the batch name as the motif name; derive a per-file size label
          // from the filename heuristic (falls back to a running counter).
          const looseName = batchName.trim()
          const sizes: { sizeLabel: string; pesFile: PesEntry }[] = []
          let counter = 1
          for (const pf of pesFiles) {
            const { sizeLabel: guessed } = parsePesPath(pf.path)
            // Only use the guessed label if it looks like a real size (not fallback 'Standard')
            const sizeLabel = guessed === 'Standard'
              ? (pesFiles.length === 1 ? 'Standard' : String(counter))
              : guessed
            counter++
            sizes.push({ sizeLabel, pesFile: pf })
          }
          sizes.sort((a, b) => sizeOrder(a.sizeLabel) - sizeOrder(b.sizeLabel))
          if (sizes.length > 0) motifMap.set(looseName, sizes)
        } else {
          // Bundle mode: group by motif name derived from path/filename (existing logic)
          let dbgCount = 0
          for (const pf of pesFiles) {
            const parsed = parsePesPath(pf.path)
            if (dbgCount < 5) {
              console.log('[Embroidery] parsePesPath input:', pf.path)
              console.log('[Embroidery] parsePesPath result:', parsed.motifName, parsed.sizeLabel)
              dbgCount++
            }
            const { motifName, sizeLabel } = parsed
            if (!motifMap.has(motifName)) motifMap.set(motifName, [])
            motifMap.get(motifName)!.push({ sizeLabel, pesFile: pf })
          }
          for (const sizes of motifMap.values()) {
            sizes.sort((a, b) => sizeOrder(a.sizeLabel) - sizeOrder(b.sizeLabel))
          }
        }

        let motifIdx = 0
        const totalMotifs = motifMap.size
        const batchResults: Embroidery[] = []

        for (const [motifName, sizes] of motifMap) {
          motifIdx++
          setProgress(`Laster opp ${motifName} (${motifIdx}/${totalMotifs})…`)

          const embSizes: EmbroiderySize[] = []
          // Keep raw PES bytes for the representative size so we can render if no BMP
          const pesDataCache = new Map<string, Uint8Array>()

          for (const { sizeLabel, pesFile } of sizes) {
            const pesData = await pesFile.getData()
            pesDataCache.set(sizeLabel, pesData)
            const storageFilename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${pesFile.name}`
            const { error: upErr } = await supabase.storage
              .from('embroidery-files')
              .upload(storageFilename, pesData, { contentType: 'application/octet-stream' })
            onFileDone()
            if (upErr) {
              console.error('[Embroidery] Upload-feil for', storageFilename, upErr)
              failedFiles++
              continue
            }
            const { data: urlData } = supabase.storage.from('embroidery-files').getPublicUrl(storageFilename)
            let widthMm: number | undefined
            let heightMm: number | undefined
            try {
              const bounds = await fetchPesBounds(pesData)
              if (bounds) { widthMm = bounds.widthMm; heightMm = bounds.heightMm }
            } catch { /* ignore per-file failure */ }
            embSizes.push({ id: uid(), sizeLabel, pesUrl: urlData.publicUrl, pesFilename: pesFile.name, pesPath: pesFile.path, widthMm, heightMm })
          }

          if (embSizes.length === 0) {
            console.warn('[Embroidery] Ingen PES-filer ble lastet opp for motiv', motifName)
            continue
          }

          let coverImage = ''
          let bmpPreview = ''

          // Bare letter/char from motif name — strip " (stor)" / " (liten)" suffix for filename comparison
          const motifChar = motifName.replace(/ \(.*?\)$/, '').trim().toLowerCase().replace(/\s+/g, '')
          // Category folder of this motif's PES files — used to restrict image matching to same folder
          const motifCat = pathCategory(sizes[0]?.pesFile.path || '')

          // Find matching image file: .jpg/.jpeg/.png/.bmp
          // If PES files are in a category folder (CAPITAL/SMALL/NUMBERS), the image must be too.
          // This prevents CAPITAL/A.PNG from being used as cover for motif 'a (liten)'.
          const matchedImg = imageFiles.find(img => {
            if (motifCat && pathCategory(img.path) !== motifCat) return false
            const imgNameLower = img.name.toLowerCase()
              .replace(/\.(bmp|jpg|jpeg|png)$/i, '')
              .replace(/\s+/g, '')
            if (imgNameLower === motifChar) return true
            if (imgNameLower.startsWith(motifChar) && motifChar.length > 0) return true
            const firstPes = sizes[0]?.pesFile.name.replace(/\.pes$/i, '').toLowerCase().replace(/\s+/g, '')
            if (firstPes && imgNameLower === firstPes) return true
            return false
          })

          if (matchedImg) {
            console.log('[Embroidery] Cover for motiv', motifName, 'hentet fra', matchedImg.path)
            const imgData = await matchedImg.getData()
            let imgBlob: Blob | null = null
            let uploadFilename = ''

            if (matchedImg.ext === 'bmp') {
              const dataUrl = await bmpToDataUrl(imgData as Uint8Array<ArrayBuffer>)
              if (dataUrl) {
                const res2 = await fetch(dataUrl)
                imgBlob = await res2.blob()
                uploadFilename = `embroidery-bmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`
              }
            } else {
              const mime = matchedImg.ext === 'png' ? 'image/png' : 'image/jpeg'
              imgBlob = new Blob([imgData.buffer as ArrayBuffer], { type: mime })
              const outExt = matchedImg.ext === 'jpeg' ? 'jpg' : matchedImg.ext
              uploadFilename = `embroidery-img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${outExt}`
            }

            if (imgBlob) {
              const { error: imgErr } = await supabase.storage
                .from('embroidery-files')
                .upload(uploadFilename, imgBlob, { contentType: imgBlob.type })
              if (!imgErr) {
                const { data: imgUrlData } = supabase.storage.from('embroidery-files').getPublicUrl(uploadFilename)
                coverImage = imgUrlData.publicUrl
                bmpPreview = imgUrlData.publicUrl
              }
            }
          } else {
            // PES rendering path — pick the representative (middle) size
            const repIdx = Math.floor(sizes.length / 2)
            const repSize = sizes[repIdx]
            console.log('[Embroidery] Cover for motiv', motifName, 'hentet fra', repSize.pesFile.name)
            const repPesData = pesDataCache.get(repSize.sizeLabel)
            if (repPesData) {
              setProgress(`Rendrer forhåndsvisning for ${motifName}…`)
              previewsAttempted++
              try {
                const renderResult = await renderPesPreviewWithRetry(repPesData)
                if (renderResult?.png_base64) {
                  const mime = renderResult.content_type || 'image/jpeg'
                  const ext = mime === 'image/jpeg' ? 'jpg' : 'png'
                  const pngBlob = base64ToBlob(renderResult.png_base64, mime)
                  const pngFilename = `embroidery-rendered-${Date.now()}-${uid()}.${ext}`
                  const { error: renderErr } = await supabase.storage
                    .from('embroidery-files')
                    .upload(pngFilename, pngBlob, { contentType: mime })
                  if (!renderErr) {
                    const { data: renderUrl } = supabase.storage.from('embroidery-files').getPublicUrl(pngFilename)
                    coverImage = renderUrl.publicUrl
                    bmpPreview = renderUrl.publicUrl
                    previewsSucceeded++
                  } else {
                    console.warn('[Embroidery] Opplasting av rendret forhåndsvisning feilet for', motifName, renderErr)
                  }
                } else {
                  // Every attempt inside renderPesPreviewWithRetry carries its own 15s
                  // timeout, so a null result here means genuine failure/timeout, not a hang —
                  // log which size failed and move on to the next motif.
                  console.warn('[Embroidery] Forhåndsvisning tidsavbrutt eller feilet for', motifName, repSize.sizeLabel)
                }
              } catch (renderErr) {
                console.warn('[Embroidery] PES rendering feilet for', motifName, renderErr)
              }
              // Yield to the UI thread between renders so the progress text keeps
              // updating on mobile instead of the tab looking frozen.
              await new Promise(r => setTimeout(r, 0))
            }
          }

          // If the files have significantly different aspect ratios they are variants
          // (different designs), not sizes (same design at different scales).
          const sizesWithBounds = embSizes.filter(s => s.widthMm && s.heightMm)
          const erVarianter = (() => {
            if (sizesWithBounds.length < 2) return false
            const ratios = sizesWithBounds.map(s => s.widthMm! / s.heightMm!)
            const avg = ratios.reduce((a, b) => a + b) / ratios.length
            const variasjon = (Math.max(...ratios) - Math.min(...ratios)) / avg
            return variasjon > 0.03
          })()

          if (erVarianter) {
            for (const embSize of embSizes) {
              const splitNavn = embSize.pesFilename.replace(/\.pes$/i, '').replace(/[_-]+/g, ' ').trim()
              const splitData: EmbroideryData = {
                navn: splitNavn,
                designer: '', kategori: '',
                coverImage, bmpPreview,
                customImage: '', useCustomImage: false,
                sizes: [embSize],
                notater: '',
                importId,
              }
              const { data: rows, error: insErr } = await supabase
                .from('embroidery').insert({ data: splitData }).select()
              if (insErr) {
                console.error('[Embroidery] DB insert-feil (variant):', insErr)
              } else if (rows?.[0]) {
                batchResults.push(rows[0] as Embroidery)
              }
            }
          } else {
            const embData: EmbroideryData = {
              navn: motifName,
              designer: '',
              kategori: '',
              coverImage,
              bmpPreview,
              customImage: '',
              useCustomImage: false,
              sizes: embSizes,
              notater: '',
              importId,
            }

            const { data: rows, error: insErr } = await supabase
              .from('embroidery')
              .insert({ data: embData })
              .select()
            if (insErr) {
              console.error('[Embroidery] DB insert-feil:', insErr)
            } else if (rows?.[0]) {
              batchResults.push(rows[0] as Embroidery)
            }
          }
        }

        // If bundle mode: create bundle and link motifs
        if (mode === 'bundle' && batchResults.length > 0) {
          setProgress(`Oppretter bundle «${zipBundleName}»…`)
          const firstCover = batchResults[0]?.data.coverImage || ''
          const bundleData: EmbroideryBundleData = {
            navn: zipBundleName,
            designer: '',
            kategori: '',
            coverImage: firstCover,
            customImage: '',
            useCustomImage: false,
            notater: '',
            importId,
          }
          const { data: bundleRows, error: bundleErr } = await supabase
            .from('embroidery_bundles')
            .insert({ data: bundleData })
            .select()
          if (!bundleErr && bundleRows?.[0]) {
            const bundle = bundleRows[0] as EmbroideryBundle
            for (const motif of batchResults) {
              await supabase
                .from('embroidery')
                .update({ data: { ...motif.data, bundleId: bundle.id } })
                .eq('id', motif.id)
            }
            if (bxFiles.length > 0) {
              setProgress(`Leser fontmetrikk fra ${bxFiles.length} BX-filer…`)
              const tommer = tommerForSizes(batchResults.flatMap(m => m.data.sizes))
              const { perTomme, meldinger } = await lesBxFiler(bxFiles, parseBxViaApi, tommer)
              bxMeldingerSamlet.push(...meldinger.map(m => `${zipBundleName}: ${m}`))
              if (Object.keys(perTomme).length > 0) {
                const { error: bxErr } = await supabase.from('embroidery_bundles')
                  .update({ data: slaaInnBx(bundle.data, perTomme) }).eq('id', bundle.id)
                bxMeldingerSamlet.push(bxErr
                  ? `${zipBundleName}: BX-metrikken ble ikke lagret (${bxErr.message})`
                  : `${zipBundleName}: BX-metrikk lest inn for ${Object.keys(perTomme).sort((a, b) => parseFloat(a) - parseFloat(b)).map(t => `${t}"`).join(', ')} — merket som font`)
              }
            }
          }
        } else if (bxFiles.length > 0) {
          bxMeldingerSamlet.push(mode === 'bundle'
            ? `${batchName}: ${bxFiles.length} BX-filer ikke lest inn — ingen motiver ble lastet opp`
            : `${batchName}: ${bxFiles.length} BX-filer ignorert — fontmetrikk leses bare inn i bundle-modus`)
        }

        results.push(...batchResults)
      }

      // ── Count total PES files, then process all batches with progress tracking.
      const totalPes = Math.max(1, batches.reduce((s, b) => s + b.pes.length, 0))
      let donePes = 0
      setProgressPct(0)

      for (const batch of batches) {
        await processBatch(batch.pes, batch.img, batch.name, mode, () => {
          donePes++
          setProgressPct(Math.round(donePes / totalPes * 100))
        }, batch.bx)
      }

      setProgressPct(100)
      const previewNote = previewsAttempted > 0
        ? ` — ${previewsSucceeded} av ${previewsAttempted} forhåndsvisninger laget`
        : ''
      setProgress(`Ferdig${previewNote}`)

      setBxMeldinger(bxMeldingerSamlet)
      setUploading(false)
      const summary = failedFiles > 0
        ? `${results.length} motiver lagt til, ${failedFiles} filer feilet`
        : `${results.length} motiver lagt til`
      // Show an explicit end state with a close button instead of auto-closing —
      // the PES files are already uploaded at this point, so the modal must never
      // be able to get stuck even if something downstream (e.g. a preview) failed.
      setDoneResult({ results, summary, importId })
    } catch (err) {
      fail(err)
    }
  }

  // ── Phase 1: Collect all batches (unzip ZIPs) without uploading anything. This lets
  //    us count total PES files across the whole job, and check for a bundle, first.
  async function collectBatches(files: File[]): Promise<{ batches: UploadBatch[]; meldinger: string[] }> {
    const meldinger: string[] = []
    // Separate files by type
    const zipFiles = files.filter(f => /\.zip$/i.test(f.name))
    const pesRawFiles = files.filter(f => /\.pes$/i.test(f.name))
    const imgRawFiles = files.filter(f => /\.(bmp|jpg|jpeg|png)$/i.test(f.name))
    const bxRawFiles = files.filter(f => /\.bx$/i.test(f.name))

    const batches: UploadBatch[] = []

    const JSZip = (await import('jszip')).default
    for (const zipFile of zipFiles) {
      setProgress(`Pakker ut ${zipFile.name}…`)
      const zip = await JSZip.loadAsync(zipFile)

      const zipPes: PesEntry[] = []
      const zipImg: ImgEntry[] = []
      const zipBx: BxFil[] = []

      // JSZip reads entry names directly from ZIP binary headers — original case is preserved.
      zip.forEach((relativePath, zipEntry) => {
        if (zipEntry.dir) return
        const lower = relativePath.toLowerCase()
        // Windows-bygde ZIP-er kan ha \ som stiseparator internt i arkivet — uten denne
        // normaliseringen blir hele den interne stien (med backslash og alt) brukt som
        // filnavn, som til slutt ender opp i storage-objektnøkkelen og gir en ubrukelig
        // (%5C-kodet) URL. parsePesPath/pathCategory normaliserer allerede — dette var
        // det eneste stedet som ikke gjorde det.
        const name = relativePath.replace(/\\/g, '/').split('/').pop() ?? relativePath
        if (lower.endsWith('.pes')) {
          zipPes.push({ name, path: relativePath, getData: () => zipEntry.async('uint8array') })
        } else if (lower.endsWith('.bx')) {
          zipBx.push({ sti: relativePath, getData: () => zipEntry.async('uint8array') })
        } else if (/\.(bmp|jpg|jpeg|png)$/.test(lower)) {
          const ext = lower.split('.').pop()!
          zipImg.push({ name, path: relativePath, ext, getData: () => zipEntry.async('uint8array') })
        }
      })

      const batchName = bundleName.trim() ||
        zipFile.name.replace(/\.zip$/i, '').replace(/[-_]/g, ' ')
      batches.push({ pes: zipPes, img: zipImg, bx: zipBx, name: batchName })
    }

    if (pesRawFiles.length > 0) {
      const pesBatch: PesEntry[] = pesRawFiles.map(f => ({
        name: f.name,
        path: f.webkitRelativePath || f.name,
        getData: () => fileBytes(f),
      }))
      const imgBatch: ImgEntry[] = imgRawFiles.map(f => {
        const ext = f.name.toLowerCase().split('.').pop()!
        return { name: f.name, path: f.webkitRelativePath || f.name, ext, getData: () => fileBytes(f) }
      })
      const firstRelative = pesRawFiles[0].webkitRelativePath
      const looseDefaultName = firstRelative
        ? firstRelative.split('/')[0]
        : pesRawFiles[0].name.replace(/\.pes$/i, '')
      const bxBatch: BxFil[] = bxRawFiles.map(f => ({ sti: f.webkitRelativePath || f.name, getData: () => fileBytes(f) }))
      batches.push({ pes: pesBatch, img: imgBatch, bx: bxBatch, name: bundleName.trim() || looseDefaultName })
    } else if (bxRawFiles.length > 0) {
      meldinger.push(`${bxRawFiles.length} BX-filer uten PES-filer — bruk «Last inn BX» på bundlen i stedet`)
    }
    return { batches, meldinger }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files).filter(f =>
      /\.(zip|pes|bx|bmp|jpg|jpeg|png)$/i.test(f.name)
    )
    if (files.length > 0) handleFiles(files)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-serif text-2xl text-stone-700">Last opp broderifiler</h2>
          {!uploading && !doneResult && (
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-400 transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>

        {!uploading && !doneResult && !bundleVarsel && (
          <>
            {/* Mode toggle */}
            <div className="mb-4">
              <p className="text-xs text-stone-500 mb-2">Legg til som:</p>
              <div className="flex rounded-xl border border-stone-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setUploadMode('loose')}
                  className={`flex-1 py-2 text-sm transition-colors ${
                    uploadMode === 'loose'
                      ? 'bg-stone-800 text-white'
                      : 'bg-white text-stone-500 hover:bg-stone-50'
                  }`}
                >
                  Løse motiver
                </button>
                <button
                  type="button"
                  onClick={() => setUploadMode('bundle')}
                  className={`flex-1 py-2 text-sm transition-colors ${
                    uploadMode === 'bundle'
                      ? 'bg-stone-800 text-white'
                      : 'bg-white text-stone-500 hover:bg-stone-50'
                  }`}
                >
                  Bundle
                </button>
              </div>
            </div>

            {uploadMode === 'bundle' && (
              <div className="mb-4">
                <label className="block text-xs text-stone-500 mb-1">Bundle-navn (valgfritt — hentes fra filnavn)</label>
                <input
                  value={bundleName}
                  onChange={e => setBundleName(e.target.value)}
                  placeholder="F.eks. Mini Fruits"
                  className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
                />
              </div>
            )}
          </>
        )}

        {error && (
          <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 space-y-2">
            <p>{error}</p>
            {errorDetails && <ErrorDetailsView details={errorDetails} context="Last opp broderifiler" />}
          </div>
        )}

        {uploading ? (
          <div className="py-5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="flex-1 bg-stone-200 rounded-full h-2 overflow-hidden">
                <div
                  className="h-2 rounded-full transition-all duration-300 ease-out"
                  style={{ width: `${progressPct}%`, backgroundColor: '#C9A57A' }}
                />
              </div>
              <span className="text-sm font-medium text-stone-500 tabular-nums w-14 text-right flex-shrink-0">
                {progressPct === 100 ? 'Ferdig ✓' : `${progressPct} %`}
              </span>
            </div>
            <div className="flex items-center gap-2 text-stone-500 text-sm min-h-[1.25rem]">
              {progressPct < 100 && <Spinner />}
              <span className="truncate">{progress || 'Behandler…'}</span>
            </div>
          </div>
        ) : bundleVarsel ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-medium text-stone-800">Dette ser ut som en bundle</h3>
              <p className="text-sm text-stone-600 mt-1">
                Som løse blir hver opplasting ett motiv med alle filene som størrelser.
                {' '}{bundleVarsel.sjekk.filer} PES-fil{bundleVarsel.sjekk.filer === 1 ? '' : 'er'} blir
                {' '}{bundleVarsel.sjekk.motiver} motiv{bundleVarsel.sjekk.motiver === 1 ? '' : 'er'} som bundle.
              </p>
            </div>
            {bundleVarsel.sjekk.eksempler.length > 0 && (
              <p className="text-sm text-stone-600">
                For eksempel: {bundleVarsel.sjekk.eksempler.map(n => `«${n}»`).join(', ')}
                {bundleVarsel.sjekk.motiver > bundleVarsel.sjekk.eksempler.length ? ' …' : ''}
              </p>
            )}
            <div className="text-xs text-stone-500 bg-stone-50 rounded-xl px-3 py-2">
              <p className="mb-1">Dette slo til:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {bundleVarsel.sjekk.tegn.map((t, i) => <li key={i}>{beskrivTegn(t)}</li>)}
              </ul>
            </div>
            <div className="space-y-2">
              <button
                autoFocus
                onClick={() => chooseAfterWarning('bundle')}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors ring-2 ring-offset-2 ring-[#C9A57A]"
              >
                Legg til som bundle
              </button>
              <button
                onClick={() => chooseAfterWarning('loose')}
                className="w-full py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors"
              >
                Fortsett som løse
              </button>
              <button
                onClick={() => chooseAfterWarning(null)}
                className="w-full py-2.5 text-sm text-stone-500 hover:text-stone-700 transition-colors"
              >
                Avbryt
              </button>
            </div>
          </div>
        ) : doneResult ? (
          <div className="py-5 space-y-4">
            <div className="flex items-center gap-3 text-stone-600">
              <svg className="w-8 h-8 text-emerald-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <div className="text-sm">
                <p className="font-medium">{doneResult.summary}</p>
                {progress && <p className="text-stone-400">{progress}</p>}
              </div>
            </div>
            {bxMeldinger.length > 0 && (
              <ul className="text-xs text-stone-500 space-y-1 bg-stone-50 rounded-xl px-3 py-2">
                {bxMeldinger.map((m, i) => <li key={i}>{m}</li>)}
              </ul>
            )}
            <div className="flex gap-2">
              {doneResult.results.length > 0 && (
                <button
                  onClick={() => void undoImport()}
                  disabled={angrer}
                  className="flex-1 py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors disabled:opacity-50"
                >
                  {angrer ? 'Angrer …' : 'Angre importen'}
                </button>
              )}
              <button
                onClick={() => onDone(doneResult.results, doneResult.summary, doneResult.importId)}
                disabled={angrer}
                className="flex-1 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-50"
              >
                Lukk
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Drop zone */}
            <div
              onDragOver={e => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors ${
                dragOver
                  ? 'border-[#C9A57A] bg-amber-50'
                  : 'border-stone-200 bg-stone-50'
              }`}
            >
              <p className="text-sm text-stone-500 mb-4">Dra inn ZIP- eller PES-filer her</p>
              <div className="space-y-2">
                <button
                  onClick={() => zipRef.current?.click()}
                  className="w-full py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 bg-white hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  Velg ZIP-filer
                </button>
                <button
                  onClick={() => pesRef.current?.click()}
                  className="w-full py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 bg-white hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  Velg PES-filer
                </button>
                <button
                  onClick={() => folderRef.current?.click()}
                  className="w-full py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 bg-white hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
                  </svg>
                  Velg mappe
                  <span className="text-xs text-stone-400">(best på desktop)</span>
                </button>
              </div>
            </div>

            {/* Hidden file inputs */}
            <input
              ref={zipRef}
              type="file"
              accept=".zip"
              multiple
              className="hidden"
              onChange={e => { if (e.target.files?.length) handleFiles(Array.from(e.target.files)) }}
            />
            <input
              ref={pesRef}
              type="file"
              accept=".pes"
              multiple
              className="hidden"
              onChange={e => { if (e.target.files?.length) handleFiles(Array.from(e.target.files)) }}
            />
            <input
              ref={folderRef}
              type="file"
              multiple
              className="hidden"
              onChange={e => { if (e.target.files?.length) handleFiles(Array.from(e.target.files)) }}
            />

            <button
              onClick={onClose}
              className="w-full py-2.5 border border-stone-200 rounded-xl text-sm text-stone-600 hover:bg-stone-50 transition-colors"
            >
              Avbryt
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Embroidery Card ────────────────────────────────────────────────────────────
// item er typet strukturelt (ikke den nominelle Embroidery ovenfor) med bare feltene kortet
// faktisk leser, slik at arranger-siden kan gjenbruke akkurat dette kortet med sin egen,
// smalere Embroidery-type ("speiler kun feltene arrangeringsverktøyet trenger") i stedet for
// å bygge en ny, lignende kortstil der.
export interface KortMotiv {
  id: string
  data: {
    navn: string
    sizes: { id: string }[]
    coverImage: string
    bmpPreview: string
    customImage: string
    useCustomImage: boolean
    kategori?: string
    kategorier?: string[]
    rating?: number
  }
}

export function EmbroideryCard({
  item,
  onEdit,
  onDelete,
  selectionMode = false,
  selected = false,
  onToggleSelect,
}: {
  item: KortMotiv
  onEdit: () => void
  onDelete?: () => void
  selectionMode?: boolean
  selected?: boolean
  onToggleSelect?: () => void
}) {
  const d = item.data
  const imgSrc = d.useCustomImage ? d.customImage : (d.coverImage || d.bmpPreview)

  function handleClick() {
    if (selectionMode) {
      onToggleSelect?.()
    } else {
      onEdit()
    }
  }

  return (
    <article
      onClick={handleClick}
      className={`group bg-white rounded-xl border shadow-sm hover:shadow-md transition-all cursor-pointer overflow-hidden flex flex-col relative min-w-0 ${
        selected ? 'border-[#C9A57A] ring-2 ring-[#C9A57A]/30' : 'border-stone-200'
      }`}
    >
      <div className="relative aspect-[5/4] overflow-hidden bg-stone-50">
        {imgSrc ? (
          <img src={imgSrc} alt={d.navn} className="w-full h-full object-contain" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <svg className="w-10 h-10 text-stone-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z" />
            </svg>
          </div>
        )}

        {selectionMode && (
          <div className={`absolute top-2 left-2 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
            selected ? 'bg-[#C9A57A] border-[#C9A57A]' : 'bg-white/80 border-stone-300'
          }`}>
            {selected && (
              <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </div>
        )}

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent px-3 py-2.5">
          <h3 className="font-serif text-sm font-semibold text-white leading-tight truncate">
            {d.navn ? displayMotifName(d.navn) : <span className="italic font-light opacity-70">Uten navn</span>}
          </h3>
          <p className="text-xs text-white/70">{d.sizes.length} {d.sizes.length === 1 ? 'størrelse' : 'størrelser'}</p>
        </div>
      </div>

      <div className="flex items-center justify-between px-3 py-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {d.rating ? (
            <StarRating rating={d.rating} size="sm" />
          ) : (
            <span className="text-xs text-stone-300">{d.sizes.length} {d.sizes.length === 1 ? 'størrelse' : 'størrelser'}</span>
          )}
          {getKats(d).length > 0 && (
            <span className="text-xs text-stone-400 truncate">
              {getKats(d)[0]}{getKats(d).length > 1 ? ` +${getKats(d).length - 1}` : ''}
            </span>
          )}
        </div>
        {!selectionMode && onDelete && (
          <button
            onClick={e => { e.stopPropagation(); onDelete() }}
            aria-label={`Slett ${d.navn ? displayMotifName(d.navn) : 'motivet'}`}
            className="flex-shrink-0 p-1.5 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        )}
      </div>
    </article>
  )
}

// ── Bundle Card ────────────────────────────────────────────────────────────────

function BundleCard({ bundle, motifCount, onClick, selectionMode = false, selected = false, onToggleSelect }: {
  bundle: EmbroideryBundle
  motifCount: number
  onClick: () => void
  selectionMode?: boolean
  selected?: boolean
  onToggleSelect?: () => void
}) {
  const d = bundle.data
  const imgSrc = d.useCustomImage ? d.customImage : d.coverImage

  function handleClick() {
    if (selectionMode) onToggleSelect?.()
    else onClick()
  }

  return (
    <article
      onClick={handleClick}
      className={`group bg-white rounded-xl border shadow-sm hover:shadow-md transition-all cursor-pointer overflow-hidden flex flex-col relative min-w-0 ${
        selected ? 'border-[#C9A57A] ring-2 ring-[#C9A57A]/30' : 'border-stone-200'
      }`}
    >
      <div className="relative aspect-[5/4] overflow-hidden bg-stone-50">
        {imgSrc ? (
          <img src={imgSrc} alt={d.navn} className="w-full h-full object-contain" />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <svg className="w-10 h-10 text-stone-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
            </svg>
          </div>
        )}

        {selectionMode && (
          <div className={`absolute top-2 right-2 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
            selected ? 'bg-[#C9A57A] border-[#C9A57A]' : 'bg-white/80 border-stone-300'
          }`}>
            {selected && (
              <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            )}
          </div>
        )}

        {/* Bundle badge */}
        <div className="absolute top-2 left-2 bg-black/55 text-white text-[10px] px-2 py-0.5 rounded-full backdrop-blur-sm flex items-center gap-1">
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
          </svg>
          Bundle
        </div>

        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent px-3 py-2.5">
          <h3 className="font-serif text-sm font-semibold text-white leading-tight truncate">
            {d.navn || <span className="italic font-light opacity-70">Uten navn</span>}
          </h3>
          <p className="text-xs text-white/70">{motifCount} {motifCount === 1 ? 'motiv' : 'motiver'}</p>
        </div>
      </div>

      <div className="flex items-center px-3 py-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          {d.rating ? (
            <StarRating rating={d.rating} size="sm" />
          ) : (
            <span className="text-xs text-stone-300">{motifCount} {motifCount === 1 ? 'motiv' : 'motiver'}</span>
          )}
          {getKats(d).length > 0 && (
            <span className="text-xs text-stone-400 truncate">
              {getKats(d)[0]}{getKats(d).length > 1 ? ` +${getKats(d).length - 1}` : ''}
            </span>
          )}
        </div>
      </div>
    </article>
  )
}

// ── Sortable gallery item wrapper (drag-and-drop) ─────────────────────────────

function SortableGalleryItem({ id, isDragMode, children }: {
  id: string
  isDragMode: boolean
  children: React.ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !isDragMode,
  })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      {...attributes}
      {...listeners}
    >
      {children}
    </div>
  )
}

// ── Bundle motif operation modals ──────────────────────────────────────────────

function MergeModal({ selectedMotifs, onMerge, onClose, saving }: {
  selectedMotifs: Embroidery[]
  onMerge: (name: string) => void
  onClose: () => void
  saving: boolean
}) {
  const totalSizes = selectedMotifs.reduce((s, m) => s + m.data.sizes.length, 0)
  const [name, setName] = useState(selectedMotifs[0]?.data.navn ?? '')
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <h3 className="font-serif text-lg text-stone-700">Slå sammen motiver</h3>
        <p className="text-sm text-stone-500">
          Slår sammen {selectedMotifs.length} motiver med {totalSizes} størrelser totalt til ett motiv.
        </p>
        <div>
          <label className="block text-xs text-stone-500 mb-1">Navn på det sammenslåtte motivet</label>
          <input
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
          />
        </div>
        <div className="flex gap-3 justify-end pt-1">
          <button onClick={onClose} disabled={saving}
            className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-40">
            Avbryt
          </button>
          <button onClick={() => onMerge(name.trim() || selectedMotifs[0].data.navn)} disabled={saving || !name.trim()}
            className="px-4 py-2 text-sm rounded-xl bg-[#C9A57A] text-white hover:bg-[#b8925f] disabled:opacity-40 flex items-center gap-2">
            {saving && <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
            Slå sammen
          </button>
        </div>
      </div>
    </div>
  )
}

function SplitModal({ motif, onSplit, onClose, saving }: {
  motif: Embroidery
  onSplit: (names: string[]) => void
  onClose: () => void
  saving: boolean
}) {
  const [names, setNames] = useState<string[]>(
    motif.data.sizes.map(s => `${motif.data.navn} – ${s.sizeLabel}`)
  )
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <h3 className="font-serif text-lg text-stone-700">Del opp motiv</h3>
        <p className="text-sm text-stone-500">
          Deler opp «{motif.data.navn}» i {motif.data.sizes.length} separate motiver. Gi hvert et navn:
        </p>
        <div className="space-y-2">
          {motif.data.sizes.map((size, i) => (
            <div key={size.id}>
              <label className="block text-[10px] text-stone-400 mb-0.5">{size.sizeLabel}</label>
              <input
                value={names[i]}
                onChange={e => setNames(prev => prev.map((n, j) => j === i ? e.target.value : n))}
                className="w-full px-3 py-1.5 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
              />
            </div>
          ))}
        </div>
        <div className="flex gap-3 justify-end pt-1">
          <button onClick={onClose} disabled={saving}
            className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-40">
            Avbryt
          </button>
          <button onClick={() => onSplit(names)} disabled={saving}
            className="px-4 py-2 text-sm rounded-xl bg-[#C9A57A] text-white hover:bg-[#b8925f] disabled:opacity-40 flex items-center gap-2">
            {saving && <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
            Del opp
          </button>
        </div>
      </div>
    </div>
  )
}

function MoveSizeModal({ motif, otherMotifs, onMove, onClose, saving }: {
  motif: Embroidery
  otherMotifs: Embroidery[]
  onMove: (size: EmbroiderySize, toMotifId: string) => void
  onClose: () => void
  saving: boolean
}) {
  const [selectedSize, setSelectedSize] = useState<EmbroiderySize | null>(null)
  const [targetId, setTargetId] = useState<string>('')
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 space-y-4">
        <h3 className="font-serif text-lg text-stone-700">Flytt størrelse</h3>
        <div>
          <p className="text-xs text-stone-500 mb-2">Velg størrelse fra «{motif.data.navn}»:</p>
          <div className="flex flex-wrap gap-2">
            {motif.data.sizes.map(s => (
              <button
                key={s.id}
                onClick={() => setSelectedSize(s)}
                className={`px-3 py-1 text-xs rounded-lg border transition-colors ${
                  selectedSize?.id === s.id
                    ? 'bg-[#C9A57A] text-white border-[#C9A57A]'
                    : 'border-stone-200 text-stone-600 hover:border-stone-400'
                }`}
              >
                {s.sizeLabel}
              </button>
            ))}
          </div>
        </div>
        {selectedSize && (
          <div>
            <p className="text-xs text-stone-500 mb-2">Flytt til:</p>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {otherMotifs.map(m => (
                <button
                  key={m.id}
                  onClick={() => setTargetId(m.id)}
                  className={`w-full text-left px-3 py-2 text-sm rounded-xl border transition-colors ${
                    targetId === m.id
                      ? 'bg-stone-100 border-stone-400 font-medium'
                      : 'border-stone-200 text-stone-600 hover:bg-stone-50'
                  }`}
                >
                  {m.data.navn || 'Uten navn'}
                  <span className="text-xs text-stone-400 ml-1">({m.data.sizes.length} str.)</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex gap-3 justify-end pt-1">
          <button onClick={onClose} disabled={saving}
            className="px-4 py-2 text-sm rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 disabled:opacity-40">
            Avbryt
          </button>
          <button
            onClick={() => { if (selectedSize && targetId) onMove(selectedSize, targetId) }}
            disabled={saving || !selectedSize || !targetId}
            className="px-4 py-2 text-sm rounded-xl bg-[#C9A57A] text-white hover:bg-[#b8925f] disabled:opacity-40 flex items-center gap-2">
            {saving && <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />}
            Flytt
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Bundle Motif Card (used inside BundleDetail) ───────────────────────────────

function BundleMotifCard({ item, onClick, onRemove, onRegenerate, editMode = false, selected = false, onToggle, renaming = false, renameValue = '', onRenameChange, onRenameSubmit, onRenameCancel }: {
  item: Embroidery
  onClick: () => void
  onRemove: () => void
  onRegenerate?: () => void
  editMode?: boolean
  selected?: boolean
  onToggle?: () => void
  renaming?: boolean
  renameValue?: string
  onRenameChange?: (v: string) => void
  onRenameSubmit?: () => void
  onRenameCancel?: () => void
}) {
  const d = item.data
  const [regenState, setRegenState] = useState<'idle' | 'loading' | 'error'>('idle')
  const [localImgSrc, setLocalImgSrc] = useState<string | null>(null)
  const imgSrc = localImgSrc ?? (d.useCustomImage ? d.customImage : (d.coverImage || d.bmpPreview))

  async function handleRegenerate(e: React.MouseEvent) {
    e.stopPropagation()
    setRegenState('loading')
    const newUrl = await regenCoverFromSizes(item.data.sizes)
    if (newUrl) {
      const updatedData = { ...item.data, coverImage: newUrl, bmpPreview: newUrl }
      await supabase.from('embroidery').update({ data: updatedData }).eq('id', item.id)
      setLocalImgSrc(newUrl)
      setRegenState('idle')
      onRegenerate?.()
    } else {
      setRegenState('error')
    }
  }

  function handleClick() {
    if (editMode) { onToggle?.(); return }
    onClick()
  }

  return (
    <div className="relative">
      <article
        onClick={handleClick}
        className={`group bg-white rounded-xl border shadow-sm hover:shadow-md transition-all cursor-pointer overflow-hidden min-w-0 ${
          selected ? 'border-[#C9A57A] ring-2 ring-[#C9A57A]/30' : 'border-stone-200'
        }`}
      >
        <div className="relative aspect-[5/4] overflow-hidden bg-stone-50">
          {imgSrc ? (
            <img src={imgSrc} alt={d.navn} className="w-full h-full object-contain" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5">
              {regenState === 'loading' ? (
                <svg className="w-6 h-6 animate-spin text-[#C9A57A]" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                </svg>
              ) : (
                <>
                  <svg className="w-8 h-8 text-stone-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                      d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z" />
                  </svg>
                  {!editMode && d.sizes.length > 0 && (
                    <button
                      onClick={handleRegenerate}
                      className="flex items-center gap-1 px-2 py-1 text-[10px] bg-[#F5EFE6] text-[#8B6340] rounded-lg border border-[#D4A574] hover:bg-[#e8d5c0] transition-colors"
                      title="Regenerer forhåndsvisning"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                      Regenerer
                    </button>
                  )}
                  {regenState === 'error' && (
                    <span className="text-[9px] text-red-400">Feilet</span>
                  )}
                </>
              )}
            </div>
          )}
          {editMode && (
            <div className={`absolute top-2 left-2 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${
              selected ? 'bg-[#C9A57A] border-[#C9A57A]' : 'bg-white/80 border-stone-300'
            }`}>
              {selected && (
                <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </div>
          )}
          {renaming ? (
            <div className="absolute inset-x-0 bottom-0 px-2 py-2 bg-stone-900/85">
              <input
                autoFocus
                value={renameValue}
                onChange={e => onRenameChange?.(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') onRenameSubmit?.(); if (e.key === 'Escape') onRenameCancel?.() }}
                onBlur={onRenameSubmit}
                className="w-full px-2 py-1 text-xs rounded-lg bg-white text-stone-800 focus:outline-none"
                onClick={e => e.stopPropagation()}
              />
            </div>
          ) : (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/50 to-transparent px-2.5 py-2">
              <h3 className="font-serif text-xs font-semibold text-white leading-tight truncate">{d.navn ? displayMotifName(d.navn) : 'Uten navn'}</h3>
              <p className="text-[10px] text-white/70">{d.sizes.length} str.</p>
            </div>
          )}
        </div>
      </article>
      {!editMode && (
        <button
          onClick={e => { e.stopPropagation(); onRemove() }}
          className="absolute top-1.5 right-1.5 p-1 bg-white/85 rounded-lg hover:bg-white text-stone-400 hover:text-orange-500 transition-colors shadow-sm"
          title="Fjern fra bundle"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  )
}

// ── Embroidery Detail ──────────────────────────────────────────────────────────

function EmbroideryDetail({ item, onBack, onSaved, onDelete }: {
  item: Embroidery
  onBack: () => void
  onSaved: () => void
  onDelete: () => void
}) {
  const [form, setForm] = useState<EmbroideryData>(item.data)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [regenState, setRegenState] = useState<'idle' | 'loading' | 'error'>('idle')
  const pendingRef = useRef<EmbroideryData>(item.data)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idRef = useRef(item.id)
  const customImgRef = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const [velgStorrelse, setVelgStorrelse] = useState(false)

  // A new composition with this motif in the chosen size. Unsaved fields are saved by the
  // unmount effect below.
  function apneIKomposisjon(sizeId: string) {
    router.push(`/dashboard/embroidery/arranger?${new URLSearchParams({ motiv: item.id, storrelse: sizeId })}`)
  }

  function update(patch: Partial<EmbroideryData>) {
    setForm(f => {
      const next = { ...f, ...patch }
      pendingRef.current = next
      return next
    })
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 1500)
  }

  function updateSize(sizeId: string, patch: Partial<EmbroiderySize>) {
    setForm(f => {
      const next = {
        ...f,
        sizes: f.sizes.map(s => s.id === sizeId ? { ...s, ...patch } : s),
      }
      pendingRef.current = next
      return next
    })
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 1500)
  }

  function removeSize(sizeId: string) {
    setForm(f => {
      const next = { ...f, sizes: f.sizes.filter(s => s.id !== sizeId) }
      pendingRef.current = next
      return next
    })
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 1500)
  }

  async function splitSize(sizeId: string) {
    const size = form.sizes.find(s => s.id === sizeId)
    if (!size || form.sizes.length <= 1) return
    const newData: EmbroideryData = {
      ...form,
      navn: `${form.navn} (${size.sizeLabel})`,
      sizes: [size],
    }
    const { error: insErr } = await supabase.from('embroidery').insert({ data: newData })
    if (insErr) { console.error('[Embroidery] Split-feil:', insErr); return }
    removeSize(sizeId)
    onSaved()
  }

  async function flush() {
    setSaveStatus('saving')
    await supabase.from('embroidery').update({ data: pendingRef.current }).eq('id', idRef.current)
    setSaveStatus('saved')
    onSaved()
    setTimeout(() => setSaveStatus('idle'), 2000)
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        flush()
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleRegenerate() {
    setRegenState('loading')
    const newUrl = await regenCoverFromSizes(form.sizes)
    if (newUrl) {
      update({ coverImage: newUrl, bmpPreview: newUrl })
      setRegenState('idle')
    } else {
      setRegenState('error')
    }
  }

  async function handleCustomImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const filename = `embroidery-custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${file.name.split('.').pop()}`
    const { error } = await supabase.storage
      .from('embroidery-files')
      .upload(filename, file, { contentType: file.type })
    if (error) return
    const { data: urlData } = supabase.storage.from('embroidery-files').getPublicUrl(filename)
    update({ customImage: urlData.publicUrl, useCustomImage: true })
  }

  const d = form
  const displayImg = d.useCustomImage ? d.customImage : (d.coverImage || d.bmpPreview)

  return (
    <>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
        <button
          onClick={() => {
            if (timerRef.current) { clearTimeout(timerRef.current); flush() }
            onBack()
          }}
          aria-label="Tilbake"
          className="p-2 rounded-xl hover:bg-stone-100 text-stone-500 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="font-serif text-xl text-stone-700 truncate">{d.navn ? displayMotifName(d.navn) : 'Uten navn'}</h2>
        </div>
        <SaveIndicator status={saveStatus} />
        <button
          onClick={() => d.sizes.length === 1 ? apneIKomposisjon(d.sizes[0].id) : setVelgStorrelse(v => !v)}
          disabled={d.sizes.length === 0}
          aria-expanded={d.sizes.length > 1 ? velgStorrelse : undefined}
          className="flex-shrink-0 h-9 px-3 rounded-xl bg-stone-800 text-white text-sm hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Åpne i broderikomposisjon
        </button>
        <button
          onClick={onDelete}
          aria-label="Slett"
          className="p-2 rounded-xl text-stone-300 hover:text-red-400 hover:bg-red-50 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
      </div>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-24 space-y-6">
        {velgStorrelse && d.sizes.length > 1 && (
          <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
            <h3 className="font-serif text-lg text-stone-700 mb-3">Velg størrelse</h3>
            <div className="flex flex-wrap gap-2">
              {sortedSizes(d.sizes).map(size => (
                <button key={size.id} onClick={() => apneIKomposisjon(size.id)}
                  className="h-9 px-3 rounded-lg border border-stone-200 bg-white text-sm text-stone-700 hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors">
                  {size.sizeLabel || 'Uten navn'}
                  {size.widthMm && size.heightMm ? <span className="ml-1.5 text-xs text-stone-400">{size.widthMm} × {size.heightMm} mm</span> : null}
                </button>
              ))}
            </div>
          </section>
        )}
        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <h3 className="font-serif text-lg text-stone-700 mb-4">Forsidebilde</h3>
          <div className="flex flex-col sm:flex-row gap-5">
            <div className="flex-shrink-0">
              {displayImg ? (
                <img src={displayImg} alt={d.navn}
                  className="w-full sm:w-60 h-48 object-cover rounded-xl border border-stone-100" />
              ) : (
                <div className="w-full sm:w-60 h-48 rounded-xl border-2 border-dashed border-stone-200 flex flex-col items-center justify-center text-stone-300 gap-2">
                  <svg className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <span className="text-xs">Ingen forside ennå</span>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-3 justify-center">
              <input ref={customImgRef} type="file" accept="image/jpeg,image/png,image/webp"
                className="hidden" onChange={handleCustomImage} />
              <button onClick={() => customImgRef.current?.click()}
                className="px-4 py-2 text-sm border border-stone-200 rounded-xl hover:bg-stone-50 text-stone-600 transition-colors">
                Last opp eget bilde
              </button>
              {d.customImage && (
                <button onClick={() => update({ useCustomImage: !d.useCustomImage })}
                  className="px-4 py-2 text-sm border border-[#D4A574] rounded-xl bg-[#F5EFE6] text-[#8B6340] hover:bg-[#e8d5c0] transition-colors">
                  {d.useCustomImage ? 'Bruk original (BMP)' : 'Bruk eget bilde'}
                </button>
              )}
              {form.sizes.length > 0 && (
                <button
                  onClick={handleRegenerate}
                  disabled={regenState === 'loading'}
                  className={`flex items-center gap-2 px-4 py-2 text-sm rounded-xl border transition-colors ${
                    !displayImg
                      ? 'border-[#C9A57A] bg-[#F5EFE6] text-[#8B6340] hover:bg-[#e8d5c0] font-medium'
                      : 'border-stone-200 text-stone-500 hover:bg-stone-50'
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  {regenState === 'loading' ? (
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  )}
                  {regenState === 'loading' ? 'Genererer…' : 'Regenerer forhåndsvisning'}
                </button>
              )}
              {regenState === 'error' && (
                <p className="text-xs text-red-500">Kunne ikke generere forhåndsvisning. Prøv igjen.</p>
              )}
            </div>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5 space-y-4">
          <h3 className="font-serif text-lg text-stone-700">Grunninfo</h3>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Motivnavn</label>
            <input value={d.navn} onChange={e => update({ navn: e.target.value })}
              placeholder="Navn på motivet"
              className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200" />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Designer</label>
            <input value={d.designer} onChange={e => update({ designer: e.target.value })}
              placeholder="Navn på designer eller merkevare"
              className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200" />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-2">Kategorier</label>
            <KategoriEditor
              kategorier={getKats(d)}
              onChange={ks => update({ kategorier: ks })}
            />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1.5">Vurdering</label>
            <StarRating rating={d.rating} onRate={r => update({ rating: r })} />
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <h3 className="font-serif text-lg text-stone-700 mb-4">Størrelser</h3>
          {d.sizes.length === 0 ? (
            <p className="text-sm text-stone-400 italic">Ingen størrelser registrert.</p>
          ) : (
            <div className="space-y-1">
              {sortedSizes(d.sizes).map(size => (
                <div key={size.id} className="py-2.5 border-b border-stone-50 last:border-0">
                  {/* Row 1: size label + mm measurement + trash */}
                  <div className="flex items-center gap-2 min-w-0 mb-1.5">
                    <input value={size.sizeLabel} onChange={e => updateSize(size.id, { sizeLabel: e.target.value })}
                      className="w-24 flex-shrink-0 px-2.5 py-1.5 border border-stone-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-stone-200"
                      placeholder="Størrelse" />
                    {size.widthMm && size.heightMm ? (
                      <span className="text-xs text-stone-500 font-medium whitespace-nowrap">{size.widthMm} × {size.heightMm} mm</span>
                    ) : null}
                    <div className="flex-1" />
                    <button onClick={() => removeSize(size.id)}
                      className="flex-shrink-0 p-1.5 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors"
                      title="Fjern størrelse">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                  {/* Row 2: filename + split + download */}
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-1 text-xs text-stone-400 truncate min-w-0">{size.pesFilename}</span>
                    {d.sizes.length > 1 && (
                      <button onClick={() => splitSize(size.id)}
                        className="flex-shrink-0 p-1.5 rounded-lg hover:bg-amber-50 text-stone-300 hover:text-amber-500 transition-colors"
                        title="Skill ut som eget motiv">
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M8 7h4m0 0l-2-2m2 2l-2 2M16 17h-4m0 0l2 2m-2-2l2-2M3 12h18" />
                        </svg>
                      </button>
                    )}
                    <a href={size.pesUrl} download={size.pesFilename} onClick={e => e.stopPropagation()}
                      className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#F5EFE6] text-[#8B6340] rounded-lg hover:bg-[#e8d5c0] border border-[#D4A574] transition-colors whitespace-nowrap">
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                          d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      Last ned
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <h3 className="font-serif text-lg text-stone-700 mb-3">Notater</h3>
          <textarea value={d.notater} onChange={e => update({ notater: e.target.value })}
            placeholder="Egne notater, tips, stoff som passer…"
            rows={5}
            className="w-full px-3 py-2.5 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200 resize-y leading-relaxed" />
        </section>
      </div>
    </>
  )
}

// ── Bundle Detail ──────────────────────────────────────────────────────────────

function BundleDetail({ bundle, motifs, onBack, onSaved, onDelete, onMotifClick, onRemoveMotif }: {
  bundle: EmbroideryBundle
  motifs: Embroidery[]
  onBack: () => void
  onSaved: () => void
  onDelete: () => void
  onMotifClick: (item: Embroidery) => void
  onRemoveMotif: (motifId: string) => void
}) {
  const [form, setForm] = useState<EmbroideryBundleData>(bundle.data)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const pendingRef = useRef<EmbroideryBundleData>(bundle.data)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idRef = useRef(bundle.id)
  const customImgRef = useRef<HTMLInputElement>(null)

  function update(patch: Partial<EmbroideryBundleData>) {
    setForm(f => {
      const next = { ...f, ...patch }
      pendingRef.current = next
      return next
    })
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, 1500)
  }

  async function flush() {
    setSaveStatus('saving')
    await supabase.from('embroidery_bundles').update({ data: pendingRef.current }).eq('id', idRef.current)
    setSaveStatus('saved')
    onSaved()
    setTimeout(() => setSaveStatus('idle'), 2000)
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        flush()
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleCustomImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const filename = `embroidery-bundle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${file.name.split('.').pop()}`
    const { error } = await supabase.storage
      .from('embroidery-files')
      .upload(filename, file, { contentType: file.type })
    if (error) return
    const { data: urlData } = supabase.storage.from('embroidery-files').getPublicUrl(filename)
    update({ customImage: urlData.publicUrl, useCustomImage: true })
  }

  // ── BX-fontmetrikk ────────────────────────────────────────────────────────────
  // For en bundle som allerede finnes: les BX-filene (én per tomme) inn i fontMetrikk.bx.
  // fontMetrikk hentes FERSK fra databasen før skriving — manuell kalibrering kan være
  // lagret fra arrangeringsverktøyet etter at denne siden ble åpnet, og skal ikke
  // overskrives av skjemaets gamle kopi.
  const bxFilRef = useRef<HTMLInputElement>(null)
  const bxMappeRef = useRef<HTMLInputElement>(null)
  const [bxLaster, setBxLaster] = useState(false)
  const [bxMeldinger, setBxMeldinger] = useState<string[]>([])

  useEffect(() => {
    if (bxMappeRef.current) bxMappeRef.current.setAttribute('webkitdirectory', '')
  }, [])

  async function lastInnBx(files: File[]) {
    setBxLaster(true)
    setBxMeldinger([])
    try {
      const bxFiler: BxFil[] = []
      for (const f of files) {
        if (/\.zip$/i.test(f.name)) {
          const JSZip = (await import('jszip')).default
          const zip = await JSZip.loadAsync(f)
          zip.forEach((sti, entry) => {
            if (!entry.dir && sti.toLowerCase().endsWith('.bx')) {
              bxFiler.push({ sti, getData: () => entry.async('uint8array') })
            }
          })
        } else if (/\.bx$/i.test(f.name)) {
          bxFiler.push({ sti: f.webkitRelativePath || f.name, getData: () => f.arrayBuffer().then(b => new Uint8Array(b)) })
        }
      }
      if (bxFiler.length === 0) {
        setBxMeldinger(['Fant ingen .bx-filer i det som ble valgt'])
        return
      }
      const tommer = tommerForSizes(motifs.flatMap(m => m.data.sizes))
      const { perTomme, meldinger } = await lesBxFiler(bxFiler, parseBxViaApi, tommer)
      const lest = Object.keys(perTomme).sort((a, b) => parseFloat(a) - parseFloat(b))
      if (lest.length > 0) {
        const { data: fersk, error } = await supabase
          .from('embroidery_bundles').select('data').eq('id', idRef.current).single()
        if (error || !fersk) throw new Error(error?.message ?? 'Fant ikke bundelen i databasen')
        const ny = slaaInnBx(
          { ...pendingRef.current, fontMetrikk: (fersk.data as EmbroideryBundleData).fontMetrikk },
          perTomme,
        )
        const { error: lagreErr } = await supabase.from('embroidery_bundles').update({ data: ny }).eq('id', idRef.current)
        if (lagreErr) throw new Error(lagreErr.message)
        // Ventende skjemaendringer lå i pendingRef og er lagret med — tidtakeren trengs ikke.
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
        pendingRef.current = ny
        setForm(ny)
        onSaved()
        meldinger.unshift(`Lest inn for ${lest.map(t => `${t}"`).join(', ')}`)
      }
      setBxMeldinger(meldinger)
    } catch (err) {
      setBxMeldinger([`Innlesingen feilet: ${err instanceof Error ? err.message : String(err)}`])
    } finally {
      setBxLaster(false)
      if (bxFilRef.current) bxFilRef.current.value = ''
      if (bxMappeRef.current) bxMappeRef.current.value = ''
    }
  }

  // ── Bundle motif edit mode ────────────────────────────────────────────────────

  const [bundleEditMode, setBundleEditMode] = useState(false)
  const [selectedMotifIds, setSelectedMotifIds] = useState<Set<string>>(new Set())
  const [bundleOpSaving, setBundleOpSaving] = useState(false)
  const [mergeModal, setMergeModal] = useState<{ motifs: Embroidery[] } | null>(null)
  const [splitModal, setSplitModal] = useState<{ motif: Embroidery } | null>(null)
  const [moveSizeModal, setMoveSizeModal] = useState<{ motif: Embroidery } | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameName, setRenameName] = useState('')

  function toggleMotifSelect(id: string) {
    setSelectedMotifIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function doMerge(targetName: string) {
    const selected = motifs.filter(m => selectedMotifIds.has(m.id))
    if (selected.length < 2) return
    const [primary, ...rest] = selected
    const allSizes = selected.flatMap(m => m.data.sizes)
    allSizes.sort((a, b) => sizeOrder(a.sizeLabel) - sizeOrder(b.sizeLabel))
    const withCover = selected.find(m => m.data.coverImage || m.data.bmpPreview)
    const newData: EmbroideryData = {
      ...primary.data,
      navn: targetName,
      sizes: allSizes,
      coverImage: withCover?.data.coverImage || primary.data.coverImage,
      bmpPreview: withCover?.data.bmpPreview || primary.data.bmpPreview,
    }
    setBundleOpSaving(true)
    try {
      await supabase.from('embroidery').update({ data: newData }).eq('id', primary.id)
      await Promise.all(rest.map(m => supabase.from('embroidery').delete().eq('id', m.id)))
      setMergeModal(null)
      setBundleEditMode(false)
      setSelectedMotifIds(new Set())
      onSaved()
    } finally { setBundleOpSaving(false) }
  }

  async function doSplit(motif: Embroidery, names: string[]) {
    setBundleOpSaving(true)
    try {
      await Promise.all(
        motif.data.sizes.map((size, i) => {
          const newData: EmbroideryData = {
            ...motif.data,
            navn: names[i] || `${motif.data.navn} – ${size.sizeLabel}`,
            sizes: [size],
            bmpPreview: '',
            coverImage: '',
            customImage: '',
            useCustomImage: false,
          }
          return supabase.from('embroidery').insert({ data: newData })
        })
      )
      await supabase.from('embroidery').delete().eq('id', motif.id)
      setSplitModal(null)
      setBundleEditMode(false)
      setSelectedMotifIds(new Set())
      onSaved()
    } finally { setBundleOpSaving(false) }
  }

  async function doMoveSize(size: EmbroiderySize, fromMotif: Embroidery, toMotifId: string) {
    const toMotif = motifs.find(m => m.id === toMotifId)
    if (!toMotif) return
    setBundleOpSaving(true)
    try {
      const newFromSizes = fromMotif.data.sizes.filter(s => s.id !== size.id)
      const newToSizes = [...toMotif.data.sizes, size].sort((a, b) => sizeOrder(a.sizeLabel) - sizeOrder(b.sizeLabel))
      await Promise.all([
        supabase.from('embroidery').update({ data: { ...fromMotif.data, sizes: newFromSizes } }).eq('id', fromMotif.id),
        supabase.from('embroidery').update({ data: { ...toMotif.data, sizes: newToSizes } }).eq('id', toMotif.id),
      ])
      setMoveSizeModal(null)
      onSaved()
    } finally { setBundleOpSaving(false) }
  }

  async function doRename(motifId: string, newName: string) {
    const motif = motifs.find(m => m.id === motifId)
    if (!motif || !newName.trim()) { setRenameId(null); return }
    await supabase.from('embroidery').update({ data: { ...motif.data, navn: newName.trim() } }).eq('id', motifId)
    setRenameId(null)
    onSaved()
  }

  const selectedMotifs = motifs.filter(m => selectedMotifIds.has(m.id))
  const canMerge = selectedMotifs.length >= 2
  const canSplit = selectedMotifs.length === 1 && selectedMotifs[0].data.sizes.length >= 2
  const canMove = selectedMotifs.length === 1 && selectedMotifs[0].data.sizes.length >= 1
  const canRename = selectedMotifs.length === 1

  const d = form
  const displayImg = d.useCustomImage ? d.customImage : d.coverImage

  return (
    <>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
        <button
          onClick={() => {
            if (timerRef.current) { clearTimeout(timerRef.current); flush() }
            onBack()
          }}
          aria-label="Tilbake"
          className="p-2 rounded-xl hover:bg-stone-100 text-stone-500 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="font-serif text-xl text-stone-700 truncate">{d.navn || 'Uten navn'}</h2>
          <p className="text-xs text-stone-400">{motifs.length} {motifs.length === 1 ? 'motiv' : 'motiver'}</p>
        </div>
        <SaveIndicator status={saveStatus} />
        <button
          onClick={onDelete}
          aria-label="Slett"
          className="p-2 rounded-xl text-stone-300 hover:text-red-400 hover:bg-red-50 transition-colors"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
      </div>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 pb-24 space-y-6">
        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <h3 className="font-serif text-lg text-stone-700 mb-4">Forsidebilde</h3>
          <div className="flex flex-col sm:flex-row gap-5">
            <div className="flex-shrink-0">
              {displayImg ? (
                <img src={displayImg} alt={d.navn}
                  className="w-full sm:w-60 h-48 object-cover rounded-xl border border-stone-100" />
              ) : (
                <div className="w-full sm:w-60 h-48 rounded-xl border-2 border-dashed border-stone-200 flex flex-col items-center justify-center text-stone-300 gap-2">
                  <svg className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  <span className="text-xs">Ingen forside ennå</span>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-3 justify-center">
              <input ref={customImgRef} type="file" accept="image/jpeg,image/png,image/webp"
                className="hidden" onChange={handleCustomImage} />
              <button onClick={() => customImgRef.current?.click()}
                className="px-4 py-2 text-sm border border-stone-200 rounded-xl hover:bg-stone-50 text-stone-600 transition-colors">
                Last opp eget bilde
              </button>
              {d.customImage && (
                <button onClick={() => update({ useCustomImage: !d.useCustomImage })}
                  className="px-4 py-2 text-sm border border-[#D4A574] rounded-xl bg-[#F5EFE6] text-[#8B6340] hover:bg-[#e8d5c0] transition-colors">
                  {d.useCustomImage ? 'Bruk original' : 'Bruk eget bilde'}
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5 space-y-4">
          <h3 className="font-serif text-lg text-stone-700">Bundle-info</h3>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Bundle-navn</label>
            <input value={d.navn} onChange={e => update({ navn: e.target.value })}
              placeholder="Navn på bundelen"
              className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200" />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Designer</label>
            <input value={d.designer} onChange={e => update({ designer: e.target.value })}
              placeholder="Navn på designer eller merkevare"
              className="w-full px-3 py-2 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200" />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-2">Kategorier</label>
            <KategoriEditor
              kategorier={getKats(d)}
              onChange={ks => update({ kategorier: ks })}
            />
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1.5">Vurdering</label>
            <StarRating rating={d.rating} onRate={r => update({ rating: r })} />
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-serif text-lg text-stone-700">Fontmetrikk (BX)</h3>
            <div className="flex gap-2 flex-shrink-0">
              <button onClick={() => bxFilRef.current?.click()} disabled={bxLaster}
                className="h-8 px-3 rounded-xl border border-stone-200 text-sm text-stone-600 hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors disabled:opacity-50">
                {bxLaster ? 'Leser…' : 'Last inn BX'}
              </button>
              <button onClick={() => bxMappeRef.current?.click()} disabled={bxLaster}
                className="h-8 px-3 rounded-xl border border-stone-200 text-sm text-stone-600 hover:border-[#C9A57A] hover:text-[#8B6340] transition-colors disabled:opacity-50">
                Mappe
              </button>
            </div>
          </div>
          <input ref={bxFilRef} type="file" accept=".bx,.zip" multiple className="hidden"
            onChange={e => { if (e.target.files?.length) lastInnBx(Array.from(e.target.files)) }} />
          <input ref={bxMappeRef} type="file" multiple className="hidden"
            onChange={e => { if (e.target.files?.length) lastInnBx(Array.from(e.target.files)) }} />
          {d.fontMetrikk?.bx && Object.keys(d.fontMetrikk.bx).length > 0 ? (
            <ul className="text-xs text-stone-500 space-y-0.5">
              {Object.entries(d.fontMetrikk.bx)
                .sort(([a], [b]) => parseFloat(a) - parseFloat(b))
                .map(([t, m]) => (
                  <li key={t}>{t}&quot; — {m.filnavn}, {m.glyphs.length} glyfer</li>
                ))}
            </ul>
          ) : (
            <p className="text-xs text-stone-400">
              Ingen BX lest inn — grunnlinja utledes fra x-høyden. Velg ZIP-en, mappen eller .bx-filene fra fontpakken.
            </p>
          )}
          {bxMeldinger.length > 0 && (
            <ul className="text-xs text-stone-600 space-y-1 bg-stone-50 rounded-xl px-3 py-2">
              {bxMeldinger.map((m, i) => <li key={i}>{m}</li>)}
            </ul>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-serif text-lg text-stone-700">Motiver ({motifs.length})</h3>
            {motifs.length >= 2 && (
              <button
                onClick={() => {
                  if (bundleEditMode) { setBundleEditMode(false); setSelectedMotifIds(new Set()) }
                  else setBundleEditMode(true)
                }}
                className={`h-8 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors ${
                  bundleEditMode
                    ? 'bg-stone-800 text-white border-stone-800'
                    : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
                }`}
              >
                {bundleEditMode ? 'Avbryt' : 'Redigér motiver'}
              </button>
            )}
          </div>
          {motifs.length === 0 ? (
            <p className="text-sm text-stone-400 italic">Ingen motiver i denne bundelen ennå.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {sortBundleMotifs(motifs).map(motif => (
                <BundleMotifCard
                  key={motif.id}
                  item={motif}
                  onClick={() => onMotifClick(motif)}
                  onRemove={() => onRemoveMotif(motif.id)}
                  onRegenerate={onSaved}
                  editMode={bundleEditMode}
                  selected={selectedMotifIds.has(motif.id)}
                  onToggle={() => toggleMotifSelect(motif.id)}
                  renaming={renameId === motif.id}
                  renameValue={renameId === motif.id ? renameName : ''}
                  onRenameChange={setRenameName}
                  onRenameSubmit={() => doRename(motif.id, renameName)}
                  onRenameCancel={() => setRenameId(null)}
                />
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-stone-100 shadow-sm p-5">
          <h3 className="font-serif text-lg text-stone-700 mb-3">Notater</h3>
          <textarea value={d.notater} onChange={e => update({ notater: e.target.value })}
            placeholder="Egne notater om bundelen…"
            rows={4}
            className="w-full px-3 py-2.5 border border-stone-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-stone-200 resize-y leading-relaxed" />
        </section>
      </div>

      {/* Bundle edit mode floating action bar */}
      {bundleEditMode && (
        <div className="fixed bottom-[calc(6rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-3 bg-stone-800 text-white text-sm rounded-2xl shadow-xl flex-wrap justify-center">
          <span className="text-stone-300 whitespace-nowrap mr-1">
            {selectedMotifs.length} {selectedMotifs.length === 1 ? 'valgt' : 'valgte'}
          </span>
          <button
            onClick={() => { if (canMerge) setMergeModal({ motifs: selectedMotifs }) }}
            disabled={!canMerge}
            className="px-3 py-1.5 bg-[#C9A57A] text-white rounded-xl text-xs font-medium hover:bg-[#b8925f] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Slå sammen
          </button>
          <button
            onClick={() => { if (canSplit) setSplitModal({ motif: selectedMotifs[0] }) }}
            disabled={!canSplit}
            className="px-3 py-1.5 bg-stone-600 text-white rounded-xl text-xs font-medium hover:bg-stone-500 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            title={selectedMotifs.length === 1 && selectedMotifs[0].data.sizes.length < 2 ? 'Motivet har bare 1 størrelse' : ''}
          >
            Del opp størrelser
          </button>
          <button
            onClick={() => { if (canMove && selectedMotifs[0].data.sizes.length >= 1) setMoveSizeModal({ motif: selectedMotifs[0] }) }}
            disabled={!canMove || motifs.length < 2}
            className="px-3 py-1.5 bg-stone-600 text-white rounded-xl text-xs font-medium hover:bg-stone-500 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Flytt størrelse
          </button>
          <button
            onClick={() => {
              if (canRename) {
                setRenameId(selectedMotifs[0].id)
                setRenameName(selectedMotifs[0].data.navn)
              }
            }}
            disabled={!canRename}
            className="px-3 py-1.5 bg-stone-600 text-white rounded-xl text-xs font-medium hover:bg-stone-500 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Gi nytt navn
          </button>
        </div>
      )}

      {mergeModal && (
        <MergeModal
          selectedMotifs={mergeModal.motifs}
          onMerge={doMerge}
          onClose={() => setMergeModal(null)}
          saving={bundleOpSaving}
        />
      )}
      {splitModal && (
        <SplitModal
          motif={splitModal.motif}
          onSplit={names => doSplit(splitModal.motif, names)}
          onClose={() => setSplitModal(null)}
          saving={bundleOpSaving}
        />
      )}
      {moveSizeModal && (
        <MoveSizeModal
          motif={moveSizeModal.motif}
          otherMotifs={motifs.filter(m => m.id !== moveSizeModal.motif.id)}
          onMove={(size, toMotifId) => doMoveSize(size, moveSizeModal.motif, toMotifId)}
          onClose={() => setMoveSizeModal(null)}
          saving={bundleOpSaving}
        />
      )}
    </>
  )
}

// ── Main Page ──────────────────────────────────────────────────────────────────

// The motif of the history entry the page mounts on, when it is a motif detail.
function lagretMotiv(): { mid: string; from?: string } | null {
  const s = window.history.state as { emb?: string; mid?: string; from?: string } | null
  return s?.emb === 'motif' && s.mid ? { mid: s.mid, from: s.from } : null
}

export default function EmbroideryPage() {
  const [items, setItems] = useState<Embroidery[]>([])
  const [bundles, setBundles] = useState<EmbroideryBundle[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [katFilter, setKatFilter] = useState('Alle')
  const [sort, setSort] = useState<SortOrder>('newest')
  const [showUpload, setShowUpload] = useState(false)
  const [view, setView] = useState<View>('gallery')
  const [prevView, setPrevView] = useState<View>('gallery')
  const [currentBundle, setCurrentBundle] = useState<EmbroideryBundle | null>(null)
  const [currentItem, setCurrentItem] = useState<Embroidery | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteBundleId, setDeleteBundleId] = useState<string | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showCreateBundle, setShowCreateBundle] = useState(false)
  const [bundleSelectionMode, setBundleSelectionMode] = useState(false)
  const [selectedBundleIds, setSelectedBundleIds] = useState<Set<string>>(new Set())
  const [showMergeBundles, setShowMergeBundles] = useState(false)
  const [showFontSjekk, setShowFontSjekk] = useState(false)
  const [katDropdownOpen, setKatDropdownOpen] = useState(false)
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false)
  // importId: the upload the message is about, for «Angre importen» while it is shown.
  const [uploadSummary, setUploadSummaryState] = useState<{ text: string; importId?: string } | null>(null)
  const setUploadSummary = (text: string | null, importId?: string) => setUploadSummaryState(text ? { text, importId } : null)
  const [undoingImport, setUndoingImport] = useState(false)
  const [orderSaving, setOrderSaving] = useState(false)
  const [orderSaved, setOrderSaved] = useState(false)
  const katDropdownRef = useRef<HTMLDivElement>(null)
  const sortDropdownRef = useRef<HTMLDivElement>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 5 } }),
  )
  const viewRef = useRef<View>('gallery')
  const prevViewRef = useRef<View>('gallery')
  const currentBundleRef = useRef<EmbroideryBundle | null>(null)
  const bundlesRef = useRef<EmbroideryBundle[]>([])

  useEffect(() => {
    if (!katDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (katDropdownRef.current && !katDropdownRef.current.contains(e.target as Node)) {
        setKatDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [katDropdownOpen])

  useEffect(() => {
    if (!sortDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (sortDropdownRef.current && !sortDropdownRef.current.contains(e.target as Node)) {
        setSortDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [sortDropdownOpen])

  // gjenopprett: the motif to open once the library is loaded (see the history effect below).
  const load = useCallback(async (gjenopprett?: { mid: string; from?: string }) => {
    setLoading(true)
    try {
      // id som sekundær sortering: rader satt inn i samme transaksjon (en zip-opplasting med
      // mange filer) kan dele eksakt samme created_at (Postgres sin now() er transaksjonstid,
      // ikke kalletid) - uten en tie-breaker er sidedelingen da ikke deterministisk.
      const [embRes, bundleRes] = await Promise.all([
        hentAllePaginert<Embroidery>(
          (fra, til) => supabase.from('embroidery')
            .select('*').is('slettet_tid', null)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(fra, til),
          ['created_at', 'id'],
        ),
        hentAllePaginert<EmbroideryBundle>(
          (fra, til) => supabase.from('embroidery_bundles')
            .select('*').is('slettet_tid', null)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(fra, til),
          ['created_at', 'id'],
        ),
      ])
      if (embRes.error) throw embRes.error
      if (bundleRes.error) throw bundleRes.error
      setItems(embRes.data)
      setBundles(bundleRes.data)
      const motiv = gjenopprett ? embRes.data.find(i => i.id === gjenopprett.mid) : undefined
      if (gjenopprett && !motiv) window.history.replaceState({ emb: 'gallery' }, '')
      if (motiv) {
        const bundle = gjenopprett?.from === 'bundle' ? bundleRes.data.find(b => b.id === motiv.data.bundleId) : undefined
        if (bundle) setCurrentBundle(bundle)
        setCurrentItem(motiv)
        setPrevView(bundle ? 'bundle' : 'gallery')
        setView('motif')
      }
    } catch (err) {
      console.error('embroidery load error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load(lagretMotiv() ?? undefined) }, [load])

  // Keep refs in sync so the popstate handler can read latest state without stale closure
  useEffect(() => { viewRef.current = view }, [view])
  useEffect(() => { prevViewRef.current = prevView }, [prevView])
  useEffect(() => { currentBundleRef.current = currentBundle }, [currentBundle])
  useEffect(() => { bundlesRef.current = bundles }, [bundles])

  useEffect(() => {
    // Back from Broderikomposisjon lands on a motif entry again: load() opens that motif.
    if (!lagretMotiv()) window.history.replaceState({ emb: 'gallery' }, '')
    function handlePopState(e: PopStateEvent) {
      const state = e.state as { emb?: string; bid?: string } | null
      if (!state?.emb) return
      if (state.emb === 'gallery') {
        setView('gallery')
        setCurrentItem(null)
        setCurrentBundle(null)
      } else if (state.emb === 'bundle') {
        // browser back from motif → bundle; restore bundle by bid in case state is stale
        const bundle = (state.bid ? bundlesRef.current.find(b => b.id === state.bid) : null)
          || currentBundleRef.current
        if (bundle) {
          setCurrentBundle(bundle)
          setView('bundle')
          setCurrentItem(null)
        } else {
          setView('gallery')
          setCurrentItem(null)
          setCurrentBundle(null)
        }
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // To the trash (src/lib/soppelkurv-server.ts); the files go when it is emptied.
  async function deleteItem(id: string) {
    try { await moveToTrash('embroidery', id) } catch (err) { window.alert(err instanceof Error ? err.message : 'Klarte ikke slette'); return }
    setItems(prev => prev.filter(i => i.id !== id))
    setDeleteId(null)
    setCurrentItem(null)
    if (view === 'motif') setView(prevView)
  }

  async function deleteBundle(bundleId: string, detachOnly: boolean) {
    const bundleMotifs = items.filter(i => i.data.bundleId === bundleId)
    if (detachOnly) {
      for (const motif of bundleMotifs) {
        const newData = { ...motif.data }
        delete newData.bundleId
        await supabase.from('embroidery').update({ data: newData }).eq('id', motif.id)
      }
    }
    // The set to the trash; without «detach» its motifs go with it (same group, so «Angre»
    // brings back exactly the set). The files go when the trash is emptied.
    try { await moveToTrash('embroidery_bundles', bundleId) } catch (err) { window.alert(err instanceof Error ? err.message : 'Klarte ikke slette'); return }
    setDeleteBundleId(null)
    setCurrentBundle(null)
    setView('gallery')
    load()
  }

  async function removeMotifFromBundle(motifId: string) {
    const item = items.find(i => i.id === motifId)
    if (!item) return
    const newData = { ...item.data }
    delete newData.bundleId
    await supabase.from('embroidery').update({ data: newData }).eq('id', motifId)
    load()
  }

  async function createBundleFromSelection(bundleName: string) {
    const selected = items.filter(i => selectedIds.has(i.id))
    if (selected.length === 0) return
    const firstCover = selected[0]?.data.coverImage || ''
    const bundleData: EmbroideryBundleData = {
      navn: bundleName,
      designer: '',
      kategori: '',
      coverImage: firstCover,
      customImage: '',
      useCustomImage: false,
      notater: '',
    }
    const { data: bundleRows, error: bundleErr } = await supabase
      .from('embroidery_bundles')
      .insert({ data: bundleData })
      .select()
    if (bundleErr || !bundleRows?.[0]) return
    const bundle = bundleRows[0] as EmbroideryBundle
    for (const motif of selected) {
      await supabase
        .from('embroidery')
        .update({ data: { ...motif.data, bundleId: bundle.id } })
        .eq('id', motif.id)
    }
    setSelectionMode(false)
    setSelectedIds(new Set())
    setShowCreateBundle(false)
    load()
    setUploadSummary(`Bundle «${bundleName}» opprettet med ${selected.length} motiver`)
  }

  async function mergeMotifs() {
    const selected = items.filter(i => selectedIds.has(i.id))
    if (selected.length < 2) return
    const base = selected[0]
    const allSizes = selected.flatMap(m => m.data.sizes)
    allSizes.sort((a, b) => sizeOrder(a.sizeLabel) - sizeOrder(b.sizeLabel))
    const withCover = selected.find(m => m.data.coverImage || m.data.bmpPreview)
    const newData: EmbroideryData = {
      ...base.data,
      sizes: allSizes,
      coverImage: withCover?.data.coverImage || base.data.coverImage,
      bmpPreview: withCover?.data.bmpPreview || base.data.bmpPreview,
    }
    await supabase.from('embroidery').update({ data: newData }).eq('id', base.id)
    for (const motif of selected.slice(1)) {
      await supabase.from('embroidery').delete().eq('id', motif.id)
    }
    setSelectionMode(false)
    setSelectedIds(new Set())
    load()
    setUploadSummary(`${selected.length} motiver slått sammen til «${base.data.navn}»`)
  }

  function handleUploadDone(results: Embroidery[], summary: string, importId: string) {
    setShowUpload(false)
    load()
    if (summary) setUploadSummary(summary, results.length > 0 ? importId : undefined)
  }

  // «Angre importen» on the upload modal's end screen: the trash toast offers «Angre».
  function handleImportUndone() {
    setShowUpload(false)
    setUploadSummary(null)
    load()
  }

  async function undoImportFromGallery(importId: string) {
    setUndoingImport(true)
    try {
      await moveImportToTrash(importId)
      setUploadSummary(null)
      load()
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Klarte ikke angre importen')
    } finally {
      setUndoingImport(false)
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIdx = galleryItems.findIndex(gi => galleryItemId(gi) === active.id)
    const newIdx = galleryItems.findIndex(gi => galleryItemId(gi) === over.id)
    if (oldIdx < 0 || newIdx < 0) return
    const newOrder = arrayMove(galleryItems, oldIdx, newIdx)
    const motifUpdates = new Map<string, number>()
    const bundleUpdates = new Map<string, number>()
    newOrder.forEach((gi, i) => {
      const order = (i + 1) * 1000
      if (gi.type === 'bundle') bundleUpdates.set(gi.bundle.id, order)
      else motifUpdates.set(gi.item.id, order)
    })
    const newItems = items.map(item => {
      const order = motifUpdates.get(item.id)
      return order !== undefined ? { ...item, data: { ...item.data, sortOrder: order } } : item
    })
    const newBundles = bundles.map(bundle => {
      const order = bundleUpdates.get(bundle.id)
      return order !== undefined ? { ...bundle, data: { ...bundle.data, sortOrder: order } } : bundle
    })
    setItems(newItems)
    setBundles(newBundles)
    setOrderSaving(true)
    try {
      await Promise.all([
        ...Array.from(motifUpdates.keys()).map(id => {
          const item = newItems.find(x => x.id === id)!
          return supabase.from('embroidery').update({ data: item.data }).eq('id', id)
        }),
        ...Array.from(bundleUpdates.keys()).map(id => {
          const bundle = newBundles.find(x => x.id === id)!
          return supabase.from('embroidery_bundles').update({ data: bundle.data }).eq('id', id)
        }),
      ])
      setOrderSaved(true)
      setTimeout(() => setOrderSaved(false), 2000)
    } catch { /* silent */ }
    finally { setOrderSaving(false) }
  }

  function openBundle(bundle: EmbroideryBundle) {
    window.history.pushState({ emb: 'bundle', bid: bundle.id }, '')
    setCurrentBundle(bundle)
    setView('bundle')
  }

  function openMotifFromGallery(item: Embroidery) {
    window.history.pushState({ emb: 'motif', mid: item.id, from: 'gallery' }, '')
    setCurrentItem(item)
    setPrevView('gallery')
    setView('motif')
  }

  function openMotifFromBundle(item: Embroidery) {
    window.history.pushState({ emb: 'motif', mid: item.id, from: 'bundle' }, '')
    setCurrentItem(item)
    setPrevView('bundle')
    setView('motif')
  }

  function toggleSelection(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleBundleSelection(id: string) {
    setSelectedBundleIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function mergeBundles(name: string) {
    const toBeMerged = bundles.filter(b => selectedBundleIds.has(b.id))
    if (toBeMerged.length < 2) return
    const firstCover = toBeMerged.find(b => b.data.coverImage)?.data.coverImage || ''
    const bundleData: EmbroideryBundleData = {
      navn: name,
      designer: toBeMerged[0].data.designer || '',
      kategori: '',
      coverImage: firstCover,
      customImage: '',
      useCustomImage: false,
      notater: '',
    }
    const { data: newRows, error: newErr } = await supabase
      .from('embroidery_bundles')
      .insert({ data: bundleData })
      .select()
    if (newErr || !newRows?.[0]) return
    const newBundle = newRows[0] as EmbroideryBundle
    for (const b of toBeMerged) {
      const motifsInBundle = items.filter(i => i.data.bundleId === b.id)
      for (const motif of motifsInBundle) {
        await supabase
          .from('embroidery')
          .update({ data: { ...motif.data, bundleId: newBundle.id } })
          .eq('id', motif.id)
      }
      await supabase.from('embroidery_bundles').delete().eq('id', b.id)
    }
    setBundleSelectionMode(false)
    setSelectedBundleIds(new Set())
    setShowMergeBundles(false)
    await load()
    setUploadSummary(`${toBeMerged.length} bundles slått sammen til «${name}»`)
  }

  const galleryItems = useMemo((): GalleryItem[] => {
    const looseMotifs = items
      .filter(i => !i.data.bundleId)
      .map(i => ({ type: 'motif' as const, item: i }))

    const bundleItems = bundles.map(b => ({
      type: 'bundle' as const,
      bundle: b,
      motifCount: items.filter(i => i.data.bundleId === b.id).length,
    }))

    const combined: GalleryItem[] = [...bundleItems, ...looseMotifs]

    return combined
      .filter(gi => {
        if (katFilter !== 'Alle') {
          const kats = gi.type === 'bundle' ? getKats(gi.bundle.data) : getKats(gi.item.data)
          if (!kats.includes(katFilter)) return false
        }
        if (!search.trim()) return true
        const q = search.toLowerCase()
        if (gi.type === 'bundle') {
          const bd = gi.bundle.data
          const bundleMatch = bd.navn.toLowerCase().includes(q)
            || bd.designer.toLowerCase().includes(q)
            || getKats(bd).some(k => k.toLowerCase().includes(q))
          const motifMatch = items
            .filter(i => i.data.bundleId === gi.bundle.id)
            .some(i =>
              i.data.navn.toLowerCase().includes(q) ||
              i.data.designer.toLowerCase().includes(q) ||
              getKats(i.data).some(k => k.toLowerCase().includes(q))
            )
          return bundleMatch || motifMatch
        }
        const id = gi.item.data
        return (
          id.navn.toLowerCase().includes(q) ||
          id.designer.toLowerCase().includes(q) ||
          getKats(id).some(k => k.toLowerCase().includes(q))
        )
      })
      .sort((a, b) => {
        const aDate = a.type === 'bundle' ? a.bundle.created_at : a.item.created_at
        const bDate = b.type === 'bundle' ? b.bundle.created_at : b.item.created_at
        const aName = a.type === 'bundle' ? a.bundle.data.navn : a.item.data.navn
        const bName = b.type === 'bundle' ? b.bundle.data.navn : b.item.data.navn
        if (sort === 'manual') {
          const aO = (a.type === 'bundle' ? a.bundle.data.sortOrder : a.item.data.sortOrder) ?? Infinity
          const bO = (b.type === 'bundle' ? b.bundle.data.sortOrder : b.item.data.sortOrder) ?? Infinity
          if (aO !== bO) return aO - bO
          return new Date(bDate).getTime() - new Date(aDate).getTime()
        }
        if (sort === 'name') return aName.localeCompare(bName, 'nb')
        if (sort === 'oldest') return new Date(aDate).getTime() - new Date(bDate).getTime()
        return new Date(bDate).getTime() - new Date(aDate).getTime()
      })
  }, [items, bundles, search, katFilter, sort])

  const bundleMotifs = useMemo(
    () => currentBundle ? items.filter(i => i.data.bundleId === currentBundle.id) : [],
    [items, currentBundle]
  )

  // ── Bundle detail view ───────────────────────────────────────────────────────

  if (view === 'bundle' && currentBundle) {
    return (
      <>
        <BundleDetail
          bundle={currentBundle}
          motifs={bundleMotifs}
          onBack={() => { setCurrentBundle(null); setView('gallery') }}
          onSaved={() => load()}
          onDelete={() => setDeleteBundleId(currentBundle.id)}
          onMotifClick={openMotifFromBundle}
          onRemoveMotif={removeMotifFromBundle}
        />
        {deleteBundleId && (
          <BundleDeleteDialog
            bundleName={currentBundle.data.navn}
            onConfirm={(detachOnly) => deleteBundle(deleteBundleId, detachOnly)}
            onCancel={() => setDeleteBundleId(null)}
          />
        )}
      </>
    )
  }

  // ── Motif detail view ────────────────────────────────────────────────────────

  if (view === 'motif' && currentItem) {
    return (
      <>
        <EmbroideryDetail
          item={currentItem}
          onBack={() => {
            if (prevView === 'bundle' && currentBundle) {
              setView('bundle')
              setCurrentItem(null)
            } else {
              setCurrentItem(null)
              setView('gallery')
            }
          }}
          onSaved={() => load()}
          onDelete={() => setDeleteId(currentItem.id)}
        />
        {deleteId && (
          <DeleteDialog
            onConfirm={() => deleteItem(deleteId)}
            onCancel={() => setDeleteId(null)}
          />
        )}
      </>
    )
  }

  // ── Gallery view ─────────────────────────────────────────────────────────────

  return (
    <>
      {/* Search + filters */}
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 mb-0 space-y-3">
        <h1 className="font-serif text-2xl text-stone-800">Bibliotek</h1>
        <div className="relative w-full min-w-0">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 pointer-events-none"
            fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Søk i biblioteket…"
            className="w-full min-w-0 pl-9 pr-4 py-2 border border-stone-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-stone-300 shadow-sm"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Category filter */}
          <div className="relative" ref={katDropdownRef}>
            <button
              onClick={() => setKatDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                katFilter !== 'Alle'
                  ? 'bg-stone-100 text-stone-800 border-stone-300'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Filter"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              {katFilter !== 'Alle' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-[#C9A57A] rounded-full" />
              )}
            </button>
            {katDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-30 min-w-[160px] py-1 max-h-72 overflow-y-auto">
                <button
                  onClick={() => { setKatFilter('Alle'); setKatDropdownOpen(false) }}
                  className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${katFilter === 'Alle' ? 'text-stone-800 font-medium' : 'text-stone-600'}`}
                >
                  Alle
                </button>
                {Array.from(new Set([
                  ...KATEGORIER,
                  ...items.flatMap(i => getKats(i.data)),
                  ...bundles.flatMap(b => getKats(b.data)),
                ].filter(Boolean))).map(k => (
                  <button
                    key={k}
                    onClick={() => { setKatFilter(k); setKatDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${katFilter === k ? 'text-stone-800 font-medium bg-stone-50' : 'text-stone-600'}`}
                  >
                    {k}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Sort */}
          <div className="relative" ref={sortDropdownRef}>
            <button
              onClick={() => setSortDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                sort !== 'newest'
                  ? 'bg-stone-100 text-stone-800 border-stone-300'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Sortering"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 7h18M6 12h12M9 17h6" />
              </svg>
              {sort !== 'newest' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-stone-600 rounded-full" />
              )}
            </button>
            {sortDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-30 min-w-[200px] py-1">
                {([['newest', 'Nyeste'], ['oldest', 'Eldste'], ['name', 'Navn A-Å'], ['manual', 'Manuell (min rekkefølge)']] as [SortOrder, string][]).map(([v, label]) => (
                  <button
                    key={v}
                    onClick={() => { setSort(v); setSortDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${sort === v ? 'text-stone-800 font-medium bg-stone-50' : 'text-stone-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Manual sort save indicator */}
          {sort === 'manual' && (orderSaving || orderSaved) && (
            <span className="text-xs text-stone-500 whitespace-nowrap">
              {orderSaving ? 'Lagrer…' : 'Lagret ✓'}
            </span>
          )}

          {/* Motif selection mode toggle — hidden when bundle selection is active */}
          {!bundleSelectionMode && (items.filter(i => !i.data.bundleId).length > 0) && (
            <button
              onClick={() => {
                if (selectionMode) {
                  setSelectionMode(false)
                  setSelectedIds(new Set())
                } else {
                  setSelectionMode(true)
                }
              }}
              className={`h-9 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors ${
                selectionMode
                  ? 'bg-stone-800 text-white border-stone-800'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
            >
              {selectionMode ? (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  Avbryt
                </>
              ) : (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                  </svg>
                  Velg motiver
                </>
              )}
            </button>
          )}

          {/* Bundle selection mode toggle — hidden when motif selection is active */}
          {!selectionMode && bundles.length >= 2 && (
            <button
              onClick={() => {
                if (bundleSelectionMode) {
                  setBundleSelectionMode(false)
                  setSelectedBundleIds(new Set())
                } else {
                  setBundleSelectionMode(true)
                }
              }}
              className={`h-9 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors ${
                bundleSelectionMode
                  ? 'bg-stone-800 text-white border-stone-800'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
            >
              {bundleSelectionMode ? (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  Avbryt
                </>
              ) : (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  Velg bundles
                </>
              )}
            </button>
          )}


          {/* Fontsjekk: alle bundles med kategorien Font, gjennom tekstverktøyets egen kode */}
          {!selectionMode && !bundleSelectionMode && (
            <button
              onClick={() => setShowFontSjekk(true)}
              className="h-9 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors bg-white text-stone-500 border-stone-200 hover:border-stone-400 whitespace-nowrap"
            >
              Sjekk fonter
            </button>
          )}

          {/* Bilde til broderi — lenke til konverteringsside */}
          <a
            href="/dashboard/embroidery/bilde-til-broderi"
            className="h-9 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors bg-white text-stone-500 border-stone-200 hover:border-[#C9A57A] hover:text-[#8B6340] whitespace-nowrap ml-auto"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            Bilde til broderi
          </a>

          {/* Broderikomposisjon — lenke til verktøyet for å sette sammen flere motiver */}
          <a
            href="/dashboard/embroidery/arranger"
            className="h-9 px-3 flex items-center gap-1.5 rounded-xl border text-sm transition-colors bg-white text-stone-500 border-stone-200 hover:border-[#C9A57A] hover:text-[#8B6340] whitespace-nowrap"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 3h6M17 14v6" />
            </svg>
            Broderikomposisjon
          </a>
        </div>
      </div>

      {/* Grid */}
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 pb-24 overflow-x-hidden">
        {loading ? (
          <div className="flex justify-center py-32">
            <div className="w-8 h-8 border-2 border-stone-300 border-t-stone-700 rounded-full animate-spin" />
          </div>
        ) : galleryItems.length === 0 ? (
          <div className="text-center py-28">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-stone-100 mb-6">
              <svg className="w-8 h-8 text-stone-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                  d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 3c1.66 0 3 1.34 3 3s-1.34 3-3 3-3-1.34-3-3 1.34-3 3-3zm0 14.2c-2.5 0-4.71-1.28-6-3.22.03-1.99 4-3.08 6-3.08 1.99 0 5.97 1.09 6 3.08-1.29 1.94-3.5 3.22-6 3.22z" />
              </svg>
            </div>
            <p className="font-serif text-2xl text-stone-400 font-light">
              {items.length === 0 && bundles.length === 0 ? 'Ingen broderi ennå.' : 'Ingen treff'}
            </p>
            {items.length === 0 && bundles.length === 0 && (
              <button
                onClick={() => setShowUpload(true)}
                className="mt-5 px-6 py-2.5 bg-[#C9A57A] text-white text-sm rounded-xl hover:bg-[#b8925f] transition-colors font-medium"
              >
                Last opp første broderi
              </button>
            )}
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={galleryItems.map(galleryItemId)} strategy={rectSortingStrategy}>
              <div className="w-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5 overflow-hidden">
                {galleryItems.map(gi => {
                  const gid = galleryItemId(gi)
                  if (gi.type === 'bundle') {
                    return (
                      <SortableGalleryItem key={gid} id={gid} isDragMode={sort === 'manual'}>
                        <BundleCard
                          bundle={gi.bundle}
                          motifCount={gi.motifCount}
                          onClick={() => openBundle(gi.bundle)}
                          selectionMode={bundleSelectionMode}
                          selected={selectedBundleIds.has(gi.bundle.id)}
                          onToggleSelect={() => toggleBundleSelection(gi.bundle.id)}
                        />
                      </SortableGalleryItem>
                    )
                  }
                  return (
                    <SortableGalleryItem key={gid} id={gid} isDragMode={sort === 'manual'}>
                      <EmbroideryCard
                        item={gi.item}
                        onEdit={() => openMotifFromGallery(gi.item)}
                        onDelete={() => setDeleteId(gi.item.id)}
                        selectionMode={selectionMode}
                        selected={selectedIds.has(gi.item.id)}
                        onToggleSelect={() => toggleSelection(gi.item.id)}
                      />
                    </SortableGalleryItem>
                  )
                })}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {/* Selection mode floating bar */}
      {selectionMode && (
        <div className="fixed bottom-[calc(6rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-5 py-3 bg-stone-800 text-white text-sm rounded-2xl shadow-xl">
          <span className="text-stone-300 whitespace-nowrap">
            {selectedIds.size} {selectedIds.size === 1 ? 'valgt' : 'valgte'}
          </span>
          <button
            onClick={() => { if (selectedIds.size > 0) setShowCreateBundle(true) }}
            disabled={selectedIds.size === 0}
            className="px-4 py-1.5 bg-[#C9A57A] text-white rounded-xl text-sm font-medium hover:bg-[#b8925f] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Lag bundle
          </button>
          <button
            onClick={() => { if (selectedIds.size >= 2) mergeMotifs() }}
            disabled={selectedIds.size < 2}
            className="px-4 py-1.5 bg-stone-600 text-white rounded-xl text-sm font-medium hover:bg-stone-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            title="Slå sammen til ett motiv med flere størrelser"
          >
            Slå sammen
          </button>
        </div>
      )}

      {showUpload && (
        <UploadModal onDone={handleUploadDone} onUndone={handleImportUndone} onClose={() => setShowUpload(false)} />
      )}

      {deleteId && (
        <DeleteDialog
          onConfirm={() => deleteItem(deleteId)}
          onCancel={() => setDeleteId(null)}
        />
      )}

      {deleteBundleId && (() => {
        const b = bundles.find(x => x.id === deleteBundleId)
        if (!b) return null
        return (
          <BundleDeleteDialog
            bundleName={b.data.navn}
            onConfirm={(detachOnly) => deleteBundle(deleteBundleId, detachOnly)}
            onCancel={() => setDeleteBundleId(null)}
          />
        )
      })()}

      {showCreateBundle && (
        <CreateBundleModal
          motifCount={selectedIds.size}
          onConfirm={createBundleFromSelection}
          onCancel={() => setShowCreateBundle(false)}
        />
      )}

      {/* Bundle selection floating bar */}
      {bundleSelectionMode && (
        <div className="fixed bottom-[calc(6rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-5 py-3 bg-stone-800 text-white text-sm rounded-2xl shadow-xl">
          <span className="text-stone-300 whitespace-nowrap">
            {selectedBundleIds.size} {selectedBundleIds.size === 1 ? 'bundle valgt' : 'bundles valgt'}
          </span>
          <button
            onClick={() => { if (selectedBundleIds.size >= 2) setShowMergeBundles(true) }}
            disabled={selectedBundleIds.size < 2}
            className="px-4 py-1.5 bg-[#C9A57A] text-white rounded-xl text-sm font-medium hover:bg-[#b8925f] transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            Slå sammen bundles
          </button>
        </div>
      )}

      {showFontSjekk && (
        <FontSjekkModal
          biblioteket={items as unknown as ArrangerEmbroidery[]}
          bundler={bundles as unknown as ArrangerBundle[]}
          onClose={() => setShowFontSjekk(false)}
        />
      )}

      {showMergeBundles && (() => {
        const selectedBundles = bundles.filter(b => selectedBundleIds.has(b.id))
        const suggested = selectedBundles[0]?.data.navn || ''
        return (
          <MergeBundlesModal
            suggestedName={suggested}
            bundleCount={selectedBundles.length}
            onConfirm={mergeBundles}
            onCancel={() => setShowMergeBundles(false)}
          />
        )
      })()}

      {/* Upload summary toast */}
      {uploadSummary && (
        <div className="fixed bottom-[calc(6rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 z-40 px-5 py-3 bg-stone-800 text-white text-sm rounded-2xl shadow-xl flex items-center gap-3 max-w-xs text-center">
          <span>{uploadSummary.text}</span>
          {uploadSummary.importId && (
            <button onClick={() => void undoImportFromGallery(uploadSummary.importId!)} disabled={undoingImport}
              className="text-amber-200 font-medium flex-shrink-0 disabled:opacity-50">
              {undoingImport ? 'Angrer …' : 'Angre importen'}
            </button>
          )}
          <button onClick={() => setUploadSummary(null)} className="text-stone-400 hover:text-white transition-colors flex-shrink-0">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* FAB */}
      {!selectionMode && (
        <button
          onClick={() => setShowUpload(true)}
          className="fixed bottom-[calc(1.5rem+var(--bottombar-space,0px))] right-6 w-14 h-14 bg-[#C9A57A] text-white rounded-full shadow-lg hover:bg-[#b8925f] transition-all flex items-center justify-center cursor-pointer z-30"
          aria-label="Last opp broderi"
        >
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      )}
    </>
  )
}
