import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getVodMetaMissed, resolveVodMeta } from '@/stalkerApi'

const tmdbSearch = (t) => `https://www.themoviedb.org/search/${t.kind === 'series' ? 'tv' : 'movie'}?query=${encodeURIComponent(t.name)}`

// One not-found title: a link to search it on TMDB, and a box to paste what was
// found (a TMDB or AniList link, a TMDB id, or a better title to search for).
function Row({ title, onFound }) {
  const [input, setInput] = useState(title.hint?.query ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function save() {
    if (!input.trim() || busy) return
    setBusy(true)
    setMessage('')
    try {
      const r = await resolveVodMeta(title.key, input)
      if (r.found) onFound(title.key)
      else setMessage('Saved, but still not found. It will use this on the next pass.')
    } catch (e) {
      setMessage(e.message || 'That did not work')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-1.5 border-b border-[var(--color-border)] py-3 last:border-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium text-[var(--color-text)]">
          {title.name}{title.year ? ` (${title.year})` : ''}
        </span>
        <a href={tmdbSearch(title)} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 text-xs text-[var(--color-primary-light)] hover:underline">
          Search TMDB <ExternalLink size={11} />
        </a>
      </div>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') save() }}
          placeholder="TMDB or AniList link, TMDB id, or another title"
          aria-label={`TMDB entry for ${title.name}`}
          className="min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-1.5 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary-light)]"
        />
        <Button type="button" variant="outline" onClick={save} disabled={busy || !input.trim()}>{busy ? 'Looking…' : 'Save & look up'}</Button>
      </div>
      {message && <p className="text-xs text-[var(--color-muted)]">{message}</p>}
    </li>
  )
}

/** Settings → Title details → View not found: the titles nothing knew, each fixable by hand. onChanged: one was found, so the counts behind this are out of date. */
export default function MetaMissedDialog({ onClose, onChanged = () => {} }) {
  const [titles, setTitles] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')

  useEffect(() => {
    getVodMetaMissed().then((r) => setTitles(r.titles)).catch((e) => setError(e.message || 'Could not load the list'))
  }, [])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (titles ?? []).filter((t) => !q || t.name.toLowerCase().includes(q))
  }, [titles, query])
  const LIMIT = 100

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Titles not found" className="modal-panel mx-4 flex max-h-[85vh] w-full max-w-2xl flex-col rounded-[var(--radius-lg)] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-text)]">Titles not found</h2>
            <p className="text-xs text-[var(--color-muted)]">
              Find one on TMDB and paste its link (or its id, or a better title) to look it up now. If it still isn't found, what you entered is used on the next pass.
            </p>
          </div>
          <button aria-label="Close" onClick={onClose} className="shrink-0 rounded p-1 text-[var(--color-muted)] transition-colors hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]">
            <X size={16} />
          </button>
        </div>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter titles"
          aria-label="Filter titles"
          className="mb-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-2)] px-3 py-1.5 text-sm text-[var(--color-text)] outline-none focus:border-[var(--color-primary-light)]"
        />
        {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
        {!titles && !error && <p className="text-sm text-[var(--color-muted)]">Loading…</p>}
        {titles && (
          <>
            <p className="mb-1 text-xs text-[var(--color-muted)]">{titles.length.toLocaleString('en-US')} not found{shown.length !== titles.length ? ` · ${shown.length.toLocaleString('en-US')} match` : ''}</p>
            <ul className="min-h-0 flex-1 overflow-y-auto">
              {shown.slice(0, LIMIT).map((t) => (
                <Row key={t.key} title={t} onFound={(key) => { setTitles((all) => all.filter((x) => x.key !== key)); onChanged() }} />
              ))}
            </ul>
            {shown.length > LIMIT && <p className="pt-2 text-xs text-[var(--color-muted)]">Showing the first {LIMIT}. Filter to narrow the list.</p>}
            {titles.length === 0 && <p className="text-sm text-[var(--color-text)]">Nothing is left that wasn't found.</p>}
          </>
        )}
      </div>
    </div>
  )
}
