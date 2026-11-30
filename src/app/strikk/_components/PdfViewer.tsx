'use client'

// PDF view for Strikk without the drawing layer (that is PdfPages). All pages stacked at
// full width; rendering, including the sharp re-render after a pinch-zoom, is in
// usePdfRendering.

import { memo, useCallback, useEffect, useRef } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { placeAt } from './readingPosition'
import { usePdfRendering } from './usePdfRendering'

const TAG = '[strikk] render'

export interface PageSize {
  width: number
  height: number
}

export async function openPdf(data: Uint8Array): Promise<{ doc: PDFDocumentProxy; sizes: PageSize[] }> {
  await import('@/lib/readable-stream-async-iterator-polyfill')
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url
  ).href
  const doc = await pdfjs.getDocument({ data }).promise
  const sizes: PageSize[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
    sizes.push({ width: vp.width, height: vp.height })
  }
  return { doc, sizes }
}

const Page = memo(function Page({ num, size, register }: {
  num: number
  size: PageSize
  register: (num: number, el: HTMLDivElement | null) => void
}) {
  return (
    <div
      ref={el => register(num, el)}
      data-page={num}
      className="relative w-full bg-white"
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
    >
      <div data-canvas-slot className="absolute inset-0" />
    </div>
  )
})

// initialOffset is how far down initialPage to start, 0–1. Pages are laid out at their
// full height before they are rendered, so the place is right before any page is drawn.
export default function PdfViewer({ doc, sizes, initialPage, initialOffset = 0, onPlaced }: {
  doc: PDFDocumentProxy
  sizes: PageSize[]
  initialPage?: number
  initialOffset?: number
  onPlaced?: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pageEls = useRef(new Map<number, HTMLDivElement>())

  // Scrolls the nearest scroll container, so it works full screen and inside a panel.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const el = initialPage ? pageEls.current.get(Math.min(initialPage, sizes.length)) : null
      if (el && (initialPage! > 1 || initialOffset > 0)) placeAt(el, initialOffset)
      onPlaced?.()
    })
    return () => cancelAnimationFrame(raf)
    // Placed once per document; a later change of the props must not jump the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc])

  const register = useCallback((num: number, el: HTMLDivElement | null) => {
    if (el) pageEls.current.set(num, el)
    else pageEls.current.delete(num)
  }, [])

  usePdfRendering(doc, sizes, pageEls, containerRef, TAG)

  return (
    <div
      ref={containerRef}
      className="flex flex-col gap-1.5"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {sizes.map((size, i) => (
        <Page key={i + 1} num={i + 1} size={size} register={register} />
      ))}
    </div>
  )
}
