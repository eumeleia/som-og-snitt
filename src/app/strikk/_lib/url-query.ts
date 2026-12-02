// View state kept in the address (tab, search), so «back» from a recipe returns to the same
// tab and search instead of an empty form. replaceState: changing a field adds no history
// entry. Next's router follows replaceState (docs: linking-and-navigating, «Using the native
// History API»).

export function readQuery(): URLSearchParams {
  return new URLSearchParams(window.location.search)
}

// null or '' removes the parameter.
export function writeQuery(patch: Record<string, string | null>) {
  const q = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === '') q.delete(key)
    else q.set(key, value)
  }
  const s = q.toString()
  const next = window.location.pathname + (s ? `?${s}` : '')
  if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, '', next)
}
