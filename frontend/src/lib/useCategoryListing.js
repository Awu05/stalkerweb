import { useEffect, useState } from 'react'
import { getVodListing } from '../stalkerApi'

const POLL_MS = 1200
// The category being read again behind its saved list (the page's "Updating…"):
// asked about this often, and read again from the start once it's done.
const UPDATE_MS = 10_000
const EMPTY = { items: [], loaded: 0, total: 0, complete: false, partial: false, error: '', refreshing: false }

// A VOD category's whole listing, for the filters: the server reads it page by
// page (paced, cached for an hour), and this asks for what's new every second
// or so until it's complete. Off (`enabled` false) it holds nothing.
export function useCategoryListing(type, categoryId, enabled, metadataRevision) {
  const scope = enabled && categoryId ? JSON.stringify([type, categoryId]) : null
  const [state, setState] = useState(EMPTY)

  useEffect(() => {
    if (!scope) {
      setState(EMPTY)
      return
    }
    let cancelled = false
    let timer = null
    let items = []
    let wasRefreshing = false
    const poll = async () => {
      try {
        const r = await getVodListing({ type, category: categoryId, from: items.length })
        if (cancelled) return
        // Its update ended: read it again from the start, for the new titles.
        if (wasRefreshing && !r.refreshing) {
          wasRefreshing = false
          items = []
          timer = setTimeout(poll, 0)
          return
        }
        items = items.concat(r.items ?? [])
        wasRefreshing = !!r.refreshing
        // r.error: the category couldn't be read — said once, not polled for.
        setState({ scope, items, loaded: r.loaded, total: r.total, complete: !!r.complete, partial: !!r.partial, error: r.error ?? '', refreshing: !!r.refreshing })
        if (!r.complete) timer = setTimeout(poll, POLL_MS)
        else if (r.refreshing) timer = setTimeout(poll, UPDATE_MS)
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...(s.scope === scope ? s : EMPTY), scope, error: e.message }))
      }
    }
    poll()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [type, categoryId, scope, metadataRevision])

  return state.scope === scope ? state : EMPTY
}
