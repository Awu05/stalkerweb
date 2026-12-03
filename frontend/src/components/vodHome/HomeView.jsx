import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Film, Loader2 } from 'lucide-react'
import { getVodHome, searchVodHome } from '@/stalkerApi'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import HomeRow from './HomeRow'
import HomeTile from './HomeTile'

const RESULT_GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 gap-4 sm:gap-5 md:gap-6'

function HomeLoading() {
  return (
    <div className="flex flex-col gap-6" aria-label="Loading Home">
      {[0, 1, 2].map((i) => (
        <div key={i}>
          <Skeleton className="h-4 w-40 mb-3 rounded-full" />
          <div className="flex gap-3 overflow-hidden">
            {Array.from({ length: 6 }).map((_, j) => (
              <Skeleton key={j} className="w-[150px] shrink-0 aspect-[2/3]" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * VOD Home: the viewer's rows, loaded one by one, and a Home search. A title
 * opens by its player link when it carries one (Continue Watching), as a
 * normal VOD title otherwise. My List's "See all" opens the page's My List
 * view, passed in whole (renderMyList) so this file needn't know the page's
 * components — and VodPage, which renders this, isn't imported back.
 */
export default function HomeView({ search = '', onOpenItem, onOpenHistory, onDownload, hasMyList, renderMyList }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [view, setView] = useState('rows')
  const [results, setResults] = useState(null)
  const [searchFailed, setSearchFailed] = useState(false)
  const [searchAttempt, setSearchAttempt] = useState(0)

  const loadRows = useCallback(() => {
    setLoading(true)
    setError('')
    getVodHome()
      .then((r) => { setRows((r.rows || []).filter((row) => row.id !== 'recentlyWatched')); setLoading(false) })
      .catch(() => { setError("Couldn't load Home."); setLoading(false) })
  }, [])

  // A viewer switch loads their rows; the page remounts after the player.
  useEffect(() => { loadRows() }, [loadRows])

  const q = search.trim()
  useEffect(() => {
    setResults(null)
    setSearchFailed(false)
    if (q.length < 2) return
    let alive = true
    setView('rows')
    const timer = setTimeout(() => {
      searchVodHome(q)
        .then((r) => { if (alive) setResults(r.items || []) })
        .catch(() => { if (alive) setSearchFailed(true) })
    }, 300)
    return () => { alive = false; clearTimeout(timer) }
  }, [q, searchAttempt])

  return (
    <div className="flex-1 overflow-y-auto p-4">
      {q.length >= 2 ? (
        <div aria-label={`Search results for ${q}`}>
          {searchFailed ? (
            <div className="flex flex-col items-center gap-3 py-16 text-[var(--color-muted)]">
              <p role="status" className="text-sm">Couldn&apos;t search Home.</p>
              <Button variant="outline" size="sm" onClick={() => setSearchAttempt((n) => n + 1)}>Retry</Button>
            </div>
          ) : !results && (
            <div className="flex items-center justify-center py-16">
              <Loader2 size={24} className="animate-spin text-[var(--color-primary-light)]" />
            </div>
          )}
          {results?.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-[var(--color-muted)]">
              <Film size={32} className="opacity-20" />
              <p className="text-sm">No titles match.</p>
            </div>
          )}
          {results?.length > 0 && (
            <div className={RESULT_GRID}>
              {results.map((item) => (
                <HomeTile
                  key={item.key || `${item.type}:${item.id}`}
                  item={item}
                  onOpenItem={onOpenItem}
                  onOpenHistory={onOpenHistory}
                  onDownload={onDownload}
                />
              ))}
            </div>
          )}
        </div>
      ) : view === 'mylist' ? (
        <div>
          <div className="flex items-center gap-2 mb-4">
            <button
              type="button"
              onClick={() => setView('rows')}
              className="flex items-center gap-1 text-sm text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors"
            >
              <ArrowLeft size={16} /> Home
            </button>
            <span className="text-[var(--color-muted)]">/</span>
            <h1 className="text-sm font-semibold text-[var(--color-text)]">My List</h1>
          </div>
          {renderMyList?.()}
        </div>
      ) : loading ? (
        <HomeLoading />
      ) : error ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-[var(--color-muted)]">
          <p className="text-sm">{error}</p>
          <Button variant="outline" size="sm" onClick={loadRows}>Retry</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {rows.map((row) => (
            <HomeRow
              key={row.id}
              id={row.id}
              title={row.title}
              onOpenItem={onOpenItem}
              onOpenHistory={onOpenHistory}
              onDownload={onDownload}
              onSeeAll={row.id === 'mylist' ? () => setView('mylist') : undefined}
              showWhenEmpty={row.id === 'mylist' && hasMyList}
            />
          ))}
        </div>
      )}
    </div>
  )
}
