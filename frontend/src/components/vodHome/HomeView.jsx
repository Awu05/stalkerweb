import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Film, Loader2 } from 'lucide-react'
import { getVodHome, getVodHomeRow, searchVodHome } from '@/stalkerApi'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import HomeRow from './HomeRow'
import HomeTile from './HomeTile'

const RESULT_GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 gap-4 sm:gap-5 md:gap-6'
const tileKey = (item) => item.key || `${item.type}:${item.id}`

function HomeGrid({ items, ...tileActions }) {
  return (
    <div className={RESULT_GRID}>
      {items.map((item) => <HomeTile key={tileKey(item)} item={item} {...tileActions} />)}
    </div>
  )
}

function HomeCategory({ id, scrollRef, ...tileActions }) {
  const [request, setRequest] = useState({ page: 1 })
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState({ items: [], nextPage: null })
  const [status, setStatus] = useState('loading')

  useEffect(() => {
    let alive = true
    setStatus('loading')
    getVodHomeRow(id, request.page, request.cursor)
      .then(({ items = [], nextPage = null, cursor, restarted }) => {
        if (!alive) return
        if (restarted) scrollRef.current.scrollTop = 0
        setResult((previous) => {
          const titles = new Map((restarted ? [] : previous.items).map((item) => [tileKey(item), item]))
          for (const item of items) titles.set(tileKey(item), item)
          return { items: [...titles.values()], nextPage, cursor, restarted }
        })
        setStatus('ready')
      })
      .catch(() => { if (alive) setStatus('error') })
    return () => { alive = false }
  }, [id, request, attempt, scrollRef])

  const { items, nextPage, cursor, restarted } = result

  // The next page loads by itself as the end of the grid nears the screen. The
  // observer is rebuilt after every page: it only reports changes, so a page
  // too short to push the end off-screen would otherwise stop the loading.
  const sentinelRef = useRef(null)
  const canObserve = typeof IntersectionObserver !== 'undefined'
  const more = status === 'ready' && !!nextPage
  useEffect(() => {
    const root = scrollRef.current
    const sentinel = sentinelRef.current
    if (!canObserve || !more || !root || !sentinel) return undefined
    const observer = new IntersectionObserver(
      (seen) => { if (seen.some((e) => e.isIntersecting)) setRequest({ page: nextPage, cursor }) },
      { root, rootMargin: '0px 0px 1200px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [canObserve, more, nextPage, cursor, items.length, scrollRef])

  return (
    <div aria-busy={status === 'loading'}>
      {restarted && <p role="status" className="mb-3 text-sm text-[var(--color-muted)]">The catalog changed. Showing the first page again.</p>}
      {items.length > 0 && <HomeGrid items={items} {...tileActions} />}
      {status === 'ready' && items.length === 0 && (
        <p className="py-12 text-center text-sm text-[var(--color-muted)]">No titles in this category.</p>
      )}
      {status === 'loading' && (
        <div className="flex justify-center py-6" role="status" aria-label="Loading titles">
          <Loader2 size={24} className="animate-spin text-[var(--color-primary-light)]" />
        </div>
      )}
      {status === 'error' && (
        <div className="flex flex-col items-center gap-3 py-6 text-sm text-[var(--color-muted)]">
          <p role="status">Couldn&apos;t load titles.</p>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
        </div>
      )}
      {more && (
        <div ref={sentinelRef} className="flex justify-center pt-6">
          {/* Only where the browser can't watch the scroll does it need a button. */}
          {!canObserve && <Button variant="outline" onClick={() => setRequest({ page: nextPage, cursor })}>Load more</Button>}
        </div>
      )}
    </div>
  )
}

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

export default function HomeView({ search = '', onOpenItem, onOpenHistory, onDownload, hasMyList, renderMyList }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [category, setCategory] = useState(null)
  const scrollRef = useRef(null)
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
    setCategory(null)
    const timer = setTimeout(() => {
      searchVodHome(q)
        .then((r) => { if (alive) setResults(r.items || []) })
        .catch(() => { if (alive) setSearchFailed(true) })
    }, 300)
    return () => { alive = false; clearTimeout(timer) }
  }, [q, searchAttempt])

  const tileActions = { onOpenItem, onOpenHistory, onDownload }

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto p-4">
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
          {results?.length > 0 && <HomeGrid items={results} {...tileActions} />}
        </div>
      ) : category ? (
        <div>
          <div className="flex items-center gap-2 mb-4">
            <button
              type="button"
              onClick={() => setCategory(null)}
              className="flex items-center gap-1 text-sm text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors"
            >
              <ArrowLeft size={16} /> Home
            </button>
            <span className="text-[var(--color-muted)]">/</span>
            <h1 className="text-sm font-semibold text-[var(--color-text)]">{category.title}</h1>
          </div>
          {category.id === 'mylist'
            ? renderMyList?.()
            : <HomeCategory key={category.id} id={category.id} scrollRef={scrollRef} {...tileActions} />}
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
              {...tileActions}
              onSeeAll={() => { scrollRef.current.scrollTop = 0; setCategory(row) }}
              showWhenEmpty={row.id === 'mylist' && hasMyList}
            />
          ))}
        </div>
      )}
    </div>
  )
}
