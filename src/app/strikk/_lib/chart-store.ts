// Charts (strikk_chart) and chart links (strikk_project.chart_links) in the database. Until
// migration 040 has run both are missing, and every function here says so instead of failing.
import type { SupabaseClient } from '@supabase/supabase-js'
import { CHART_SELECT, chartSchemaMissing, sortCharts, type ChartFrame } from './charts'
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

// The recipe's charts, or null before migration 040.
export async function loadCharts(db: SupabaseClient, oppskriftId: string): Promise<ChartFrame[] | null> {
  const r = await db.from('strikk_chart').select(CHART_SELECT).eq('oppskrift_id', oppskriftId)
  if (chartSchemaMissing(r.error)) return null
  if (r.error) throw new Error(r.error.message)
  return sortCharts((r.data ?? []) as ChartFrame[])
}
