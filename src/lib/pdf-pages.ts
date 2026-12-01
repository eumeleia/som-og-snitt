// A bookmark is set on purpose, the last-read page automatically, so the bookmark wins.
export function pdfStartPage(
  bookmarks: Record<string, number> | undefined,
  lastPages: Record<string, number> | undefined,
  pdfId: string,
): number {
  return bookmarks?.[pdfId] ?? lastPages?.[pdfId] ?? 1
}

// Returns the same object when the page is unchanged, so a form holding it stays equal
// to what was saved and no save is scheduled.
export function withLastPage(
  lastPages: Record<string, number> | undefined,
  pdfId: string,
  page: number,
): Record<string, number> | undefined {
  if (lastPages?.[pdfId] === page) return lastPages
  return { ...(lastPages ?? {}), [pdfId]: page }
}
