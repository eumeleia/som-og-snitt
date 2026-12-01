// Loading the stash in the browser with the newest columns the database has: migration 028
// (dye_lot) may not be run yet.
import { supabase } from '@/lib/supabase'
import { MISSING_COLUMN, STASH_SELECTS, type StashRow } from './stash'

// projectId: only rows with a share in that project, each with all its shares.
export async function fetchStash(where: { projectId?: string } = {}): Promise<{ data: StashRow[] | null; error: string | null }> {
  let ids: string[] | null = null
  if (where.projectId) {
    const res = await supabase.from('strikk_yarn_stash_project').select('stash_id').eq('project_id', where.projectId)
    if (res.error) return { data: null, error: res.error.message }
    ids = (res.data ?? []).map(r => r.stash_id as string)
    if (ids.length === 0) return { data: [], error: null }
  }
  let last: string | null = null
  for (const select of STASH_SELECTS) {
    let q = supabase.from('strikk_yarn_stash').select(select)
    if (ids) q = q.in('id', ids)
    const res = await q.order('created_at')
    if (!res.error) return { data: (res.data ?? []) as unknown as StashRow[], error: null }
    last = res.error.message
    if (res.error.code !== MISSING_COLUMN) break
  }
  return { data: null, error: last }
}
