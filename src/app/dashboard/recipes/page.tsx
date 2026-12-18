'use client'

export const dynamic = 'force-dynamic'

import '@/lib/readable-stream-async-iterator-polyfill'
import { useState, useEffect, useCallback, useRef, type ReactNode, type ChangeEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { moveToTrash } from '@/lib/soppelkurv-client'
import { addWish, removeWish } from '@/app/strikk/_components/RecipeFolders'
import { gjenopprettVisning, lesVisning, useHistoryVisning, type DetaljVisning } from '../_shared/useHistoryVisning'
import { deepClone } from '@/lib/deep-clone'
import { describeError, type ErrorDetails } from '@/lib/error-details'
import { ErrorDetailsView } from '@/components/ErrorDetailsView'
import { hentTekstFraSide } from '@/lib/pdf-text'
import { hentArbeidskopi, slettArbeidskopi } from '@/lib/arbeidskopi'
import {
  DndContext, closestCenter, PointerSensor, TouchSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, useSortable, rectSortingStrategy, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

// ── Types ─────────────────────────────────────────────────────────────────────

type PdfType   = 'Oppskrift' | 'Mønster' | 'Annet'
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

interface ImageItem { id: string; url: string }
interface PdfItem   { id: string; name: string; url: string; type: PdfType; source: 'upload' | 'link'; displayName?: string; storage?: 'supabase' | 'drive'; driveFileId?: string; driveLink?: string; formatLabel?: string }

interface RecipeData {
  name: string
  designer: string
  category: string
  recommendedFabrics: string
  otherEquipment: string
  notes: string
  sizes: string[]
  pdfs: PdfItem[]
  images: ImageItem[]
  coverImageId: string
  focalX: number
  focalY: number
  sortOrder?: number
  rating?: number
  // Absent rather than false, so marking and unmarking before the save leaves the form
  // equal to what was read, and no save goes out.
  wish?: true
}

interface Recipe { id: string; created_at: string; data: RecipeData }

interface RoAnnotation {
  id: string; pdfId: string; page: number; text: string
  type: 'pin' | 'textbox'; x: number; y: number
  width?: number; height?: number; projectName: string
}
interface RoPdfItem { id: string; name: string; url: string; displayName?: string }
interface RoProjectData {
  name: string
  pdfs: RoPdfItem[]
  pdfAnnotations: RoAnnotation[]
}

// ── Constants ─────────────────────────────────────────────────────────────────

const PDF_TYPES: PdfType[] = ['Oppskrift', 'Mønster', 'Annet']

const CATEGORY_SUGGESTIONS = [
  'Bukse', 'Kjole', 'Skjorte', 'Jakke', 'Bluse', 'Leggings',
  'Topp', 'Shorts', 'Skjørt', 'Frakk', 'Kåpe', 'Cardigan',
  'Undertøy', 'Badedrakt', 'Barn', 'Interiør', 'Tilbehør',
]

const PDF_TYPE_STYLE: Record<PdfType, string> = {
  Oppskrift: 'bg-[#F5EFE6] text-[#8B6340] border-[#D4A574]',
  Mønster:   'bg-teal-50 text-teal-700 border-teal-200',
  Annet:     'bg-stone-50 text-stone-500 border-stone-200',
}

const EMPTY: RecipeData = {
  name: '', designer: '', category: '',
  recommendedFabrics: '', otherEquipment: '', notes: '',
  sizes: [], pdfs: [], images: [],
  coverImageId: '', focalX: 50, focalY: 50,
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function uid() { return Math.random().toString(36).slice(2, 10) }

// formatSizeRange(['6m','2y']) → '6m–2y' | ['XS','L'] → 'XS–L' | ['38','44'] → '38–44' | ['M'] → 'M' | [] → ''
const LETTER_SIZE_WEIGHT: Record<string, number> = {
  XS: 10000, S: 20000, M: 30000, L: 40000, XL: 50000, XXL: 60000, XXXL: 70000,
}
function sizeWeight(s: string): number {
  const u = s.toUpperCase()
  if (LETTER_SIZE_WEIGHT[u] !== undefined) return LETTER_SIZE_WEIGHT[u]
  const mM = s.match(/^(\d+(?:\.\d+)?)m$/i)
  if (mM) return parseFloat(mM[1])
  const yM = s.match(/^(\d+(?:\.\d+)?)y$/i)
  if (yM) return parseFloat(yM[1]) * 12
  if (/^\d+$/.test(s)) return parseInt(s, 10) * 100
  return NaN
}
function formatSizeRange(sizes: string[]): string {
  if (sizes.length === 0) return ''
  if (sizes.length === 1) return sizes[0]
  const sorted = [...sizes].sort((a, b) => {
    const wa = sizeWeight(a), wb = sizeWeight(b)
    if (isNaN(wa) || isNaN(wb)) return 0
    return wa - wb
  })
  return `${sorted[0]}–${sorted[sorted.length - 1]}`
}

async function apiClaude(prompt: string, pdfText?: string): Promise<string> {
  const r = await fetch('/api/claude', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, pdfText }),
  })
  if (!r.ok) {
    const text = await r.text()
    let errMsg: string
    try { errMsg = (JSON.parse(text) as { error?: string }).error ?? `HTTP ${r.status}` }
    catch { errMsg = `HTTP ${r.status} – ${text.slice(0, 300)}` }
    throw new Error(errMsg)
  }
  const j = await r.json()
  if (j.error) throw new Error(j.error)
  return j.result
}

async function apiFetchPdf(url: string): Promise<string> {
  const r = await fetch('/api/fetch-pdf', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
  if (!r.ok) {
    const text = await r.text()
    let errMsg: string
    try { errMsg = (JSON.parse(text) as { error?: string }).error ?? `HTTP ${r.status}` }
    catch { errMsg = `HTTP ${r.status}: ${text.slice(0, 200)}` }
    throw new Error(errMsg)
  }
  const j = await r.json()
  if (j.error) throw new Error(j.error)
  return j.data as string
}

async function apiClaudePdf(prompt: string, pdfBase64: string): Promise<string> {
  const r = await fetch('/api/claude', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, pdfBase64 }),
  })
  if (!r.ok) {
    const text = await r.text()
    let errMsg: string
    try { errMsg = (JSON.parse(text) as { error?: string }).error ?? `HTTP ${r.status}` }
    catch { errMsg = `HTTP ${r.status} – ${text.slice(0, 300)}` }
    throw new Error(errMsg)
  }
  const j = await r.json()
  if (j.error) throw new Error(j.error)
  return j.result
}

function fileToBase64(file: File): Promise<string> {
  // Read directly from the File object — the uint8/ArrayBuffer passed to pdfjs
  // gets transferred (detached) by pdfjs internally, leaving it with length 0.
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // result = 'data:application/pdf;base64,XXXXX' — strip the prefix
      resolve(result.split(',')[1] ?? '')
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function parseClaudeRecipe(raw: string): {
  name: string; designer: string; category: string
  sizes: string[]; recommendedFabrics: string; otherEquipment: string
} | null {
  const s = raw.indexOf('{')
  const e = raw.lastIndexOf('}')
  if (s === -1 || e === -1) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p: any = JSON.parse(raw.slice(s, e + 1))
    return {
      name:              typeof p.name === 'string' ? p.name.trim() : '',
      designer:          typeof p.designer === 'string' ? p.designer.trim() : '',
      category:          typeof p.category === 'string' ? p.category.trim() : '',
      sizes:             Array.isArray(p.sizes) ? p.sizes.filter((v: unknown) => typeof v === 'string') : [],
      recommendedFabrics: typeof p.recommendedFabrics === 'string' ? p.recommendedFabrics.trim() : '',
      otherEquipment:    typeof p.otherEquipment === 'string' ? p.otherEquipment.trim() : '',
    }
  } catch { return null }
}

async function extractPdfText(
  data: Uint8Array,
  onProgress?: (page: number, total: number) => void
): Promise<string> {
  await import('@/lib/readable-stream-async-iterator-polyfill')
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).href
  const pdf = await pdfjs.getDocument({ data }).promise
  const total = pdf.numPages
  const parts: string[] = []
  for (let i = 1; i <= total; i++) {
    onProgress?.(i, total)
    const page = await pdf.getPage(i)
    const content = await hentTekstFraSide(page)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    parts.push(content.items.map((item: any) => (typeof item.str === 'string' ? item.str : '')).join(' '))
  }
  const rawText = parts.join('\n')
  console.log('[PDF] Raw text length:', rawText.length)
  console.log('[PDF] Raw text (first 500 chars):', rawText.slice(0, 500))
  return normalizePdfText(rawText)
}

function normalizePdfText(text: string): string {
  // Collapse spaced-out decorative fonts: 'H e i d i' → 'Heidi'
  //
  // Fixes vs. the previous version:
  //   1. Use \s+ instead of \s – pdfjs sometimes inserts spaces inside items too,
  //      so letters may be separated by 2+ spaces rather than exactly 1.
  //   2. Use negative look-around instead of \b – JS \b is based on \w=[a-zA-Z0-9_]
  //      so it misses Nordic characters (Å, Ø, Æ, å, ø, æ etc.) as word chars.
  //   3. Require ≥4 consecutive single-letter tokens for a safer threshold.
  //   4. No lookbehind (`(?<!`) — unsupported on iOS Safari < 16.4, and a regex
  //      literal using it throws a SyntaxError at parse time, breaking the whole
  //      module. The leading boundary is captured as a group and re-emitted instead.
  let normalized = text.replace(
    /([^a-zA-ZÀ-ÿ]|^)([a-zA-ZÀ-ÿ](?:\s+[a-zA-ZÀ-ÿ]){3,})(?![a-zA-ZÀ-ÿ])/g,
    (_match, pre: string, letters: string) => pre + letters.replace(/\s+/g, '')
  )
  // Collapse multiple spaces to single (preserve newlines)
  normalized = normalized.replace(/[^\S\n]+/g, ' ')
  console.log('[PDF] Normalized text length:', normalized.length)
  console.log('[PDF] Normalized text (first 500 chars):', normalized.slice(0, 500))
  if (normalized !== text) {
    console.log('[PDF] Spaced-out font detected – text was modified by normalization')
  } else {
    console.log('[PDF] No spaced-out fonts detected – text unchanged by normalization')
  }
  return normalized
}

function hasReadableText(text: string): boolean {
  // Strip numbers, punctuation and whitespace; what's left must contain real words
  const stripped = text.replace(/[0-9.,\s\-•·]/g, '')
  if (stripped.length < 100) return false
  const words = stripped.match(/[a-zA-ZÀ-ÿ]{3,}/g) ?? []
  return words.length >= 5
}

// ── Shared UI ─────────────────────────────────────────────────────────────────

const inputCls = 'w-full px-3 py-2 border border-stone-200 rounded-lg text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-stone-300 transition'
const labelCls = 'block text-xs font-semibold tracking-widest uppercase text-stone-400 mb-1.5'

function Badge({ label, cls }: { label: string; cls: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium ${cls}`}>
      {label}
    </span>
  )
}

function Spinner() {
  return <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-70" />
}

function SectionHeading({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return (
    <div className={`flex items-center gap-4 mb-5 ${first ? '' : 'mt-12'}`}>
      <h2 className="font-serif text-xl text-stone-600 whitespace-nowrap">{children}</h2>
      <div className="flex-1 border-t border-stone-200" />
    </div>
  )
}

// ── StarRating ────────────────────────────────────────────────────────────────

const STAR_PATH = 'M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z'

function StarRating({ rating, onRate, size = 'md' }: {
  rating: number; onRate?: (n: number) => void; size?: 'sm' | 'md'
}) {
  const [hovered, setHovered] = useState(0)
  const displayed = (onRate ? hovered : 0) || rating
  const szCls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-5 h-5'
  if (!onRate) {
    return (
      <div role="img" aria-label={rating ? `${rating} av 5 stjerner` : 'Ingen stjerner'} className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map(n => (
          <svg key={n} viewBox="0 0 20 20" aria-hidden className={`${szCls} ${n <= rating ? 'text-amber-400' : 'text-stone-300'}`}
            fill={n <= rating ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d={STAR_PATH} />
          </svg>
        ))}
      </div>
    )
  }
  return (
    <div role="group" aria-label="Stjerner" className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} type="button" aria-label={`${n} av 5 stjerner`} aria-pressed={n <= rating}
          onClick={() => onRate(rating === n ? 0 : n)}
          onMouseEnter={() => setHovered(n)}
          onMouseLeave={() => setHovered(0)}
          className={`${szCls} transition-transform cursor-pointer hover:scale-110 active:scale-95`}
        >
          <svg viewBox="0 0 20 20" className={`w-full h-full ${n <= displayed ? 'text-amber-400' : 'text-stone-300'}`}
            fill={n <= displayed ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d={STAR_PATH} />
          </svg>
        </button>
      ))}
    </div>
  )
}

// ── RecipeCard ────────────────────────────────────────────────────────────────

function RecipeCard({ recipe, onEdit, onDelete, dragHandle }: {
  recipe: Recipe; onEdit: () => void; onDelete: () => void
  dragHandle?: React.ReactNode
}) {
  const d = recipe.data
  const cover = d.images[0]?.url
  const oppskriftPdf = d.pdfs.find(p => p.type === 'Oppskrift')

  return (
    <article
      onClick={onEdit}
      className="group bg-white rounded-xl border border-stone-200 shadow-sm hover:shadow-md transition-all cursor-pointer overflow-hidden flex flex-col h-full relative min-w-0"
    >
      <div className="w-full aspect-[5/4] bg-stone-50 overflow-hidden relative">
        {dragHandle && <div className="absolute top-2 left-2 z-10">{dragHandle}</div>}
        {cover
          ? <img src={cover} alt={d.name}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              style={{ objectPosition: `${d.focalX ?? 50}% ${d.focalY ?? 50}%` }} />
          : (
            <div className="w-full h-full flex items-center justify-center">
              <svg className="w-10 h-10 text-stone-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
              </svg>
            </div>
          )
        }
        <div
          className="absolute bottom-0 left-0 right-0 px-3 pt-2 pb-1.5 flex flex-col h-14 overflow-hidden"
          style={{ backgroundColor: 'rgba(250,247,244,0.78)' }}
        >
          <h3 className="font-serif text-base font-semibold text-stone-800 truncate mt-0">
            {d.name || <span className="text-stone-300 italic font-light">Uten navn</span>}
          </h3>
          <p className="text-xs text-stone-500 truncate">{d.designer || ' '}</p>
        </div>
      </div>

      <div className="px-3 py-2 flex items-center justify-between border-t border-stone-100">
        <div className="flex gap-3 text-xs text-stone-400">
          {d.sizes.length > 0 && (
            <span className="flex items-center gap-1">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a2 2 0 012-2z" />
              </svg>
              {formatSizeRange(d.sizes)}
            </span>
          )}
        </div>
        {(d.rating ?? 0) > 0 && (
          <StarRating rating={d.rating ?? 0} size="sm" />
        )}
      </div>

      {oppskriftPdf && (
        <div className="px-3 pb-2 text-xs">
          <a
            href={oppskriftPdf.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
            className="text-[#C9A57A] hover:text-[#8B6340] hover:underline transition-colors"
          >
            Oppskrift ↗
          </a>
        </div>
      )}

      <button
        onClick={e => { e.stopPropagation(); onDelete() }}
        aria-label={`Slett ${d.name || 'oppskriften'}`}
        className="absolute bottom-1 right-1.5 z-10 p-1.5 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
        </svg>
      </button>
    </article>
  )
}

// ── SortableRecipeCard ────────────────────────────────────────────────────────

function SortableRecipeCard({ recipe, onEdit, onDelete, isDragMode }: {
  recipe: Recipe; onEdit: () => void; onDelete: () => void; isDragMode: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: recipe.id,
    disabled: !isDragMode,
  })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className="h-full min-w-0"
      {...attributes}
      {...listeners}
    >
      <RecipeCard
        recipe={recipe}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    </div>
  )
}

// ── guessType + helpers ───────────────────────────────────────────────────────

function guessType(filename: string): 'Oppskrift' | 'Mønster' | 'Annet' {
  const lower = filename.toLowerCase()
  if (lower.includes('instruction') || lower.includes('oppskrift') ||
      lower.includes('guide')       || lower.includes('tutorial') ||
      lower.includes('manual')      || lower.includes('instruksjon') ||
      lower.includes('fremgangsm'))  return 'Oppskrift'
  if (lower.includes('pattern')  || lower.includes('mønster') ||
      lower.includes('a4')        || lower.includes('a0') ||
      lower.includes('us_letter') || lower.includes('letter') ||
      lower.includes('print')     || lower.includes('projector')) return 'Mønster'
  return 'Annet'
}

function sanitizeFolderName(name: string): string {
  return name.replace(/[/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim()
}

function guessFormatLabel(filename: string): string {
  const lower = filename.toLowerCase()
  if (lower.includes('a0')) return 'A0'
  if (lower.includes('a1')) return 'A1'
  if (lower.includes('a2')) return 'A2'
  if (lower.includes('a3')) return 'A3'
  if (lower.includes('a4')) return 'A4'
  if (lower.includes('us_letter') || lower.includes('usletter') || lower.includes('letter')) return 'US Letter'
  if (lower.includes('projector') || lower.includes('projektor') || lower.includes('projektør')) return 'Projektor'
  return ''
}

// ── NewRecipeModal ────────────────────────────────────────────────────────────

type PdfEntry = { id: string; file: File; type: 'Oppskrift' | 'Mønster' | 'Annet' }

function NewRecipeModal({ onCreate, onClose }: {
  onCreate: (data: RecipeData) => Promise<void>
  onClose: () => void
}) {
  const [mode, setMode]         = useState<'choose' | 'list' | 'creating' | 'blank'>('choose')
  const [pdfs, setPdfs]         = useState<PdfEntry[]>([])
  const [progress, setProgress] = useState('')
  const [errorDetails, setErrorDetails] = useState<ErrorDetails | null>(null)
  const [analysisNote, setAnalysisNote] = useState('')
  const [blankName, setBlankName] = useState('')
  const [creating, setCreating] = useState(false)
  const fileInputRef            = useRef<HTMLInputElement>(null)

  function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    const entries: PdfEntry[] = Array.from(files)
      .filter(f => f.type === 'application/pdf')
      .map(f => ({ id: uid(), file: f, type: guessType(f.name) }))
    if (entries.length === 0) return
    setPdfs(prev => [...prev, ...entries])
    setMode('list')
  }

  function removeEntry(id: string) {
    setPdfs(prev => {
      const next = prev.filter(p => p.id !== id)
      if (next.length === 0) setMode('choose')
      return next
    })
  }

  function updateType(id: string, type: 'Oppskrift' | 'Mønster' | 'Annet') {
    setPdfs(prev => prev.map(p => p.id === id ? { ...p, type } : p))
  }

  async function handleCreate() {
    setMode('creating')
    setErrorDetails(null)
    setAnalysisNote('')
    setCreating(true)

    const recipeData: RecipeData = { ...deepClone(EMPTY) }

    try {
      const driveStatus = await fetch('/api/drive/status').then(r => r.json()) as { connected: boolean }

      // 1. Analyse Oppskrift PDF first — name needed for Drive subfolder
      const oppskriftEntry = pdfs.find(p => p.type === 'Oppskrift') ?? null
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let pdfDoc: any = null

      if (oppskriftEntry) {
        const file = oppskriftEntry.file

        setProgress('Leser tekst...')
        const arrayBuffer = await file.arrayBuffer()
        const uint8 = new Uint8Array(arrayBuffer)
        await import('@/lib/readable-stream-async-iterator-polyfill')
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url
        ).href
        pdfDoc     = await pdfjs.getDocument({ data: uint8 }).promise
        const numPages = Math.min(pdfDoc.numPages, 20)
        const parts: string[] = []
        for (let i = 1; i <= numPages; i++) {
          const pg      = await pdfDoc.getPage(i)
          const content = await hentTekstFraSide(pg)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          parts.push(content.items.map((item: any) => (typeof item.str === 'string' ? item.str : '')).join(' '))
        }
        const rawText = parts.join('\n')
        console.log('[PDF] Raw text length:', rawText.length)
        console.log('[PDF] Raw text (first 500 chars):', rawText.slice(0, 500))
        const text = normalizePdfText(rawText)

        setProgress('Analyserer...')
        const prompt =
          `Du får tekst fra en søm-oppskrift (PDF). Returner KUN gyldig JSON, ingen forklaring:\n\n` +
          `{\n  "name": "",\n  "designer": "",\n  "category": "",\n  "sizes": [],\n  "recommendedFabrics": "",\n  "otherEquipment": ""\n}\n\n` +
          `Feltforklaring:\n` +
          `- name: oppskriftens navn (f.eks. 'Bébé Blossom Dress')\n` +
          `- designer: designeren eller mønstermerket (f.eks. 'Sew Liberated', 'Tilly and the Buttons')\n` +
          `- category: klesplagg-type på norsk (f.eks. 'kjole', 'skjorte', 'bukse', 'genser')\n` +
          `- sizes: array av størrelser, på originalspråk (f.eks. ['1Y', '2Y', '3-4Y'] eller ['XS', 'S', 'M', 'L'])\n` +
          `- recommendedFabrics: kort norsk beskrivelse av anbefalt stoff (f.eks. 'Lett til medium tung vevd stoff: bomullsvoile, lin, batiste')\n` +
          `- otherEquipment: liste over tilbehør på norsk, separert med komma (f.eks. 'Elastikk 1,2 cm, klisterinnlegg, sytråd')\n\n` +
          `Hvis et felt ikke finnes i oppskriften, bruk tom streng / tomt array. Ikke finn på.`

        const PDF_FALLBACK_LIMIT = 30 * 1024 * 1024

        let step1Result: ReturnType<typeof parseClaudeRecipe> = null
        if (!hasReadableText(text)) {
          console.log('[PDF] Ingen lesbar tekst funnet, går direkte til fallback')
        } else {
          const textToClaude = text.slice(0, 50000)
          console.log('[PDF] Text sent to Claude (first 1000 chars):', textToClaude.slice(0, 1000))
          try {
            const raw1 = await apiClaude(prompt, textToClaude)
            console.log('[PDF] Claude raw response (step 1):', raw1)
            step1Result = parseClaudeRecipe(raw1)
          } catch (err) { console.log('[PDF] Step 1 failed:', err) }
        }

        const step1Ok = step1Result !== null &&
          (!!step1Result.name || !!step1Result.designer || step1Result.sizes.length > 0)

        if (step1Ok && step1Result) {
          console.log('[PDF] PDF-analyse: tekstekstraksjon var nok')
          recipeData.name               = step1Result.name || 'Ny oppskrift'
          recipeData.designer           = step1Result.designer
          recipeData.category           = step1Result.category
          recipeData.sizes              = step1Result.sizes
          recipeData.recommendedFabrics = step1Result.recommendedFabrics
          recipeData.otherEquipment     = step1Result.otherEquipment
        } else {
          if (file.size > PDF_FALLBACK_LIMIT) {
            console.log('[PDF Fallback] PDF for stor for fallback:', file.size, 'bytes')
            recipeData.name = 'Ny oppskrift'
            setAnalysisNote('PDF er for stor for automatisk analyse — fyll inn feltene manuelt')
          } else {
            console.log('[PDF Fallback] Starter — PDF størrelse:', file.size, 'bytes')
            setProgress('Prøver dypere analyse...')
            try {
              const base64 = await fileToBase64(file)
              console.log('[PDF Fallback] Base64-lengde:', base64.length)
              if (!base64) throw new Error('Base64-konvertering ga tom streng')
              console.log('[PDF Fallback] Sender til API...')
              const raw2 = await apiClaudePdf(prompt, base64)
              console.log('[PDF Fallback] Respons mottatt')
              console.log('[PDF Fallback] Claude raw response:', raw2.slice(0, 500))
              const step2Result = parseClaudeRecipe(raw2)
              console.log('[PDF Fallback] Parsed data:', step2Result)
              if (step2Result) {
                recipeData.name               = step2Result.name || 'Ny oppskrift'
                recipeData.designer           = step2Result.designer
                recipeData.category           = step2Result.category
                recipeData.sizes              = step2Result.sizes
                recipeData.recommendedFabrics = step2Result.recommendedFabrics
                recipeData.otherEquipment     = step2Result.otherEquipment
              } else {
                recipeData.name = 'Ny oppskrift'
                setAnalysisNote('Kunne ikke analysere PDF automatisk — fyll inn feltene manuelt')
              }
            } catch (err) {
              console.error('[PDF Fallback] Feil:', err)
              recipeData.name = 'Ny oppskrift'
              setAnalysisNote('Kunne ikke analysere PDF automatisk — fyll inn feltene manuelt')
            }
          }
        }
      } else {
        recipeData.name = 'Ny oppskrift'
      }

      // 2. Upload all PDFs — Drive subfolder named after recipe, all files go there
      setProgress('Laster opp PDF-er...')
      const today = new Date().toISOString().slice(0, 10)

      // Ensure root + subfolder exist ONCE before parallel uploads (prevents race condition)
      let driveFolderId: string | null = null
      if (driveStatus.connected) {
        const folderName = sanitizeFolderName(recipeData.name) || `Oppskrift ${today}`
        try {
          const ensureRes = await fetch('/api/drive/ensure-folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folderName }),
          })
          if (ensureRes.ok) {
            const { folderId } = await ensureRes.json() as { folderId: string }
            driveFolderId = folderId
          }
        } catch { /* fall through to Supabase-only */ }
      }

      // Resumable upload: server creates session URL, browser PUTs bytes directly to Drive.
      // upload-session forwards the incoming Origin to Drive's init call — an UNVERIFIED
      // hypothesis that the session URL then answers with CORS, so the PUT response becomes
      // readable. If it doesn't, or the fetch itself is rejected (which looks identical to a
      // real network failure — an opaque `TypeError: Failed to fetch` can't be told apart
      // from CORS), fall through to the server-side file-by-name lookup as a backstop.
      type DriveUploadResult =
        | { ok: true; fileId: string; webViewLink: string }
        | { ok: false; grunn: 'ingen-svar' | 'ikke-levert' }

      async function uploadToDrive(file: File): Promise<DriveUploadResult> {
        if (!driveFolderId) return { ok: false, grunn: 'ingen-svar' }
        try {
          const sessionRes = await fetch('/api/drive/upload-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileName: file.name, mimeType: 'application/pdf', folderId: driveFolderId }),
          })
          if (!sessionRes.ok) return { ok: false, grunn: 'ingen-svar' }
          const { uploadUrl, sessionStartetVed } = await sessionRes.json() as {
            uploadUrl: string
            sessionStartetVed: number
          }

          try {
            const putRes = await fetch(uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/pdf' },
              body: file,
            })
            // Response IS readable here (no CORS block) — a non-2xx status is a real,
            // confirmed failure, not an assumption.
            if (!putRes.ok) return { ok: false, grunn: 'ikke-levert' }
            const body = await putRes.json() as { id?: string }
            if (body.id) {
              return { ok: true, fileId: body.id, webViewLink: `https://drive.google.com/file/d/${body.id}/view` }
            }
            // Readable but no id — unexpected; give the lookup below a chance before giving up.
          } catch {
            // fetch rejected with an opaque TypeError — could be CORS OR a real network
            // failure, and the two are indistinguishable from this error alone. Don't assume
            // success: fall through to the lookup instead of swallowing it as "probably fine".
          }

          // Backstop: server-side lookup with retries and a session timestamp that tells
          // THIS upload session's file apart from a same-named file left by an earlier
          // (failed) attempt — see the createdTime filter in file-by-name.
          const lookupRes = await fetch('/api/drive/file-by-name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileName: file.name, folderId: driveFolderId, sessionStartetVed }),
          })
          if (!lookupRes.ok) return { ok: false, grunn: 'ikke-levert' } // lookup ran and found nothing
          const { fileId, webViewLink } = await lookupRes.json() as { fileId: string; webViewLink: string }
          if (!fileId) return { ok: false, grunn: 'ikke-levert' }
          return { ok: true, fileId, webViewLink }
        } catch {
          return { ok: false, grunn: 'ingen-svar' }
        }
      }

      const uploadResults = await Promise.all(
        pdfs.map(async ({ file, type }) => {
          let driveGrunn: 'ingen-svar' | 'ikke-levert' | null = null
          if (driveFolderId) {
            const driveResult = await uploadToDrive(file)
            if (driveResult.ok) {
              const { fileId, webViewLink } = driveResult
              if (type === 'Mønster') {
                // Mønstre: Drive only
                return { id: uid(), name: file.name, url: webViewLink, type, source: 'upload' as const, storage: 'drive' as const, driveFileId: fileId, driveLink: webViewLink, formatLabel: guessFormatLabel(file.name) }
              }
              if (type === 'Annet') {
                // Annet: Drive only (ingen Supabase-kopi)
                return { id: uid(), name: file.name, url: webViewLink, type, source: 'upload' as const, storage: 'drive' as const, driveFileId: fileId, driveLink: webViewLink }
              }
              // Oppskrift: Drive only, som mønstrene. Den faste Supabase-kopien er
              // fjernet — 41 slike kopier var 241 MB, en tredel av hele filkvoten.
              // En kopi opprettes nå bare mens et prosjekt er aktivt, og slettes når
              // det fullføres. Se src/lib/arbeidskopi.ts.
              return { id: uid(), name: file.name, url: webViewLink, type, source: 'upload' as const, storage: 'drive' as const, driveFileId: fileId, driveLink: webViewLink }
            }
            driveGrunn = driveResult.grunn
          }
          // Mønster og Annet skal KUN ligge i Drive — ikke fall back til Supabase. Meldingen
          // skiller HVA som gikk galt i stedet for å si «ble ikke lastet opp» uansett årsak.
          if (type === 'Mønster' || type === 'Annet') {
            const label = type === 'Mønster' ? `Mønster «${file.name}»` : `«${file.name}»`
            const grunnTekst = driveGrunn === 'ingen-svar' ? 'Drive svarte ikke'
              : driveGrunn === 'ikke-levert' ? 'fila kom ikke fram til Drive'
              : 'Drive er ikke tilkoblet'
            throw new Error(`${label}: ${grunnTekst}`)
          }

          // Fallback for Oppskrift: Supabase (Drive ikke tilkoblet eller Drive-opplasting feilet)
          const filename = `recipe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`
          const { error: uploadErr } = await supabase.storage
            .from('project-images')
            .upload(filename, file, { contentType: 'application/pdf' })
          if (uploadErr) throw new Error(`Opplasting av «${file.name}» feilet`)
          const { data: urlData } = supabase.storage.from('project-images').getPublicUrl(filename)
          return { id: uid(), name: file.name, url: urlData.publicUrl, type, source: 'upload' as const }
        })
      )
      recipeData.pdfs = uploadResults

      // 3. Cover image
      if (oppskriftEntry && pdfDoc) {
        setProgress('Lager bilde...')
        try {
          const page1    = await pdfDoc.getPage(1)
          const viewport = page1.getViewport({ scale: 2 })
          const canvas   = document.createElement('canvas')
          canvas.width   = viewport.width
          canvas.height  = viewport.height
          const ctx = canvas.getContext('2d')
          if (ctx) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await page1.render({ canvas, canvasContext: ctx as any, viewport }).promise
            const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.85))
            if (blob) {
              const imgFilename = `recipe-cover-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
              const { error: imgErr } = await supabase.storage
                .from('project-images').upload(imgFilename, blob, { contentType: 'image/jpeg' })
              if (!imgErr) {
                const { data: imgUrlData } = supabase.storage.from('project-images').getPublicUrl(imgFilename)
                const imgId = uid()
                recipeData.images       = [{ id: imgId, url: imgUrlData.publicUrl }]
                recipeData.coverImageId = imgId
                recipeData.focalX       = 50
                recipeData.focalY       = 50
              }
            }
          }
        } catch { /* No cover — user can add manually */ }
      }
      // No Oppskrift PDF → no auto-generated cover. A cover must never be derived from a
      // Mønster/Annet PDF: those files are Drive-only, and rendering their page 1 to an
      // image would leak a derivative of them into Supabase Storage. User can add a cover
      // manually via the gallery.

      // Create recipe
      setProgress('Oppretter oppskrift...')
      await onCreate(recipeData)

    } catch (err) {
      setErrorDetails(describeError(err))
      setCreating(false)
      setProgress('')
      setMode('list')
    }
  }

  async function handleBlank() {
    if (!blankName.trim()) return
    setCreating(true)
    setErrorDetails(null)
    try {
      await onCreate({ ...deepClone(EMPTY), name: blankName.trim() })
    } catch (err) {
      setErrorDetails(describeError(err))
      setCreating(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm"
        onClick={mode === 'creating' ? undefined : onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
        {/* Always-mounted file input so the ref is valid in all modes */}
        <input
          ref={fileInputRef} type="file" accept="application/pdf" multiple
          className="hidden"
          onChange={e => { addFiles(e.target.files); e.target.value = '' }}
        />

        {/* ── Choose ── */}
        {mode === 'choose' && (
          <>
            <div className="px-6 pt-6 pb-2">
              <h3 className="font-serif text-2xl text-stone-800">Ny oppskrift</h3>
            </div>
            <div className="p-6 space-y-3">
              <button
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files) }}
                className="w-full border-2 border-dashed border-stone-200 rounded-2xl p-8 text-center hover:border-[#C9A57A] hover:bg-amber-50/30 transition-colors cursor-pointer group">
                <svg className="w-10 h-10 text-stone-300 group-hover:text-[#C9A57A] mx-auto mb-3 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                </svg>
                <p className="font-medium text-stone-700 mb-1">Last opp PDF</p>
                <p className="text-xs text-stone-400">Anbefalt — navn, designer og størrelser fylles inn automatisk</p>
              </button>
              {errorDetails && <ErrorDetailsView details={errorDetails} context="Ny oppskrift" />}
              <button
                onClick={() => { setErrorDetails(null); setMode('blank') }}
                className="w-full py-2.5 text-sm text-stone-500 hover:text-stone-700 transition-colors">
                Start tomt
              </button>
              <button onClick={onClose}
                className="w-full py-1.5 text-sm text-stone-300 hover:text-stone-500 transition-colors">
                Avbryt
              </button>
            </div>
          </>
        )}

        {/* ── PDF list ── */}
        {mode === 'list' && (
          <>
            <div className="px-6 pt-6 pb-3">
              <h3 className="font-serif text-2xl text-stone-800">Ny oppskrift</h3>
              <p className="text-xs text-stone-400 mt-0.5">
                {pdfs.length} PDF{pdfs.length !== 1 ? '-er' : ''} — velg type for hver
              </p>
            </div>
            <div className="px-3 max-h-60 overflow-y-auto space-y-1.5 pb-1">
              {pdfs.map(entry => (
                <div key={entry.id} className="flex items-center gap-2 bg-stone-50 rounded-xl px-3 py-2">
                  <svg className="w-5 h-5 text-stone-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                  </svg>
                  <span className="flex-1 text-sm text-stone-700 truncate min-w-0" title={entry.file.name}>
                    {entry.file.name}
                  </span>
                  <select
                    value={entry.type}
                    onChange={e => updateType(entry.id, e.target.value as 'Oppskrift' | 'Mønster' | 'Annet')}
                    className="text-xs border border-stone-200 rounded-lg px-2 py-2 bg-white text-stone-600 focus:outline-none focus:ring-2 focus:ring-stone-300 flex-shrink-0">
                    <option value="Oppskrift">Oppskrift</option>
                    <option value="Mønster">Mønster</option>
                    <option value="Annet">Annet</option>
                  </select>
                  <button
                    onClick={() => removeEntry(entry.id)}
                    className="w-10 h-10 flex items-center justify-center text-stone-300 hover:text-red-500 transition-colors rounded-lg hover:bg-stone-100 flex-shrink-0"
                    aria-label={`Fjern ${entry.file.name}`}>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
            {errorDetails && (
              <div className="px-6 pt-2">
                <ErrorDetailsView details={errorDetails} context="Ny oppskrift" />
              </div>
            )}
            <div className="p-6 pt-4 space-y-3">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2 text-sm text-stone-500 hover:text-stone-700 border border-stone-200 rounded-xl transition-colors">
                + Legg til flere PDF-er
              </button>
              <button
                onClick={handleCreate}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors">
                Opprett oppskrift
              </button>
              <button onClick={onClose}
                className="w-full py-1.5 text-sm text-stone-300 hover:text-stone-500 transition-colors">
                Avbryt
              </button>
            </div>
          </>
        )}

        {/* ── Creating ── */}
        {mode === 'creating' && (
          <div className="px-6 py-14 text-center">
            <div className="w-10 h-10 border-2 border-stone-200 border-t-stone-600 rounded-full animate-spin mx-auto mb-5" />
            <p className="font-serif text-lg text-stone-700 mb-1">Analyserer oppskrift…</p>
            <p className="text-sm text-stone-400">{progress}</p>
            {analysisNote && (
              <p className="mt-4 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {analysisNote}
              </p>
            )}
          </div>
        )}

        {/* ── Blank ── */}
        {mode === 'blank' && (
          <>
            <div className="px-6 pt-6 pb-2">
              <h3 className="font-serif text-2xl text-stone-800 mb-0.5">Ny oppskrift</h3>
              <p className="text-sm text-stone-400">Du kan legge til detaljer etterpå</p>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className={labelCls}>Navn *</label>
                <input className={inputCls} value={blankName}
                  onChange={e => setBlankName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleBlank()}
                  autoComplete="off" autoCapitalize="none" spellCheck={false}
                  placeholder="F.eks. Sommerkjole" />
              </div>
              {errorDetails && <ErrorDetailsView details={errorDetails} context="Ny oppskrift (tom)" />}
              <button
                onClick={handleBlank}
                disabled={!blankName.trim() || creating}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {creating && <Spinner />}
                {creating ? 'Oppretter…' : 'Opprett oppskrift'}
              </button>
              <button onClick={() => setMode('choose')}
                className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
                Tilbake
              </button>
            </div>
          </>
        )}

      </div>
    </div>
  )
}

// ── ImageUploadModal ──────────────────────────────────────────────────────────

function ImageUploadModal({ onAdd, onClose }: {
  onAdd: (url: string) => void
  onClose: () => void
}) {
  const [tab, setTab]         = useState<'file' | 'url'>('file')
  const [url, setUrl]         = useState('')
  const [file, setFile]       = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError]     = useState('')
  const fileInputRef          = useRef<HTMLInputElement>(null)

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setFile(e.target.files?.[0] ?? null)
    setError('')
  }

  async function handleUpload() {
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const ext = file.name.split('.').pop() ?? 'jpg'
      const filename = `recipe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from('project-images')
        .upload(filename, file, { contentType: file.type })
      if (uploadErr) throw uploadErr
      const { data } = supabase.storage.from('project-images').getPublicUrl(filename)
      onAdd(data.publicUrl)
      onClose()
    } catch {
      setError('Opplasting feilet. Prøv igjen.')
    } finally {
      setUploading(false)
    }
  }

  function handleUrl() {
    if (!url.trim()) return
    onAdd(url.trim())
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
        <div className="flex border-b border-stone-100">
          {(['file', 'url'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`flex-1 py-3.5 text-sm font-medium transition-colors border-b-2 ${
                tab === t
                  ? 'text-stone-800 border-stone-800'
                  : 'text-stone-400 border-transparent hover:text-stone-600'
              }`}>
              {t === 'file' ? 'Last opp fil' : 'Lim inn URL'}
            </button>
          ))}
        </div>
        <div className="p-5 space-y-4">
          {tab === 'file' ? (
            <>
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-stone-200 rounded-xl p-8 text-center cursor-pointer hover:border-stone-300 hover:bg-stone-50 transition-colors">
                {file ? (
                  <p className="text-sm text-stone-700 font-medium truncate">{file.name}</p>
                ) : (
                  <>
                    <svg className="w-10 h-10 text-stone-300 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <p className="text-sm text-stone-400">Trykk for å velge bilde</p>
                    <p className="text-xs text-stone-300 mt-1">JPG, PNG, WEBP</p>
                  </>
                )}
              </div>
              <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp"
                className="hidden" onChange={handleFileChange} />
              {error && <p className="text-xs text-red-500">{error}</p>}
              <button onClick={handleUpload} disabled={!file || uploading}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {uploading && <Spinner />}
                {uploading ? 'Laster opp…' : 'Last opp'}
              </button>
            </>
          ) : (
            <>
              <div>
                <label className={labelCls}>Bilde-URL</label>
                <input className={inputCls} value={url} autoFocus
                  onChange={e => setUrl(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleUrl()}
                  placeholder="https://…" />
              </div>
              <button onClick={handleUrl} disabled={!url.trim()}
                className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                Legg til
              </button>
            </>
          )}
          <button onClick={onClose}
            className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
            Avbryt
          </button>
        </div>
      </div>
    </div>
  )
}

// ── GalleryPickerModal ────────────────────────────────────────────────────────

function GalleryPickerModal({ images, onSelect, onClose }: {
  images: ImageItem[]
  onSelect: (id: string) => void
  onClose: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col" style={{ maxHeight: '80vh' }}>
        <div className="px-5 py-4 border-b border-stone-100 flex-shrink-0">
          <h3 className="font-serif text-xl text-stone-800">Velg forsidebilde</h3>
          <p className="text-xs text-stone-400 mt-0.5">Klikk på bildet du vil bruke som forsidebilde</p>
        </div>
        <div className="overflow-y-auto flex-1 p-4">
          <div className="grid grid-cols-3 gap-3">
            {images.map(img => (
              <button key={img.id} onClick={() => { onSelect(img.id); onClose() }}
                className="aspect-square rounded-xl overflow-hidden bg-stone-100 hover:ring-2 hover:ring-[#C9A57A] transition-all">
                <img src={img.url} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        </div>
        <div className="px-5 py-3 border-t border-stone-100 flex-shrink-0">
          <button onClick={onClose}
            className="w-full py-2 text-sm text-stone-400 hover:text-stone-600 transition-colors">
            Avbryt
          </button>
        </div>
      </div>
    </div>
  )
}

// ── FocalPointModal ───────────────────────────────────────────────────────────

function FocalPointModal({ imageUrl, focalX, focalY, onSave, onClose }: {
  imageUrl: string; focalX: number; focalY: number
  onSave: (x: number, y: number) => void; onClose: () => void
}) {
  const [pos, setPos] = useState({ x: focalX, y: focalY })

  function pick(e: React.PointerEvent<HTMLImageElement>) {
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)))
    const y = Math.round(Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)))
    setPos({ x, y })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col" style={{ maxHeight: '95vh' }}>
        <div className="px-5 py-4 border-b border-stone-100 flex-shrink-0">
          <h3 className="font-serif text-xl text-stone-800">Velg fokuspunkt</h3>
          <p className="text-xs text-stone-400 mt-0.5">Klikk på bildet for å sette fokuspunktet</p>
        </div>
        <div className="flex-1 bg-stone-900 flex items-center justify-center overflow-hidden min-h-0 p-2">
          <div className="relative" style={{ touchAction: 'none' }}>
            <img src={imageUrl} alt="" onPointerDown={pick}
              style={{ maxHeight: '75vh', maxWidth: '100%', display: 'block', cursor: 'crosshair', userSelect: 'none' }}
              draggable={false} />
            <div style={{
              position: 'absolute', left: `${pos.x}%`, top: `${pos.y}%`,
              transform: 'translate(-50%, -50%)', pointerEvents: 'none',
            }}>
              <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
                <circle cx="18" cy="18" r="11" stroke="rgba(0,0,0,0.4)" strokeWidth="3" fill="none" />
                <circle cx="18" cy="18" r="11" stroke="white" strokeWidth="2" fill="rgba(255,255,255,0.15)" />
                <line x1="18" y1="4" x2="18" y2="13" stroke="rgba(0,0,0,0.4)" strokeWidth="3" strokeLinecap="round" />
                <line x1="18" y1="4" x2="18" y2="13" stroke="white" strokeWidth="2" strokeLinecap="round" />
                <line x1="18" y1="23" x2="18" y2="32" stroke="rgba(0,0,0,0.4)" strokeWidth="3" strokeLinecap="round" />
                <line x1="18" y1="23" x2="18" y2="32" stroke="white" strokeWidth="2" strokeLinecap="round" />
                <line x1="4" y1="18" x2="13" y2="18" stroke="rgba(0,0,0,0.4)" strokeWidth="3" strokeLinecap="round" />
                <line x1="4" y1="18" x2="13" y2="18" stroke="white" strokeWidth="2" strokeLinecap="round" />
                <line x1="23" y1="18" x2="32" y2="18" stroke="rgba(0,0,0,0.4)" strokeWidth="3" strokeLinecap="round" />
                <line x1="23" y1="18" x2="32" y2="18" stroke="white" strokeWidth="2" strokeLinecap="round" />
                <circle cx="18" cy="18" r="2.5" fill="rgba(0,0,0,0.4)" />
                <circle cx="18" cy="18" r="2" fill="white" />
              </svg>
            </div>
          </div>
        </div>
        <div className="flex gap-3 justify-end px-5 py-4 border-t border-stone-100 flex-shrink-0">
          <button onClick={onClose}
            className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg transition-colors">
            Avbryt
          </button>
          <button onClick={() => { onSave(pos.x, pos.y); onClose() }}
            className="px-5 py-2 text-sm bg-stone-800 text-white rounded-lg hover:bg-stone-700 transition-colors font-medium">
            Lagre
          </button>
        </div>
      </div>
    </div>
  )
}

// ── DeleteDialog ──────────────────────────────────────────────────────────────

function DeleteDialog({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/30 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative bg-white rounded-2xl p-7 max-w-sm w-full shadow-2xl">
        <h3 className="font-serif text-2xl font-light text-stone-800 mb-2">Slett oppskrift?</h3>
        <p className="text-sm text-stone-500 mb-6">Oppskriften ligger i søppelkurven i 30 dager og kan hentes tilbake der.</p>
        <div className="flex gap-3 justify-end">
          <button onClick={onCancel}
            className="px-4 py-2 text-sm text-stone-600 hover:bg-stone-100 rounded-lg transition-colors">
            Avbryt
          </button>
          <button onClick={onConfirm}
            className="px-5 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors font-medium">
            Slett
          </button>
        </div>
      </div>
    </div>
  )
}

// ── StartProjectButton ────────────────────────────────────────────────────────

function StartProjectButton({ recipe, router }: {
  recipe: Recipe
  router: ReturnType<typeof useRouter>
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')

  async function handleClick() {
    setLoading(true)
    setError('')
    try {
      const d = recipe.data
      const equipmentList = d.otherEquipment
        ? d.otherEquipment.split(',').map((s: string) => s.trim()).filter(Boolean)
        : []

      const projectData = {
        name:          d.name,
        status:        'Planlagt' as const,
        category:      'Klær' as const,
        date:          '',
        notes:         '',
        images:        d.images.map(i => ({ id: uid(), url: i.url })),
        pdfs:          d.pdfs.map(p => ({ ...p, id: uid() })),
        fabricCalc:    { pdfId: '', size: '', result: '' },
        care:          { details: '' },
        stoffer:       [],
        focalX:        d.focalX ?? 50,
        focalY:        d.focalY ?? 50,
        recipientName: '',
        size:          '',
        recipeId:      recipe.id,
        recipeName:    d.name,
        equipmentList,
      }

      const { data: rows, error: e } = await supabase
        .from('projects').insert({ data: projectData }).select()
      if (e) throw e
      const project = (rows as { id: string }[])?.[0]
      if (project) {
        sessionStorage.setItem('openProjectId', project.id)
        router.push('/dashboard/projects')
      }
    } catch {
      setError('Kunne ikke opprette prosjekt. Prøv igjen.')
      setLoading(false)
    }
  }

  return (
    <div>
      <button
        onClick={handleClick}
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-5 py-3 bg-[#C9A57A] text-white text-sm rounded-xl hover:bg-[#b8925f] transition-colors font-medium disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {loading ? (
          <span className="inline-block w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin opacity-70" />
        ) : (
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
        )}
        {loading ? 'Oppretter prosjekt…' : 'Start prosjekt'}
      </button>
      {error && <p className="text-xs text-red-500 mt-2">{error}</p>}
    </div>
  )
}

// ── RecipePdfViewerModal ──────────────────────────────────────────────────────

function RecipePdfViewerModal({
  pdf, annotations, onClose,
}: {
  pdf: RoPdfItem
  annotations: RoAnnotation[]
  onClose: () => void
}) {
  const [pages, setPages]           = useState<string[]>([])
  const [loading, setLoading]       = useState(true)
  const [loadedCount, setLoadedCount] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [error, setError]           = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const pageContainerRefs           = useRef<Record<number, HTMLDivElement | null>>({})

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(pdf.url)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = new Uint8Array(await res.arrayBuffer())
        await import('@/lib/readable-stream-async-iterator-polyfill')
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url
        ).href
        const doc = await pdfjs.getDocument({ data }).promise
        if (cancelled) return
        setTotalCount(doc.numPages)
        const imgs: string[] = []
        for (let i = 1; i <= doc.numPages; i++) {
          if (cancelled) return
          const page = await doc.getPage(i)
          const dpr = Math.min(window.devicePixelRatio || 1, 2)
          const viewport = page.getViewport({ scale: 1.5 * dpr })
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width
          canvas.height = viewport.height
          const ctx = canvas.getContext('2d')!
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await page.render({ canvas, canvasContext: ctx as any, viewport }).promise
          imgs.push(canvas.toDataURL('image/jpeg', 0.92))
          setLoadedCount(i)
          setPages([...imgs])
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Kunne ikke laste PDF')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [pdf.url])

  function popupOffset(x: number) {
    return x > 70 ? '-90%' : x < 30 ? '0%' : '-50%'
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col" style={{ backgroundColor: '#1c1917' }}>
      {/* Toolbar */}
      <div className="flex items-center gap-2 sm:gap-3 px-3 py-2 sm:px-4 sm:py-3 flex-shrink-0 border-b border-stone-700"
        style={{ backgroundColor: '#292524' }}>
        <button onClick={onClose}
          className="flex items-center gap-1.5 px-2.5 py-2 sm:px-3 sm:py-1.5 rounded-lg text-sm text-stone-300 hover:text-white hover:bg-stone-700 transition-colors flex-shrink-0 min-h-[44px] sm:min-h-0">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          <span className="hidden sm:inline">Lukk</span>
        </button>
        <h2 className="flex-1 font-serif text-base sm:text-lg text-stone-200 truncate min-w-0">
          {pdf.displayName?.trim() || pdf.name}
        </h2>
        {loading && totalCount > 0 && (
          <span className="text-xs text-stone-400 flex-shrink-0 hidden sm:inline">{loadedCount}/{totalCount} sider</span>
        )}
        {annotations.length > 0 && (
          <span className="text-xs text-sky-400 flex-shrink-0 flex items-center gap-1">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
            </svg>
            {annotations.length} notat{annotations.length !== 1 ? 'er' : ''} fra prosjekter
          </span>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto" style={{ WebkitOverflowScrolling: 'touch' }}
        onClick={() => setSelectedId(null)}>
        {loading && pages.length === 0 && (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <div className="w-8 h-8 border-2 border-stone-600 border-t-stone-300 rounded-full animate-spin" />
            <p className="text-sm text-stone-400">
              {totalCount > 0 ? `Laster side ${loadedCount} av ${totalCount}…` : 'Laster PDF…'}
            </p>
          </div>
        )}
        {error && (
          <div className="max-w-md mx-auto mt-16 p-4 bg-red-900/30 border border-red-700 rounded-xl text-sm text-red-300">
            {error}
          </div>
        )}
        <div className="max-w-3xl mx-auto px-3 py-6 space-y-10">
          {pages.map((dataUrl, i) => {
            const pageNum = i + 1
            const pageAnns = annotations.filter(a => a.page === pageNum)
            const pagePins = pageAnns.filter(a => a.type === 'pin')
            return (
              <div key={pageNum}>
                <p className="text-xs text-stone-500 mb-2 text-center tracking-wider uppercase">
                  Side {pageNum}{totalCount > 0 && ` av ${totalCount}`}
                </p>
                <div className="relative"
                  ref={el => { pageContainerRefs.current[pageNum] = el }}
                  data-page={pageNum}>
                  <img src={dataUrl} alt={`Side ${pageNum}`}
                    className="w-full block select-none rounded-xl shadow-2xl"
                    draggable={false} />
                  {pageAnns.map(ann => {
                    const isSelected = selectedId === ann.id
                    const pinNumber = pagePins.findIndex(a => a.id === ann.id) + 1
                    if (ann.type === 'pin') return (
                      <div key={ann.id}
                        style={{ position: 'absolute', left: `${ann.x}%`, top: `${ann.y}%`,
                          transform: 'translate(-50%, -50%)', zIndex: 10 }}
                        onClick={e => { e.stopPropagation(); setSelectedId(prev => prev === ann.id ? null : ann.id) }}>
                        <div className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-xs font-bold
                          cursor-pointer shadow-md transition-transform hover:scale-110 select-none ${
                          isSelected ? 'bg-sky-400 text-stone-900 ring-2 ring-sky-200' : 'bg-sky-500 text-white'}`}>
                          {pinNumber}
                        </div>
                        {isSelected && (
                          <div className="absolute z-20 min-w-48 max-w-64 rounded-xl shadow-2xl border border-stone-700 overflow-hidden"
                            style={{ backgroundColor: '#292524', top: '100%', left: '50%',
                              transform: `translateX(${popupOffset(ann.x)})`, marginTop: '8px' }}
                            onClick={e => e.stopPropagation()}
                            onPointerDown={e => e.stopPropagation()}>
                            <div className="px-3 py-2.5">
                              <p className="text-sm text-stone-200 whitespace-pre-wrap leading-relaxed">{ann.text}</p>
                              <p className="text-xs text-sky-400 mt-1.5">fra {ann.projectName}</p>
                            </div>
                            <div className="flex border-t border-stone-700">
                              <button onClick={() => setSelectedId(null)}
                                className="flex-1 py-2 text-xs text-stone-500 hover:text-stone-300 hover:bg-stone-700 transition-colors">
                                Lukk
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                    if (ann.type === 'textbox') return (
                      <div key={ann.id}
                        style={{ position: 'absolute', left: `${ann.x}%`, top: `${ann.y}%`,
                          width: `${ann.width ?? 30}%`, zIndex: 10 }}
                        onClick={e => { e.stopPropagation(); setSelectedId(prev => prev === ann.id ? null : ann.id) }}>
                        <div className={`rounded-lg px-2.5 py-2 cursor-pointer shadow-md transition-all ${
                          isSelected ? 'ring-2 ring-sky-400/60' : ''}`}
                          style={{ backgroundColor: 'rgba(224,242,254,0.92)', backdropFilter: 'blur(4px)',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.3)' }}>
                          <p className="text-xs text-stone-800 whitespace-pre-wrap leading-relaxed">{ann.text}</p>
                          <p className="text-xs text-sky-500 mt-1">fra {ann.projectName}</p>
                        </div>
                      </div>
                    )
                    return null
                  })}
                </div>
              </div>
            )
          })}
          {loading && pages.length > 0 && (
            <div className="flex items-center justify-center gap-2 py-4 text-stone-500 text-sm">
              <div className="w-4 h-4 border-2 border-stone-600 border-t-stone-400 rounded-full animate-spin" />
              Laster side {loadedCount + 1}…
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── RecipeDetail ──────────────────────────────────────────────────────────────

// «Ønskeliste» for one sewing recipe: a row in the wish list (/dashboard/onskeliste), saved at
// once. Replaces data.wish, which migration 038 moved there.
function SyWishToggle({ recipeId, name }: { recipeId: string; name: string }) {
  const [wishId, setWishId] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    supabase.from('strikk_wish').select('id').eq('sy_recipe_id', recipeId).eq('kind', 'oppskrift').maybeSingle()
      .then(({ data, error }) => { if (error) setErr(error.message); else setWishId(data?.id ?? null) })
  }, [recipeId])
  async function toggle(on: boolean) {
    setBusy(true); setErr(null)
    try {
      if (on) setWishId((await addWish({ modus: 'sy', sy_recipe_id: recipeId, title: name || 'Syoppskrift' })).id)
      else if (wishId) { await removeWish(wishId); setWishId(null) }
    } catch (e) { setErr(e instanceof Error ? e.message : 'Klarte ikke lagre') }
    setBusy(false)
  }
  return (
    <div>
      <label className="flex items-center gap-2 text-sm text-stone-800">
        <input type="checkbox" checked={!!wishId} disabled={busy || wishId === undefined} onChange={e => void toggle(e.target.checked)} />
        Ønskeliste <span className="text-xs text-stone-400">(lagres med en gang)</span>
      </label>
      {err && <p className="text-xs text-red-700 break-words">{err}</p>}
    </div>
  )
}

function RecipeDetail({ recipe, onBack, onSaved, onDelete, onPdfOpened }: {
  recipe: Recipe
  onBack: () => void
  // The viewer is shown: the page gives it its own step in history.
  onPdfOpened: (pdfId: string) => void
  onSaved: () => void
  onDelete?: () => void
}) {
  const router = useRouter()
  const [form, setForm] = useState<RecipeData>(() =>
    ({ ...deepClone(EMPTY), ...deepClone(recipe.data) })
  )
  const [saveStatus, setSaveStatus]         = useState<SaveStatus>('idle')
  const [showImgModal, setShowImgModal]           = useState(false)
  const [showFocalModal, setShowFocalModal]       = useState(false)
  const [showGalleryPicker, setShowGalleryPicker] = useState(false)
  const [toast, setToast]                   = useState('')
  const [showPdfViewer, setShowPdfViewer] = useState<RoPdfItem | null>(null)
  const [roAnnotations, setRoAnnotations] = useState<RoAnnotation[]>([])

  // PDF form
  const [pdfTab, setPdfTab]         = useState<'file' | 'link'>('file')
  const [pdfFile, setPdfFile]       = useState<File | null>(null)
  const [pdfUrl, setPdfUrl]         = useState('')
  const [pdfName, setPdfName]       = useState('')
  const [pdfType, setPdfType]       = useState<PdfType>('Oppskrift')
  const [pdfUploading, setPdfUploading] = useState(false)
  const pdfFileInputRef             = useRef<HTMLInputElement>(null)

  // Sizes
  const [sizesLoading, setSizesLoading]   = useState(false)
  const [sizesError, setSizesError]       = useState('')
  const [sizesProgress, setSizesProgress] = useState('')
  const [manualSize, setManualSize]       = useState('')
  const pdfTextCacheRef = useRef<Record<string, string>>({})

  // PDF display name editing
  const [editingPdfId, setEditingPdfId]     = useState<string | null>(null)
  const [editingPdfName, setEditingPdfName] = useState('')

  const recipeIdRef  = useRef<string>(recipe.id)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef   = useRef<RecipeData>(form)
  // The form as it is in the database: as it was read, then as last saved. A save is
  // scheduled only when the form differs from it, so opening a view never saves, however
  // many times the effect runs (twice in development, again on a remount).
  const savedJson    = useRef(JSON.stringify(form))

  function upd(patch: Partial<RecipeData>) {
    setForm(f => {
      const next = { ...f, ...patch }
      pendingRef.current = next
      return next
    })
  }

  function showToast(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  async function openPdfViewer(pdf: RoPdfItem, steg = true) {
    setShowPdfViewer(pdf)
    if (steg) onPdfOpened(pdf.id)
    setRoAnnotations([])
    try {
      const { data: rows } = await supabase
        .from('projects')
        .select('data')
        .is('slettet_tid', null)
        .eq('data->>recipeId', recipe.id)
      const collected: RoAnnotation[] = []
      for (const row of (rows ?? [])) {
        const pd = row.data as RoProjectData
        // Match by URL first, then by name
        const matchPdf = (pd.pdfs ?? []).find(p => p.url === pdf.url)
          ?? (pd.pdfs ?? []).find(p =>
              (p.displayName?.trim() || p.name).toLowerCase() ===
              (pdf.displayName?.trim() || pdf.name).toLowerCase()
            )
        if (!matchPdf) continue
        for (const ann of (pd.pdfAnnotations ?? []).filter(a => a.pdfId === matchPdf.id)) {
          collected.push({ ...ann, projectName: pd.name })
        }
      }
      setRoAnnotations(collected)
    } catch { /* silent — just show no annotations */ }
  }

  async function doSave(data: RecipeData) {
    setSaveStatus('saving')
    try {
      const { error } = await supabase.from('recipes').update({ data }).eq('id', recipeIdRef.current)
      if (error) throw error
      savedJson.current = JSON.stringify(data)
      setSaveStatus('saved')
      onSaved()
      setTimeout(() => setSaveStatus(s => s === 'saved' ? 'idle' : s), 2000)
    } catch {
      setSaveStatus('error')
      showToast('Kunne ikke lagre. Prøv igjen.')
    }
  }

  useEffect(() => {
    if (JSON.stringify(form) === savedJson.current) {
      // Changed and changed back before the save: nothing to save, and no «Lagrer…» left.
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        queueMicrotask(() => setSaveStatus(s => (s === 'saving' ? 'idle' : s)))
      }
      return
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setSaveStatus('saving')
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      doSave(pendingRef.current)
    }, 600)
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form])

  async function handleBack() {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      await doSave(pendingRef.current)
    }
    onBack()
  }

  // Lukkes visningen uten egen Tilbake-knapp (sveip, nettleserens tilbake, en annen side),
  // lagres det som venter.
  useEffect(() => () => {
    const data = pendingRef.current
    if (JSON.stringify(data) !== savedJson.current) void doSave(data)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tilbake/fram i historikken: av-steget lukker leseren, et fram-steg åpner den igjen.
  useEffect(() => {
    function onPop() {
      const v = lesVisning<DetaljVisning>('recipe')
      if (v?.v !== 'pdf' || v.id !== recipeIdRef.current) { setShowPdfViewer(null); return }
      const pdf = pendingRef.current.pdfs.find(x => x.id === v.pdfId)
      if (pdf) void openPdfViewer(pdf, false)
      else window.history.back()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Images ─────────────────────────────────────────────────────────────────

  function addImage(url: string) { upd({ images: [...form.images, { id: uid(), url }] }) }
  function removeImage(id: string) { upd({ images: form.images.filter(i => i.id !== id) }) }
  function setCoverFromGallery(id: string) {
    const idx = form.images.findIndex(i => i.id === id)
    if (idx <= 0) return
    const reordered = [form.images[idx], ...form.images.filter((_, i) => i !== idx)]
    upd({ images: reordered })
  }

  // ── PDFs ───────────────────────────────────────────────────────────────────

  async function handlePdfUpload() {
    if (!pdfFile) return
    setPdfUploading(true)
    try {
      if (pdfType === 'Mønster' || pdfType === 'Annet') {
        const statusRes = await fetch('/api/drive/status')
        const status = await statusRes.json() as { connected: boolean }
        if (status.connected) {
          const fd = new FormData()
          fd.append('file', pdfFile, pdfFile.name)
          const res = await fetch('/api/drive/upload', { method: 'POST', body: fd })
          const result = await res.json() as { fileId?: string; webViewLink?: string; error?: string }
          if (!res.ok) throw new Error(result.error ?? 'Drive-opplasting feilet')
          const { fileId, webViewLink } = result as { fileId: string; webViewLink: string }
          upd({
            pdfs: [...form.pdfs, {
              id: uid(), name: pdfName.trim() || pdfFile.name,
              url: webViewLink, type: pdfType, source: 'upload',
              storage: 'drive' as const, driveFileId: fileId, driveLink: webViewLink,
              ...(pdfType === 'Mønster' ? { formatLabel: guessFormatLabel(pdfFile.name) } : {}),
            }],
          })
          setPdfFile(null)
          setPdfName('')
          return
        }
        showToast(pdfType === 'Mønster'
          ? 'Mønstre krever Google Drive — koble til i Innstillinger'
          : 'Annet-dokumenter krever Google Drive — koble til i Innstillinger')
        return
      }
      const ext = pdfFile.name.split('.').pop() ?? 'pdf'
      const filename = `recipe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: uploadErr } = await supabase.storage
        .from('project-images')
        .upload(filename, pdfFile, { contentType: 'application/pdf' })
      if (uploadErr) throw uploadErr
      const { data } = supabase.storage.from('project-images').getPublicUrl(filename)
      upd({
        pdfs: [...form.pdfs, {
          id: uid(), name: pdfName.trim() || pdfFile.name,
          url: data.publicUrl, type: pdfType, source: 'upload',
          storage: 'supabase' as const,
        }],
      })
      setPdfFile(null)
      setPdfName('')
    } catch {
      showToast('Opplasting feilet. Prøv igjen.')
    } finally {
      setPdfUploading(false)
    }
  }

  function addPdfLink() {
    if (!pdfUrl.trim()) return
    upd({
      pdfs: [...form.pdfs, {
        id: uid(), name: pdfName.trim() || 'PDF',
        url: pdfUrl.trim(), type: pdfType, source: 'link',
      }],
    })
    setPdfUrl('')
    setPdfName('')
  }

  function removePdf(id: string) {
    upd({ pdfs: form.pdfs.filter(p => p.id !== id) })
    delete pdfTextCacheRef.current[id]
  }

  function updatePdfType(id: string, type: PdfType) {
    upd({ pdfs: form.pdfs.map(p => p.id === id ? { ...p, type } : p) })
  }

  // ── Size reading ───────────────────────────────────────────────────────────

  async function readSizesFromPdf() {
    const oppskriftPdf = form.pdfs.find(p => p.type === 'Oppskrift')
    if (!oppskriftPdf) return
    setSizesLoading(true)
    setSizesError('')
    setSizesProgress('')
    try {
      if (!pdfTextCacheRef.current[oppskriftPdf.id]) {
        // Ligger oppskriften bare i Drive, må den innom Supabase for å kunne leses
        // av nettleseren — se src/lib/arbeidskopi.ts. Kopien slettes igjen så snart
        // teksten er hentet ut, så en størrelsesavlesning ikke legger igjen plass.
        // Teksten mellomlagres uansett, så dette skjer én gang per oppskrift.
        let midlertidig: typeof oppskriftPdf | null = null
        try {
          let lesbar = oppskriftPdf
          if (oppskriftPdf.storage === 'drive' && oppskriftPdf.driveFileId) {
            setSizesProgress('Henter PDF fra Drive…')
            lesbar = await hentArbeidskopi(oppskriftPdf)
            midlertidig = lesbar
          }
          let data: Uint8Array
          if ((lesbar.source ?? 'link') === 'upload' && lesbar.storage !== 'drive') {
            const res = await fetch(lesbar.url)
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            data = new Uint8Array(await res.arrayBuffer())
          } else {
            const base64 = await apiFetchPdf(lesbar.url)
            const binary = atob(base64)
            data = new Uint8Array(binary.length)
            for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
          }
          const text = await extractPdfText(data, (page, total) =>
            setSizesProgress(`Leser PDF side ${page} av ${total}…`)
          )
          if (!text.trim()) throw new Error('PDF-en inneholder ingen lesbar tekst (kanskje skannet?)')
          pdfTextCacheRef.current[oppskriftPdf.id] = text.slice(0, 50000)
        } finally {
          if (midlertidig) {
            // Feiler oppryddingen, blir kopien liggende til neste fullføring rydder
            // den — det skal ikke velte selve avlesningen.
            try { await slettArbeidskopi(midlertidig) } catch { /* ryddes senere */ }
          }
        }
      }
      setSizesProgress('Analyserer størrelser…')
      const text = pdfTextCacheRef.current[oppskriftPdf.id]
      const prompt =
        `Analyser dette symønsteret og finn alle tilgjengelige størrelser.\n` +
        `Svar BARE med en JSON-array av størrelser som strenger, f.eks: ["36","38","40","42"] eller ["XS","S","M","L","XL"].\n` +
        `Ingen annen tekst. Kun JSON-arrayen.`
      const raw = await apiClaude(prompt, text)
      const trimmed = raw.trim()
      const start = trimmed.indexOf('[')
      const end   = trimmed.lastIndexOf(']')
      if (start === -1 || end === -1) throw new Error(`Fant ingen størrelsesliste. Svar: ${trimmed.slice(0, 200)}`)
      const sizes: string[] = JSON.parse(trimmed.slice(start, end + 1))
      if (!Array.isArray(sizes) || sizes.length === 0) throw new Error('Ingen størrelser funnet')
      upd({ sizes })
    } catch (err) {
      setSizesError(`Kunne ikke lese størrelser: ${err instanceof Error ? err.message : 'Ukjent feil'}`)
    } finally {
      setSizesLoading(false)
      setSizesProgress('')
    }
  }

  function addManualSize() {
    const trimmed = manualSize.trim()
    if (!trimmed || form.sizes.includes(trimmed)) return
    upd({ sizes: [...form.sizes, trimmed] })
    setManualSize('')
  }

  function removeSize(sz: string) {
    upd({ sizes: form.sizes.filter(s => s !== sz) })
  }

  function savePdfDisplayName(id: string) {
    const name = editingPdfName.trim()
    upd({ pdfs: form.pdfs.map(p => p.id === id ? { ...p, displayName: name || undefined } : p) })
    setEditingPdfId(null)
  }

  const cover = form.images[0]
  const hasOppskriftPdf = form.pdfs.some(p => p.type === 'Oppskrift')

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#FAF7F4' }}>

      {/* Sticky sub-header */}
      <header className="border-b border-stone-200 bg-white/80 backdrop-blur-sm sticky z-10" style={{ top: '88px' }}>
        <div className="max-w-2xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-3">
          <button onClick={handleBack} aria-label="Tilbake"
            className="p-2 -ml-1 rounded-xl hover:bg-stone-100 transition-colors text-stone-500 flex-shrink-0">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="font-serif text-xl sm:text-2xl text-stone-800 flex-1 truncate">
            {form.name || <span className="text-stone-300 font-light italic">Ny oppskrift</span>}
          </h1>
          <div className="flex items-center gap-3 flex-shrink-0">
            {saveStatus === 'saving' && (
              <span className="text-xs text-stone-400 flex items-center gap-1.5"><Spinner /> Lagrer…</span>
            )}
            {saveStatus === 'saved' && (
              <span className="text-xs text-emerald-500 font-medium">Lagret ✓</span>
            )}
            {saveStatus === 'error' && (
              <span className="text-xs text-red-400">Feil ved lagring</span>
            )}
            {onDelete && (
              <button onClick={onDelete} className="text-sm text-stone-400 hover:text-red-500 transition-colors">
                Slett
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 pb-24">

        {/* ── 1. Forsidebilde ── */}
        <SectionHeading first>Forsidebilde</SectionHeading>
        <div className="space-y-3">
          {cover ? (
            <>
              <div className="flex gap-3">
                <div className="flex-1 min-w-0">
                  <div className="relative group rounded-2xl overflow-hidden bg-stone-100">
                    <img src={cover.url} alt="" className="w-full aspect-[5/4] object-cover"
                      style={{ objectPosition: `${form.focalX ?? 50}% ${form.focalY ?? 50}%` }} />
                    <button onClick={() => removeImage(cover.id)} aria-label="Fjern forsidebildet"
                      className="absolute top-3 right-3 p-2 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50">
                      <svg className="w-4 h-4 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                    <button onClick={() => setShowImgModal(true)} aria-label="Legg til bilde"
                      className="absolute bottom-3 right-3 p-2 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-stone-50">
                      <svg className="w-4 h-4 text-stone-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                      </svg>
                    </button>
                  </div>
                </div>
                {form.images.length > 1 && (
                  <div className="w-20 sm:w-24 flex-shrink-0 flex flex-col gap-2">
                    {form.images.slice(1).map(img => (
                      <div key={img.id} className="relative group aspect-square rounded-xl overflow-hidden bg-stone-100">
                        <img src={img.url} alt="" className="w-full h-full object-cover" />
                        <button onClick={() => removeImage(img.id)}
                          className="absolute top-1 right-1 p-1 bg-white/90 rounded-full shadow opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-50">
                          <svg className="w-2.5 h-2.5 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                    <button onClick={() => setShowImgModal(true)} aria-label="Legg til bilde"
                      className="aspect-square rounded-xl border-2 border-dashed border-stone-200 hover:border-stone-300 hover:bg-stone-50 transition-colors flex items-center justify-center text-stone-300 hover:text-stone-400">
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4v16m8-8H4" />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-4 flex-wrap">
                <button onClick={() => setShowFocalModal(true)}
                  className="flex items-center gap-1.5 text-xs text-stone-400 hover:text-stone-600 transition-colors">
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                      d="M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M12 3v3M12 18v3M3 12h3M18 12h3" />
                  </svg>
                  Velg fokuspunkt
                </button>
                {form.images.length > 1 && (
                  <button onClick={() => setShowGalleryPicker(true)}
                    className="flex items-center gap-1.5 text-xs text-stone-400 hover:text-stone-600 transition-colors">
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                        d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    Velg fra galleri
                  </button>
                )}
              </div>
            </>
          ) : (
            <button onClick={() => setShowImgModal(true)}
              className="w-full rounded-2xl bg-stone-100 hover:bg-stone-50 transition-colors flex flex-col items-center justify-center gap-3 text-stone-300 hover:text-stone-400"
              style={{ height: '300px' }}>
              <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="text-sm font-medium text-stone-400">Legg til bilde</span>
            </button>
          )}
        </div>

        {/* ── 2. Grunnfakta ── */}
        <SectionHeading>Grunnfakta</SectionHeading>
        <div className="space-y-5">
          <div>
            <label className={labelCls}>Navn</label>
            <input className={inputCls} value={form.name}
              onChange={e => upd({ name: e.target.value })}
              placeholder="Gi oppskriften et navn…" />
          </div>
          <div>
            <label className={labelCls}>Designer</label>
            <input className={inputCls} value={form.designer}
              onChange={e => upd({ designer: e.target.value })}
              placeholder="F.eks. Bebe et Bisou" />
          </div>
          <div>
            <label className={labelCls}>Kategori</label>
            <input className={inputCls} value={form.category}
              onChange={e => upd({ category: e.target.value })}
              list="detail-category-suggestions"
              placeholder="F.eks. Kjole" />
            <datalist id="detail-category-suggestions">
              {CATEGORY_SUGGESTIONS.map(s => <option key={s} value={s} />)}
            </datalist>
          </div>
          <div>
            <label className={labelCls}>Rangering</label>
            <div className="flex items-center gap-3">
              <StarRating rating={form.rating ?? 0} onRate={n => upd({ rating: n })} />
              {(form.rating ?? 0) > 0 && (
                <span className="text-sm text-stone-400">{form.rating}/5</span>
              )}
            </div>
          </div>
          <SyWishToggle recipeId={recipe.id} name={form.name} />
        </div>

        {/* ── 3. Størrelser ── */}
        <SectionHeading>Størrelser</SectionHeading>
        <div className="space-y-4">
          {form.sizes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {form.sizes.map(sz => (
                <span key={sz}
                  className="flex items-center gap-1.5 px-3 py-1 bg-stone-100 text-stone-700 text-sm rounded-full border border-stone-200">
                  {sz}
                  <button onClick={() => removeSize(sz)}
                    className="text-stone-400 hover:text-red-500 transition-colors leading-none">
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </span>
              ))}
            </div>
          )}

          {hasOppskriftPdf && (
            <button
              onClick={readSizesFromPdf}
              disabled={sizesLoading}
              className="flex items-center gap-2 px-4 py-2 bg-stone-800 text-white text-sm rounded-lg hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              {sizesLoading && <Spinner />}
              {sizesLoading ? (sizesProgress || 'Leser…') : 'Les størrelser fra PDF'}
            </button>
          )}
          {!hasOppskriftPdf && (
            <p className="text-xs text-stone-400 italic">
              Last opp en PDF av type «Oppskrift» for å bruke størrelsesleseren.
            </p>
          )}

          <div className="flex gap-2">
            <input
              className={`${inputCls} flex-1`}
              value={manualSize}
              onChange={e => setManualSize(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addManualSize()}
              placeholder="Legg til manuelt (f.eks. 38)" />
            <button
              onClick={addManualSize}
              disabled={!manualSize.trim()}
              className="px-4 py-2 border border-stone-200 bg-white text-sm text-stone-600 rounded-lg hover:bg-stone-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap">
              Legg til
            </button>
          </div>

          {sizesError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700">
              {sizesError}
            </div>
          )}
        </div>

        {/* ── 4. Anbefalt stoff ── */}
        <SectionHeading>Anbefalt stoff</SectionHeading>
        <textarea className={`${inputCls} resize-y`} style={{ minHeight: 100 }}
          value={form.recommendedFabrics}
          onChange={e => upd({ recommendedFabrics: e.target.value })}
          placeholder="Vevd bomull, jersey, lin…" />

        {/* ── 5. Annet utstyr ── */}
        <SectionHeading>Annet utstyr</SectionHeading>
        <textarea className={`${inputCls} resize-y`} style={{ minHeight: 100 }}
          value={form.otherEquipment}
          onChange={e => upd({ otherEquipment: e.target.value })}
          placeholder="Glidelås, knapper, strømpør…" />

        {/* ── 6. Notater ── */}
        <SectionHeading>Notater</SectionHeading>
        <textarea className={`${inputCls} resize-y`} style={{ minHeight: 140 }}
          value={form.notes}
          onChange={e => upd({ notes: e.target.value })}
          placeholder="Notater, erfaringer, tips…" />

        {/* ── 7. PDF-arkiv ── */}
        <SectionHeading>PDF-arkiv</SectionHeading>
        <div className="space-y-4">
          <div className="bg-stone-50 rounded-xl border border-stone-100 overflow-hidden">
            <div className="flex border-b border-stone-100">
              {(['file', 'link'] as const).map(t => (
                <button key={t} onClick={() => setPdfTab(t)}
                  className={`flex-1 py-3 text-sm font-medium transition-colors border-b-2 ${
                    pdfTab === t
                      ? 'text-stone-800 border-stone-800'
                      : 'text-stone-400 border-transparent hover:text-stone-600'
                  }`}>
                  {t === 'file' ? 'Last opp fil' : 'Lim inn lenke'}
                </button>
              ))}
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className={labelCls}>Navn</label>
                <input className={inputCls} value={pdfName}
                  onChange={e => setPdfName(e.target.value)}
                  placeholder="Navn på fil…" />
              </div>
              <div>
                <label className={labelCls}>Type</label>
                <div className="flex gap-2 flex-wrap">
                  {PDF_TYPES.map(t => (
                    <button key={t} onClick={() => setPdfType(t)}
                      className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${
                        pdfType === t
                          ? 'bg-stone-800 text-white border-stone-800'
                          : 'bg-white text-stone-600 border-stone-200 hover:border-stone-400'
                      }`}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              {pdfTab === 'file' ? (
                <>
                  <div
                    onClick={() => pdfFileInputRef.current?.click()}
                    className="border-2 border-dashed border-stone-200 rounded-xl p-6 text-center cursor-pointer hover:border-stone-300 hover:bg-white transition-colors">
                    {pdfFile ? (
                      <p className="text-sm text-stone-700 font-medium truncate">{pdfFile.name}</p>
                    ) : (
                      <>
                        <svg className="w-8 h-8 text-stone-300 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                        </svg>
                        <p className="text-sm text-stone-400">Trykk for å velge PDF</p>
                      </>
                    )}
                  </div>
                  <input ref={pdfFileInputRef} type="file" accept="application/pdf"
                    className="hidden"
                    onChange={e => setPdfFile(e.target.files?.[0] ?? null)} />
                  <button onClick={handlePdfUpload} disabled={!pdfFile || pdfUploading}
                    className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                    {pdfUploading && <Spinner />}
                    {pdfUploading ? 'Laster opp…' : 'Last opp'}
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <label className={labelCls}>URL</label>
                    <input className={inputCls} value={pdfUrl}
                      onChange={e => setPdfUrl(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addPdfLink()}
                      placeholder="https://…" />
                  </div>
                  <button onClick={addPdfLink} disabled={!pdfUrl.trim()}
                    className="w-full py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                    Legg til
                  </button>
                </>
              )}
            </div>
          </div>

          {form.pdfs.length > 0 ? (
            <ul className="divide-y divide-stone-100">
              {form.pdfs.map(pdf => {
                const typeVal = pdf.type ?? 'Annet'
                const label = pdf.displayName?.trim() || pdf.name
                const isEditing = editingPdfId === pdf.id
                return (
                  <li key={pdf.id} className="flex items-center justify-between py-3 gap-2">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 bg-red-50 rounded-lg flex items-center justify-center flex-shrink-0">
                        <svg className="w-5 h-5 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                          {isEditing ? (
                            <input
                              autoFocus
                              aria-label="Visningsnavn for PDF-en"
                              className="text-sm font-medium text-stone-700 border-b border-stone-300 bg-transparent outline-none min-w-0 flex-1"
                              value={editingPdfName}
                              onChange={e => setEditingPdfName(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') savePdfDisplayName(pdf.id)
                                if (e.key === 'Escape') setEditingPdfId(null)
                              }}
                              onBlur={() => savePdfDisplayName(pdf.id)}
                              placeholder={pdf.name}
                            />
                          ) : (
                            <>
                              <p className="text-sm font-medium text-stone-700 truncate">{label}</p>
                              <button
                                onClick={() => { setEditingPdfId(pdf.id); setEditingPdfName(pdf.displayName?.trim() ?? '') }}
                                className="p-0.5 text-stone-300 hover:text-stone-500 transition-colors flex-shrink-0"
                                title="Endre visningsnavn"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                    d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                </svg>
                              </button>
                            </>
                          )}
                          <Badge label={typeVal} cls={PDF_TYPE_STYLE[typeVal]} />
                        </div>
                        <div className="flex items-center gap-3 flex-wrap">
                          {pdf.storage === 'drive' ? (
                            pdf.type === 'Annet' ? (
                              <a href={pdf.driveLink ?? pdf.url} target="_blank" rel="noopener noreferrer"
                                className="text-xs text-sky-500 hover:underline">
                                Åpne i Drive ↗
                              </a>
                            ) : (
                              <>
                                <a
                                  href={pdf.driveFileId ? `https://drive.google.com/uc?export=download&id=${pdf.driveFileId}` : pdf.url}
                                  target="_blank" rel="noopener noreferrer"
                                  className="text-xs text-sky-500 hover:underline">
                                  {pdf.formatLabel ? `Last ned ${pdf.formatLabel}` : 'Last ned'} →
                                </a>
                                {pdf.driveLink && (
                                  <a href={pdf.driveLink} target="_blank" rel="noopener noreferrer"
                                    className="text-xs text-stone-400 hover:text-stone-600 hover:underline">
                                    Åpne i Drive ↗
                                  </a>
                                )}
                              </>
                            )
                          ) : pdf.source === 'upload' ? (
                            <>
                              <a href={pdf.url} target="_blank" rel="noopener noreferrer"
                                className="text-xs text-sky-500 hover:underline">
                                Åpne ↗
                              </a>
                              <button onClick={() => openPdfViewer(pdf)}
                                className="text-xs text-stone-500 hover:text-stone-700 transition-colors">
                                Åpne i leser
                              </button>
                            </>
                          ) : (
                            <a href={pdf.url} target="_blank" rel="noopener noreferrer"
                              className="text-xs text-sky-500 hover:underline">
                              Åpne ↗
                            </a>
                          )}
                          <select value={typeVal} aria-label={`Type for ${pdf.displayName?.trim() || pdf.name}`}
                            onChange={e => updatePdfType(pdf.id, e.target.value as PdfType)}
                            className="text-xs text-stone-400 bg-transparent border-none outline-none cursor-pointer hover:text-stone-600 transition-colors">
                            {PDF_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                    <button onClick={() => removePdf(pdf.id)} aria-label={`Fjern ${pdf.displayName?.trim() || pdf.name}`}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-stone-300 hover:text-red-400 transition-colors flex-shrink-0">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-center py-8 text-sm text-stone-300">Ingen PDF-er ennå</p>
          )}
        </div>

        {/* ── 8. Start prosjekt + Slett ── */}
        <div className="mt-16 pt-8 border-t border-stone-200 space-y-3">
          <StartProjectButton recipe={recipe} router={router} />
          {onDelete && (
            <button onClick={onDelete}
              className="flex items-center gap-2 px-4 py-2.5 text-sm text-red-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors border border-red-200 hover:border-red-300">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              Slett oppskrift
            </button>
          )}
        </div>
      </div>

      {showImgModal && (
        <ImageUploadModal onAdd={addImage} onClose={() => setShowImgModal(false)} />
      )}
      {showGalleryPicker && form.images.length > 1 && (
        <GalleryPickerModal
          images={form.images.slice(1)}
          onSelect={setCoverFromGallery}
          onClose={() => setShowGalleryPicker(false)}
        />
      )}
      {showFocalModal && cover && (
        <FocalPointModal
          imageUrl={cover.url}
          focalX={form.focalX ?? 50}
          focalY={form.focalY ?? 50}
          onSave={(x, y) => upd({ focalX: x, focalY: y })}
          onClose={() => setShowFocalModal(false)}
        />
      )}
      {toast && (
        <div className="fixed bottom-[calc(1.5rem+var(--bottombar-space,0px))] left-1/2 -translate-x-1/2 bg-red-600 text-white text-sm px-4 py-2 rounded-lg shadow-lg whitespace-nowrap z-50">
          {toast}
        </div>
      )}
      {showPdfViewer && (
        <RecipePdfViewerModal
          pdf={showPdfViewer}
          annotations={roAnnotations}
          onClose={() => window.history.back()}
        />
      )}
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────

type RecipeVisning = DetaljVisning

export default function RecipesPage() {
  const [recipes, setRecipes]               = useState<Recipe[]>([])
  const [loading, setLoading]               = useState(true)
  const [showDetail, setShowDetail]         = useState(false)
  const [currentRecipe, setCurrentRecipe]   = useState<Recipe | null>(null)
  const [showNewModal, setShowNewModal]     = useState(false)
  const [deleteId, setDeleteId]             = useState<string | null>(null)
  const [search, setSearch]                 = useState('')
  const [sortBy, setSortBy]                 = useState<'Manuell' | 'Nyeste' | 'Eldste' | 'Navn' | 'StjernerHøy' | 'StjernerLav'>('Manuell')
  const [orderSaving, setOrderSaving]       = useState(false)
  const [orderSaved, setOrderSaved]         = useState(false)
  const [minRating, setMinRating]           = useState(0)
  const [starDropdownOpen, setStarDropdownOpen] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState('')
  const starDropdownRef = useRef<HTMLDivElement>(null)
  const [catDropdownOpen, setCatDropdownOpen]   = useState(false)
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false)
  const catDropdownRef  = useRef<HTMLDivElement>(null)
  const sortDropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!starDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (starDropdownRef.current && !starDropdownRef.current.contains(e.target as Node)) {
        setStarDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [starDropdownOpen])

  useEffect(() => {
    if (!catDropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (catDropdownRef.current && !catDropdownRef.current.contains(e.target as Node)) {
        setCatDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [catDropdownOpen])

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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 5 } }),
  )

  const gjenopprettRef = useRef<(liste: Recipe[]) => void>(() => {})
  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('recipes').select('*').is('slettet_tid', null).order('created_at', { ascending: false })
      if (error) throw error
      const liste = (data as Recipe[]) || []
      setRecipes(liste)
      gjenopprettRef.current(liste)
    } catch (err) {
      console.error('Load error:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  const { push: pushVisning, replace: replaceVisning, closeToBase, hentGjenopprettet } = useHistoryVisning<RecipeVisning>(
    'recipe', { v: 'liste' },
    (visning, forrige) => {
      // PDF-leseren i en oppskrift åpnes og lukkes av RecipeDetail selv.
      if (visning.v === 'pdf') return
      if (visning.v === 'liste') { setShowDetail(false); setCurrentRecipe(null); setShowNewModal(false); load() }
      else if (visning.v === 'ny') { setShowNewModal(true); setShowDetail(false) }
      else {
        if (forrige.v === 'pdf' && forrige.id === visning.id) return
        const funnet = recipes.find(r => r.id === visning.id)
        setCurrentRecipe(funnet ?? null)
        setShowDetail(!!funnet)
        setShowNewModal(false)
      }
    },
    { gjenopprett: true },
  )

  useEffect(() => { load() }, [load])

  // Åpne oppskrift viderekoblet fra en annen side (f.eks. "Velg oppskrift"-koblingen på
  // et stoff i Lager) — samme mønster som openProjectId i projects/page.tsx, inkludert
  // grunnen til at det er en EGEN effekt og ikke inni load(): den må kalle pushVisning,
  // som selv ikke kan deklareres før load (onNavigate-callbacken over trenger load).
  useEffect(() => {
    const openId = typeof window !== 'undefined' ? sessionStorage.getItem('openRecipeId') : null
    if (!openId) return
    const r = recipes.find(x => x.id === openId)
    if (!r) return
    sessionStorage.removeItem('openRecipeId')
    setCurrentRecipe(r)
    setShowDetail(true)
    // Erstatter listesteget, så Tilbake går til siden jeg kom fra.
    replaceVisning({ v: 'item', id: r.id })
  }, [recipes, replaceVisning])

  // Tilbake til siden med sveip/Tilbake: det som var åpent, når lista er lastet (load kaller
  // denne etter første henting).
  useEffect(() => {
    gjenopprettRef.current = liste => {
      const lagret = hentGjenopprettet()
      if (!lagret) return
      const harOverlevering = !!(sessionStorage.getItem('openRecipeId'))
      const id = gjenopprettVisning(lagret, x => liste.some(r => r.id === x), harOverlevering)
      const r = id ? liste.find(x => x.id === id) : undefined
      if (r) {
        setCurrentRecipe(r)
        setShowDetail(true)
      } else if (!harOverlevering) replaceVisning({ v: 'liste' })
    }
  })

  async function createRecipe(data: RecipeData) {
    const existingOrders = recipes.map(r => r.data.sortOrder).filter((o): o is number => o !== undefined)
    const sortOrder = existingOrders.length > 0 ? Math.min(...existingOrders) - 1000 : 1000
    const { data: rows, error } = await supabase.from('recipes').insert({ data: { ...data, sortOrder } }).select()
    if (error) throw error
    const recipe = (rows as Recipe[])?.[0]
    if (recipe) {
      setRecipes(prev => [recipe, ...prev])
      setCurrentRecipe(recipe)
      setShowNewModal(false)
      setShowDetail(true)
      replaceVisning({ v: 'item', id: recipe.id })
    }
  }

  async function deleteRecipe(id: string) {
    try { await moveToTrash('recipes', id) } catch (err) { window.alert(err instanceof Error ? err.message : 'Klarte ikke slette'); return }
    await load()
    setDeleteId(null)
    setShowDetail(false)
    setCurrentRecipe(null)
    replaceVisning({ v: 'liste' })
  }

  function openEdit(r: Recipe) { setCurrentRecipe(r); setShowDetail(true); pushVisning({ v: 'item', id: r.id }) }
  function openNew()           { setShowNewModal(true); pushVisning({ v: 'ny' }) }
  const handleBack = closeToBase

  const allCategories = Array.from(
    new Set(recipes.map(r => r.data.category).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'nb'))

  const filtered = recipes.filter(r => {
    const q = search.trim().toLowerCase()
    const matchesSearch = !q
      || r.data.name.toLowerCase().includes(q)
      || r.data.designer.toLowerCase().includes(q)
      || r.data.category.toLowerCase().includes(q)
      || r.data.sizes.some(sz => sz.toLowerCase().includes(q))
    const matchesRating = minRating === 0 || (r.data.rating ?? 0) >= minRating
    const matchesCategory = !categoryFilter || r.data.category.toLowerCase() === categoryFilter.toLowerCase()
    return matchesSearch && matchesRating && matchesCategory
  })

  const sortedFiltered = [...filtered].sort((a, b) => {
    if (sortBy === 'Nyeste') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    if (sortBy === 'Eldste') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    if (sortBy === 'Navn') return a.data.name.localeCompare(b.data.name, 'nb')
    if (sortBy === 'StjernerHøy') return (b.data.rating ?? 0) - (a.data.rating ?? 0)
    if (sortBy === 'StjernerLav') return (a.data.rating ?? 0) - (b.data.rating ?? 0)
    const aO = a.data.sortOrder ?? Infinity
    const bO = b.data.sortOrder ?? Infinity
    if (aO !== bO) return aO - bO
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  })

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIdx = sortedFiltered.findIndex(r => r.id === active.id)
    const newIdx = sortedFiltered.findIndex(r => r.id === over.id)
    const newOrder = arrayMove(sortedFiltered, oldIdx, newIdx)

    const updatedMap = new Map<string, number>()
    newOrder.forEach((r, i) => updatedMap.set(r.id, (i + 1) * 1000))

    const newRecipes = recipes.map(r => {
      const order = updatedMap.get(r.id)
      return order !== undefined ? { ...r, data: { ...r.data, sortOrder: order } } : r
    })

    setRecipes(newRecipes)
    setOrderSaving(true)
    try {
      await Promise.all(
        Array.from(updatedMap.keys()).map(id => {
          const r = newRecipes.find(x => x.id === id)!
          return supabase.from('recipes').update({ data: r.data }).eq('id', id)
        })
      )
      setOrderSaved(true)
      setTimeout(() => setOrderSaved(false), 2000)
    } catch { /* silent */ }
    finally { setOrderSaving(false) }
  }

  if (showDetail && currentRecipe) {
    return (
      <>
        <RecipeDetail
          recipe={currentRecipe}
          onBack={handleBack}
          onSaved={load}
          onDelete={() => setDeleteId(currentRecipe.id)}
          onPdfOpened={pdfId => pushVisning({ v: 'pdf', id: currentRecipe.id, pdfId, over: 'item' })}
        />
        {deleteId && (
          <DeleteDialog
            onConfirm={() => deleteRecipe(deleteId)}
            onCancel={() => setDeleteId(null)}
          />
        )}
      </>
    )
  }

  return (
    <>
      {/* Search + filter icons */}
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 space-y-3 overflow-hidden">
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
            placeholder="Søk på navn eller designer…"
            className="w-full min-w-0 pl-9 pr-4 py-2 border border-stone-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-stone-300 shadow-sm"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Star filter dropdown */}
          <div className="relative" ref={starDropdownRef}>
            <button
              onClick={() => setStarDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border text-sm transition-colors ${
                minRating > 0
                  ? 'bg-amber-50 text-amber-700 border-amber-300 font-medium'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-amber-200 hover:text-amber-500'
              }`}
              aria-label="Filtrer på stjernerangering"
              title="Stjerner"
            >
              <span className="text-sm leading-none">★</span>
              {minRating > 0 && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-400 rounded-full" />
              )}
            </button>
            {starDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-30 min-w-[160px] py-1">
                {([
                  { label: 'Alle', value: 0 },
                  { label: 'Minst 1 ★', value: 1 },
                  { label: 'Minst 2 ★★', value: 2 },
                  { label: 'Minst 3 ★★★', value: 3 },
                  { label: 'Minst 4 ★★★★', value: 4 },
                  { label: 'Minst 5 ★★★★★', value: 5 },
                ] as { label: string; value: number }[]).map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => { setMinRating(opt.value); setStarDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-amber-50 hover:text-amber-700 ${
                      minRating === opt.value ? 'text-amber-700 font-medium bg-amber-50' : 'text-stone-600'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Category filter icon */}
          <div className="relative" ref={catDropdownRef}>
            <button
              onClick={() => setCatDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                categoryFilter
                  ? 'bg-[#F5EFE6] text-[#8B6340] border-[#D4A574]'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Filtrer kategori"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              {categoryFilter && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-[#C9A57A] rounded-full" />
              )}
            </button>
            {catDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-30 min-w-[160px] py-1">
                <button
                  onClick={() => { setCategoryFilter(''); setCatDropdownOpen(false) }}
                  className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${!categoryFilter ? 'text-stone-800 font-medium' : 'text-stone-600'}`}
                >
                  Alle kategorier
                </button>
                {allCategories.map(cat => (
                  <button
                    key={cat}
                    onClick={() => { setCategoryFilter(cat); setCatDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${categoryFilter === cat ? 'text-[#8B6340] font-medium bg-[#F5EFE6]' : 'text-stone-600'}`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Sort icon */}
          <div className="relative" ref={sortDropdownRef}>
            <button
              onClick={() => setSortDropdownOpen(o => !o)}
              className={`relative w-9 h-9 flex items-center justify-center rounded-xl border transition-colors ${
                sortBy !== 'Manuell'
                  ? 'bg-stone-100 text-stone-800 border-stone-300'
                  : 'bg-white text-stone-500 border-stone-200 hover:border-stone-400'
              }`}
              title="Sortering"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M3 7h18M6 12h12M9 17h6" />
              </svg>
              {sortBy !== 'Manuell' && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-stone-600 rounded-full" />
              )}
            </button>
            {sortDropdownOpen && (
              <div className="absolute top-full left-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-lg z-30 min-w-[210px] py-1">
                {([
                  ['Manuell', 'Manuell (min rekkefølge)'],
                  ['Nyeste', 'Nyeste først'],
                  ['Eldste', 'Eldste først'],
                  ['Navn', 'Navn A–Å'],
                  ['StjernerHøy', 'Stjerner: høyest først'],
                  ['StjernerLav', 'Stjerner: lavest først'],
                ] as [typeof sortBy, string][]).map(([v, label]) => (
                  <button
                    key={v}
                    onClick={() => { setSortBy(v); setSortDropdownOpen(false) }}
                    className={`w-full text-left px-4 py-2 text-sm transition-colors hover:bg-stone-50 ${sortBy === v ? 'text-stone-800 font-medium bg-stone-50' : 'text-stone-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {orderSaving && <span className="text-xs text-stone-400 ml-1">Lagrer…</span>}
          {!orderSaving && orderSaved && <span className="text-xs text-emerald-500 font-medium ml-1">Lagret ✓</span>}
          {/* The pattern generator. Was a second round button by the + in the corner. */}
          <Link
            href="/dashboard/oppskrifter/ny"
            className="ml-auto px-3 h-9 text-sm rounded-xl border border-stone-200 bg-white text-stone-600 hover:border-stone-400 transition-colors flex items-center gap-1.5"
          >
            <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            Lag ny oppskrift
          </Link>
        </div>
      </div>

      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 pb-24 overflow-x-hidden">
        {loading ? (
          <div className="flex justify-center py-32">
            <div className="w-8 h-8 border-2 border-stone-300 border-t-stone-700 rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-28">
            <svg className="w-14 h-14 text-stone-200 mx-auto mb-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
            </svg>
            <p className="font-serif text-2xl text-stone-400 font-light">
              {recipes.length === 0 ? 'Ingen oppskrifter ennå' : 'Ingen treff'}
            </p>
            {recipes.length === 0 && (
              <>
                <p className="text-sm text-stone-400 mt-2">Last opp din første!</p>
                <button onClick={() => openNew()}
                  className="mt-5 px-6 py-2.5 bg-stone-800 text-white text-sm rounded-xl hover:bg-stone-700 transition-colors font-medium">
                  Legg til oppskrift
                </button>
              </>
            )}
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={sortedFiltered.map(r => r.id)} strategy={rectSortingStrategy}>
              <div className="w-full grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 gap-5 overflow-hidden">
                {sortedFiltered.map(r => (
                  <SortableRecipeCard key={r.id} recipe={r}
                    onEdit={() => openEdit(r)}
                    onDelete={() => setDeleteId(r.id)}
                    isDragMode={sortBy === 'Manuell'}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {showNewModal && (
        <NewRecipeModal
          onCreate={createRecipe}
          onClose={closeToBase}
        />
      )}

      {deleteId && !showDetail && (
        <DeleteDialog
          onConfirm={() => deleteRecipe(deleteId)}
          onCancel={() => setDeleteId(null)}
        />
      )}

      {/* FAB */}
      <button
        onClick={() => openNew()}
        className="fixed bottom-[calc(1.5rem+var(--bottombar-space,0px))] right-6 w-14 h-14 bg-[#C9A57A] text-white rounded-full shadow-lg hover:bg-[#b8925f] transition-all flex items-center justify-center cursor-pointer z-30"
        aria-label="Ny oppskrift"
      >
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
      </button>
    </>
  )
}
