import type { Metadata, Viewport } from 'next'
import { Cormorant_Garamond, Lato } from 'next/font/google'
import { Polyfills } from '@/components/Polyfills'
import { ServiceWorker } from '@/components/ServiceWorker'
import { OfflineSync } from '@/components/OfflineSync'
import { modeBootScript } from '@/lib/mode-core'
import './globals.css'

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-cormorant',
})

const lato = Lato({
  subsets: ['latin'],
  weight: ['300', '400', '700'],
  variable: '--font-lato',
})

export const metadata: Metadata = {
  title: 'Søm & Snitt',
  description: 'Din personlige sydagbok',
}

// viewport-fit=cover so env(safe-area-inset-bottom) is non-zero on iPhone and the
// mobile bottom bar can sit above the home indicator.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-mode is set by the boot script before React hydrates.
    <html lang="no" className={`${cormorant.variable} ${lato.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: modeBootScript() }} />
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/icon-180.png" />
        <meta name="theme-color" content="#FAF7F4" />
      </head>
      <body className="min-h-full antialiased">
        <Polyfills />
        <ServiceWorker />
        <OfflineSync />
        {children}
      </body>
    </html>
  )
}
