// Charts (strikk_chart) and chart links (strikk_project.chart_links) in the database. Until
// migration 040 has run both are missing, and every function here says so instead of failing.
import type { SupabaseClient } from '@supabase/supabase-js'
import { chartFromRow, chartSchemaMissing, sortCharts, type ChartFrame } from './charts'
import type { ChartLink } from './markup-ops'

// Whether migration 040 has run: the column, like counterTablesExist checks the tables.
export async function chartLinksExist(db: SupabaseClient): Promise<boolean> {
  const r = await db.from('strikk_project').select('chart_links').limit(1)
  if (chartSchemaMissing(r.error)) return false
  if (r.error) throw new Error(r.error.message)
  return true
}

// The project's links, or null before migration 040.
export async function loadChartLinks(db: SupabaseClient, projectId: string): Promise<ChartLink[] | null> {
  const r = await db.from('strikk_project').select('chart_links').eq('id', projectId).maybeSingle()
  if (chartSchemaMissing(r.error)) return null
  if (r.error) throw new Error(r.error.message)
  return Array.isArray(r.data?.chart_links) ? r.data.chart_links as ChartLink[] : []
}

// The recipe's charts, or null before migration 040. All columns, so the same query works
// before and after migration 041 (quad).
export async function loadCharts(db: SupabaseClient, oppskriftId: string): Promise<ChartFrame[] | null> {
  const r = await db.from('strikk_chart').select('*').eq('oppskrift_id', oppskriftId)
  if (chartSchemaMissing(r.error)) return null
  if (r.error) throw new Error(r.error.message)
  return sortCharts(((r.data ?? []) as Record<string, unknown>[]).map(chartFromRow))
}

// Whether migration 041 has run.
export async function chartQuadExists(db: SupabaseClient): Promise<boolean> {
  const r = await db.from('strikk_chart').select('quad').limit(1)
  if (chartSchemaMissing(r.error)) return false
  if (r.error) throw new Error(r.error.message)
  return true
}

// Whether migration 042 has run (source, review, note).
export async function chartSourceExists(db: SupabaseClient): Promise<boolean> {
  const r = await db.from('strikk_chart').select('source').limit(1)
  if (chartSchemaMissing(r.error)) return false
  if (r.error) throw new Error(r.error.message)
  return true
}

// Whether migration 043 has run (kind: the symbol key).
export async function chartKindExists(db: SupabaseClient): Promise<boolean> {
  const r = await db.from('strikk_chart').select('kind').limit(1)
  if (chartSchemaMissing(r.error)) return false
  if (r.error) throw new Error(r.error.message)
  return true
}
