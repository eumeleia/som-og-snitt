import type { Viewport } from 'next'
import ProjectView from '../../_components/ProjectView'

// viewport-fit=cover, samme som prototypen hadde: env(safe-area-inset-*) blir ikke null,
// så verktøyknappene og tellerbaren kan stå like over hjem-indikatoren.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

// No paths at build time: each project page is made static the first time it is visited
// (node_modules/next/dist/docs/01-app/03-api-reference/04-functions/generate-static-params.md),
// so it is served from the cache instead of rendered per request. ProjectView reads
// ?view=pdf from the address itself.
export function generateStaticParams() {
  return []
}

export default async function StrikkProjectPage({ params }: PageProps<'/strikk/prosjekt/[id]'>) {
  const { id } = await params
  return <ProjectView id={id} />
}
