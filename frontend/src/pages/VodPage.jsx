import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useLocation } from 'react-router-dom'
import {
  Search, Film, ChevronDown, Clock, X, Loader2, Play, Download, Check, Bookmark, RotateCcw,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { isAdult } from '@/lib/adultFilter'
import { useApp } from '@/lib/appContext'
import { getVodCategories, getVodItems, getVodMetaStatus } from '../stalkerApi'
import { loadWatch, onWatchChange, getWatchedVodIds, myListKey, setMyListCompleted } from '@/lib/vodProgress'
import { isSeriesTitle, seasonNoOf } from '@/lib/seriesProgress'
import { VOD_TABS, lastVodTab, rememberVodTab } from '@/lib/vodHome'
import HomeView from '@/components/vodHome/HomeView'
import TitleDetails from '@/components/vodHome/TitleDetails'
import MyListButton from '@/components/MyListButton'
import CompletedButton from '@/components/CompletedButton'
import VodFilters from '@/components/VodFilters'
import { ClearSearch } from '@/components/ui/clear-search'
import { useCategoryListing } from '@/lib/useCategoryListing'
import { NO_FILTERS, filtersActive, applyVodFilters, sortVodItems, filterOptions, SORTS, isSortId, portalSort, needsListing } from '@/lib/vodFilters'
import { queueDownload } from '@/lib/downloads'
import { showToast } from '@/lib/toast'

// ── My List ───────────────────────────────────────────────────────────────
// The "All" the server adds to Movies or Series when the portal's own can't be
// shown — some categories hidden, or no series section (backend routes/vod.js).
const COMBINED_ALL_IDS = new Set(['movies:all', 'series:all'])
const isCombinedAllId = (id) => COMBINED_ALL_IDS.has(id)

// Under a My List tile: to Completed, or back to To watch.
function CompletedLink({ item, done }) {
  return (
    <button
      type="button"
      onClick={() => setMyListCompleted(item, !done)}
      className="self-start flex items-center gap-1 text-[11px] text-[var(--color-muted)] hover:text-[var(--color-text)]"
    >
      {done ? <><RotateCcw size={11} /> Back to To watch</> : <><Check size={11} /> Mark completed</>}
    </button>
  )
}

function MyListView({ entries, onOpen, onDownload }) {
  if (!entries.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-16 text-[var(--color-muted)]">
        <Bookmark size={32} className="opacity-30" />
        <p className="text-sm">No titles on My List yet.</p>
        <p className="text-xs">Use the bookmark on any title to save it for later.</p>
      </div>
    )
  }
  const sections = [
    { title: 'To watch', titles: entries.filter((e) => !e.completedAt), done: false, emptyMessage: 'Nothing to watch.' },
    { title: 'Completed', titles: entries.filter((e) => e.completedAt), done: true, emptyMessage: 'No completed titles yet.' },
  ]
  return (
    <div className="flex flex-col gap-8">
      {sections.map(({ title, titles, done, emptyMessage }) => (
        <section key={title} aria-label={title}>
          <h2 className="mb-3 flex items-baseline gap-2 py-1 text-sm font-semibold text-[var(--color-text)]">
            {title}{' '}
            <span className="font-normal tabular-nums text-[var(--color-muted)]">{titles.length}</span>
          </h2>
          {titles.length ? (
            <div className={TILE_GRID}>
              {titles.map((e) => (
                <div key={myListKey(e.item)} className="flex flex-col gap-1">
                  <VodCard item={e.item} onClick={onOpen} onDownload={onDownload} />
                  <CompletedLink item={e.item} done={done} />
                </div>
              ))}
            </div>
          ) : <p className="text-xs text-[var(--color-muted)]">{emptyMessage}</p>}
        </section>
      ))}
    </div>
  )
}

// A history entry's title as a VOD item, rebuilt from the player link it was
// saved with — to open a show's seasons again.
function itemFromParams(params) {
  const q = new URLSearchParams(params)
  const dec = (k) => { const v = q.get(k); try { return v ? decodeURIComponent(v) : '' } catch { return v || '' } }
  return {
    id: q.get('videoId') || '', name: q.get('title') || '', cmd: q.get('cmd') || '',
    year: q.get('year') || '', durationMin: parseInt(q.get('durationMin') || '0', 10) || 0, isHD: q.get('isHD') === 'true',
    screenshotUrl: dec('screenshotUrl'), description: dec('description'), director: dec('director'),
    isSeries: true, episodes: [],
  }
}

// ── Tile sizes ────────────────────────────────────────────────────────────
// Every VOD tile in the grid is one column of TILE_GRID wide; Home's search
// results and rows use the same column count (components/vodHome).
const TILE_GRID = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 gap-4 sm:gap-5 md:gap-6'

// ── Thumbnail component ───────────────────────────────────────────────────
// VOD artwork from these portals is almost always a movie-poster crop (2:3),
// not a 16:9 backdrop — a 16:9 box just letterboxed it with big empty bars.
// object-contain stays (some titles still send oddball aspect ratios), but
// the box itself now matches the common case so it fills edge-to-edge.
function Thumb({ src, name, isHD }) {
  const [err, setErr] = useState(false)
  return (
    <div className="relative w-full aspect-[2/3] bg-[var(--color-surface-2)] rounded-[var(--radius-sm)] overflow-hidden">
      {src && !err ? (
        <img
          src={src}
          alt={name}
          className="w-full h-full object-contain"
          loading="lazy"
          onError={() => setErr(true)}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <Film size={28} className="text-[var(--color-muted)] opacity-40" />
        </div>
      )}
      {isHD && (
        <span className="absolute bottom-1 right-1 text-[9px] font-bold px-1 py-0.5 rounded bg-[var(--color-primary)]/80 text-white leading-none">HD</span>
      )}
    </div>
  )
}

// ── VOD item card ─────────────────────────────────────────────────────────
function VodCard({ item, onClick, onDownload }) {
  const downloadLabel = isSeriesTitle(item) ? 'Choose episodes to download' : 'Download to server'
  return (
    <button
      onClick={() => onClick(item)}
      className="group w-full min-w-0 text-left flex flex-col gap-1.5 rounded-[var(--radius-md)] overflow-hidden transition-all duration-200 hover:scale-[1.03] hover:shadow-[var(--shadow-lg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary-light)]"
    >
      <div className="relative">
        <Thumb src={item.screenshotUrl} name={item.name} isHD={item.isHD} />
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
          <Play size={32} className="text-white opacity-0 group-hover:opacity-90 transition-opacity drop-shadow-lg" fill="currentColor" />
        </div>
        {/* Above the hover shade (z-10), or the shade takes the click and plays the title. */}
        <MyListButton item={item} overlay className="absolute top-1.5 left-1.5 z-10" />
        <CompletedButton item={item} overlay className="absolute top-1.5 left-12 z-10" />
        <div
          role="button"
          tabIndex={0}
          title={downloadLabel}
          aria-label={downloadLabel}
          onClick={e => { e.stopPropagation(); onDownload(item) }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDownload(item) } }}
          className="absolute top-1.5 right-1.5 z-10 p-2 rounded-full bg-black/60 text-white/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-black/80 hover:text-white transition-all"
        >
          <Download size={18} />
        </div>
        {item.episodes?.length > 0 && (
          <span className="absolute bottom-1 left-1 text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/70 text-white leading-none">
            {item.episodes.length} ep
          </span>
        )}
      </div>
      <div className="px-0.5">
        <p className="text-xs font-medium text-[var(--color-text)] truncate leading-tight">{item.name}</p>
        <div className="flex items-center gap-2 mt-0.5">
          {item.year && <span className="text-[10px] text-[var(--color-muted)]">{item.year}</span>}
          {item.durationMin > 0 && (
            <span className="flex items-center gap-0.5 text-[10px] text-[var(--color-muted)]">
              <Clock size={9} />{item.durationMin}m
            </span>
          )}
        </div>
      </div>
    </button>
  )
}

// ── Categories ────────────────────────────────────────────────────────────
// In the sidebar on tablets and up; on phones in a sheet from the bottom.

// The Home | Movies | Series tabs (all widths): the same pill-group look as
// the sort buttons. Home has no sidebar — there the tabs sit in the header.
function VodTabs({ tab, onChange, className }) {
  return (
    <div role="tablist" aria-label="VOD library" className={cn('flex rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] p-0.5', className)}>
      {VOD_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            'flex-1 whitespace-nowrap px-2.5 py-1 rounded-[calc(var(--radius-sm)-2px)] text-xs font-medium transition-colors',
            tab === t.id ? 'fill-primary' : 'text-[var(--color-muted)] hover:text-[var(--color-text)]'
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

// A-Z by title, with the "All" entries (the portal's and StalkerWeb's) kept on top.
const isAllCategory = c => c.id === '*' || isCombinedAllId(c.id) || c.title?.trim().toLowerCase() === 'all'
function sortCategories(cats) {
  const byTitle = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base', numeric: true })
  return [...cats.filter(isAllCategory), ...cats.filter(c => !isAllCategory(c)).sort(byTitle)]
}

function CategoryList({ categories, loading, error, selectedId, onPick }) {
  return (
    <>
      {loading && (
        <div className="flex justify-center py-8">
          <Loader2 size={18} className="animate-spin text-[var(--color-primary-light)]" />
        </div>
      )}
      {error && <p className="px-3 py-4 text-xs text-[var(--color-live)] text-center">{error}</p>}
      {!loading && categories.length === 0 && !error && (
        <p className="px-3 py-4 text-xs text-[var(--color-muted)] text-center">No categories found.</p>
      )}
      {categories.map(cat => (
        <button
          key={cat.id}
          type="button"
          onClick={() => onPick(cat)}
          aria-current={selectedId === cat.id ? 'true' : undefined}
          className={cn(
            'w-full text-left px-3 py-2 text-xs transition-colors',
            selectedId === cat.id
              ? 'bg-[var(--color-primary)]/15 text-[var(--color-primary-light)] font-medium'
              : 'text-[var(--color-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]'
          )}
        >
          {cat.title}
        </button>
      ))}
    </>
  )
}

/** Phones: the category list from the bottom of the screen, the one chosen in view. */
function CategorySheet({ title, onClose, children }) {
  const listRef = useRef(null)
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' })
  }, [])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end md:hidden" role="dialog" aria-modal="true" aria-label={title + ' categories'}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-h-[75dvh] flex flex-col rounded-t-2xl overflow-hidden modal-panel pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
          <p className="text-sm font-semibold text-[var(--color-text)]">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="text-[var(--color-muted)] hover:text-[var(--color-text)]"><X size={18} /></button>
        </div>
        <div ref={listRef} className="flex-1 overflow-y-auto py-1 [&>button]:py-3 [&>button]:text-sm">{children}</div>
      </div>
    </div>,
    document.body
  )
}

// Build URLSearchParams for the VOD player, including metadata for the sidebar.
// extra: { seriesNo, seasonNo, episodeTitle, seasonId, episodeId } for TV-show episodes.
function buildPlayerParams(item, extra = {}) {
  const { seriesNo = 0, seasonNo = '', episodeTitle = '', seasonId = '', episodeId = '' } = extra
  const p = new URLSearchParams({
    videoId: item.id,
    title:   item.name,
    cmd:     item.cmd || '',
    series:  String(seriesNo),
  })
  if (seasonId)          p.set('seasonId', String(seasonId))
  if (episodeId)         p.set('episodeId', String(episodeId))
  if (seasonNo)          p.set('season', String(seasonNo))
  if (episodeTitle)      p.set('episodeTitle', episodeTitle)
  if (item.year)         p.set('year', item.year)
  if (item.durationMin)  p.set('durationMin', String(item.durationMin))
  if (item.isHD)         p.set('isHD', 'true')
  
  const screenshot = extra.screenshotUrl || item.screenshotUrl
  if (screenshot)        p.set('screenshotUrl', encodeURIComponent(screenshot))
  if (item.description)  p.set('description', encodeURIComponent(item.description))
  if (item.director)     p.set('director', encodeURIComponent(item.director))
  if (item.actors)       p.set('actors', encodeURIComponent(item.actors))
  return p
}

// ── Main VOD page ─────────────────────────────────────────────────────────
export default function VodPage() {
  const navigate  = useNavigate()
  const location  = useLocation()
  // Back from the player: the title and category it was started from (rememberPlace).
  const restored = useRef(location.state?.vodPlace ?? null)
  const { showAdult, viewer, disabledLanguages } = useApp()
  // The viewer's hidden movie & series categories (Settings → My channels): a
  // change while this page stays open behind Settings reloads the categories.
  const vodFilterKey = JSON.stringify([viewer?.id, viewer?.disabledVodCategories ?? [], [...disabledLanguages].sort()])

  // The page-level tab: Home | Movies | Series, remembered on this device.
  const [tab, setTab] = useState(lastVodTab)
  // vodType is driven by the tab: Movies and Series are the two library tabs.
  const [vodType, setVodType]         = useState(() => (tab === 'series' ? 'series' : 'vod'))
  const [categories, setCategories]   = useState([])
  const [catsLoading, setCatsLoading] = useState(true)
  const [catsError, setCatsError]     = useState('')

  const [selectedCategory, setSelectedCategory] = useState(null)
  const [items, setItems]             = useState([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [itemsError, setItemsError]   = useState('')
  const [totalItems, setTotalItems]   = useState(0)
  const [, setTotalPages]             = useState(1)
  const [currentPage, setCurrentPage] = useState(1)
  const [hasMore, setHasMore]         = useState(false)

  const [search, setSearch]           = useState('')
  const [homeSearch, setHomeSearch]   = useState('')
  const [catsOpen, setCatsOpen]       = useState(false)   // phones: the category sheet
  const closeCats = useCallback(() => setCatsOpen(false), [])
  const [detailsItem, setDetailsItem] = useState(() => restored.current?.item ?? null) // the title whose details are open
  // Taken up once: a reload, or a later visit to this entry, starts clean.
  useEffect(() => {
    if (location.state?.vodPlace) navigate(`${location.pathname}${location.search}`, { replace: true, state: null })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const closeDetails = useCallback(() => setDetailsItem(null), [])
  const watchScope = vodFilterKey + showAdult
  const [savedList, setSavedList] = useState(null)
  const myList = savedList?.scope === watchScope ? savedList.entries : []

  const searchTimer = useRef(null)
  // Bumped on every category/search/type change so a slow, stale getVodItems()
  // response can't overwrite the grid after the user already moved on to a
  // different category or search term.
  const itemsTokenRef = useRef(0)
  const invalidateItems = useCallback(() => { itemsTokenRef.current++ }, [])
  // Ref (not just the itemsLoading state) so loadMore's guard is checked
  // synchronously — two clicks fired before a re-render lands could otherwise
  // both read the same stale `itemsLoading` value and double-fetch the page.
  const itemsLoadingRef = useRef(false)
  // Infinite scroll: a sentinel under the grid, observed within the grid's own
  // scroll container (not the window — the grid scrolls inside the layout).
  const gridScrollRef = useRef(null)
  const sentinelRef   = useRef(null)

  // My List (and the watch store behind it, which the seasons sheet's Continue
  // reads): fetched fresh when the page opens — it remounts when returning from
  // the player — and kept in step with every change.
  useEffect(() => {
    let active = true
    let ready = false
    const update = (watch) => setSavedList({ scope: watchScope, entries: watch.list ?? [] })
    const stop = onWatchChange((watch) => { if (ready) update(watch) })
    loadWatch().then((watch) => {
      if (!active) return
      ready = true
      if (watch) update(watch)
    })
    return () => { active = false; stop() }
  }, [watchScope])

  // A tab change is remembered, and the library tab drives vodType.
  function changeTab(next) {
    if (next === tab) return
    clearTimeout(searchTimer.current)
    setCatsOpen(false)
    setTab(next)
    rememberVodTab(next)
    if (next !== 'home') setVodType(next)
  }

  // A title opened by its player link (Continue Watching): a show opens its
  // seasons and episodes (at the episode Continue would play — nothing plays
  // until picked); a movie resumes, or plays again once finished.
  function openHistoryEntry(entry) {
    const isEpisode = /(?:^|&)(?:seasonId|episodeId)=/.test(entry.params)
    if (isEpisode) setDetailsItem(itemFromParams(entry.params))
    else navigate(`/vod-player?${entry.params}`)
  }

  // Title order (lib/vodFilters.js SORTS), remembered on this device. A–Z and
  // Newest are the portal's own; the others read the category's whole listing.
  // A ref too, so a change reloads with the new order straight away.
  const [sort, setSort] = useState(() => { try { const s = localStorage.getItem('sw:vodSort'); return isSortId(s) ? s : 'name' } catch { return 'name' } })
  const sortRef = useRef(sort)

  // The combined All uses the full listing rather than portal paging.
  const loadItems = useCallback(async (catId, q, page, token) => {
    if (!catId) return
    if (isCombinedAllId(catId)) {
      itemsLoadingRef.current = false; setItemsLoading(false); setItemsError('')
      return
    }
    itemsLoadingRef.current = true
    setItemsLoading(true)
    setItemsError('')
    try {
      const r = await getVodItems({ type: vodType, category: catId, page, search: q, sort: portalSort(sortRef.current) })
      if (itemsTokenRef.current !== token) return // superseded by a newer category/search change
      if (page === 1) {
        setItems(r.items)
      } else {
        setItems(prev => [...prev, ...r.items])
      }
      setTotalItems(r.totalItems)
      setTotalPages(r.totalPages)
      setCurrentPage(page)
      setHasMore(page < r.totalPages)
    } catch (e) {
      if (itemsTokenRef.current === token) setItemsError(e.message)
    } finally {
      if (itemsTokenRef.current === token) { itemsLoadingRef.current = false; setItemsLoading(false) }
    }
  }, [vodType])

  function changeSort(next) {
    if (next === sort) return
    sortRef.current = next
    setSort(next)
    try { localStorage.setItem('sw:vodSort', next) } catch { /* not remembered */ }
    if (!selectedCategory) return
    const token = ++itemsTokenRef.current
    setItems([])
    loadItems(selectedCategory.id, search, 1, token)
  }

  // ── Filters (genre, year, rating, added, HD, not watched) ───────────────
  // The portal can't filter, so a filter reads the selected category's whole
  // listing (useCategoryListing) and filters, searches and sorts it here,
  // showing titles as they arrive. Not on "All": that is the whole catalog.
  const SHOW_STEP = 140
  const [filters, setFilters] = useState(NO_FILTERS)
  const [visibleCount, setVisibleCount] = useState(SHOW_STEP)
  // An "All" StalkerWeb adds (Movies or Series, when the portal's own can't be
  // shown) is always read whole (backend routes/vod.js) — and can be filtered,
  // unlike the portal's own "All", which is the whole catalog.
  const isCombinedAll = isCombinedAllId(selectedCategory?.id)
  const isAllCategory = !!selectedCategory && !isCombinedAll && (String(selectedCategory.id) === '*' || selectedCategory.title?.trim().toLowerCase() === 'all')
  // The whole "All" can't be sorted by year, rating or length (the portal sorts it).
  const activeSort = isAllCategory && needsListing(sort) ? 'name' : sort
  // A search of three letters or more also looks at cast and directors, which the
  // portal's search doesn't: it reads the whole listing too.
  const wideSearch = search.trim().length >= 3
  // Whole-listing mode: a filter is on, a sort the portal can't do, a search, or an added "All".
  const filtering = tab !== 'home' && (((filtersActive(filters) || needsListing(activeSort) || wideSearch) && !!selectedCategory && !isAllCategory) || isCombinedAll)
  const [meta, setMeta] = useState(null)
  const listing = useCategoryListing(vodType, selectedCategory?.id, filtering, meta?.revision ?? 0)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read again per category, and when filtering starts
  const watched = useMemo(() => getWatchedVodIds(), [filtering, selectedCategory?.id])
  const filtered = useMemo(
    () => (filtering ? sortVodItems(applyVodFilters(listing.items, filters, { watched, search }), activeSort) : []),
    [filtering, listing.items, filters, watched, search, activeSort],
  )
  const options = useMemo(() => filterOptions(filtering ? listing.items : items), [filtering, listing.items, items])
  useEffect(() => { setVisibleCount(SHOW_STEP) }, [filters, selectedCategory?.id, sort, search])
  useEffect(() => {
    if (!filtering) return
    let cancelled = false
    let timer = null
    const poll = async () => {
      const status = await getVodMetaStatus().catch(() => null)
      if (cancelled) return
      if (status) setMeta(status)
      timer = setTimeout(poll, status?.running ? 15_000 : 60_000)
    }
    poll()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [filtering])
  const shownItems = filtering ? filtered.slice(0, visibleCount) : items
  // Back from filtering: the page-by-page list catches up with any search
  // typed meanwhile.
  const wasFiltering = useRef(false)
  useEffect(() => {
    if (tab !== 'home' && wasFiltering.current && !filtering && selectedCategory) {
      const token = ++itemsTokenRef.current
      setItems([])
      loadItems(selectedCategory.id, search, 1, token)
    }
    wasFiltering.current = filtering
  }, [filtering, tab]) // eslint-disable-line react-hooks/exhaustive-deps
  const moreToShow = filtering ? filtered.length > visibleCount : hasMore

  // A new category keeps the search typed (searchRef: this callback stays
  // stable). An added "All" is read whole, not page by page.
  const searchRef = useRef('')
  const selectCategory = useCallback((cat) => {
    setSelectedCategory(cat)
    setItems([])
    setCurrentPage(1)
    const token = ++itemsTokenRef.current
    // This loads the new category; leaving filter mode with it mustn't load it again.
    wasFiltering.current = false
    loadItems(cat.id, searchRef.current, 1, token)
  }, [loadItems])

  // Load categories on type change, or when the viewer's filters change
  useEffect(() => {
    if (tab === 'home') return
    let active = true
    invalidateItems()
    setCatsLoading(true)
    setCatsError('')
    setCategories([])
    setSelectedCategory(null)
    setItems([])
    getVodCategories(vodType)
      .then(r => {
        if (!active) return
        let cats = r.categories || []
        if (!showAdult) cats = cats.filter(c => !isAdult(c.title))
        cats = sortCategories(cats)
        setCategories(cats)
        setCatsLoading(false)
        // Default to the portal's "All" category so titles load immediately
        // instead of requiring the user to pick a category first. Not an "All"
        // StalkerWeb adds: that reads every category of the tab in full, so it
        // waits to be picked; the first real category opens instead.
        if (cats.length > 0) {
          const real = cats.filter(c => !isCombinedAllId(c.id))
          // Coming back from the player: the category it was started from, once.
          const back = restored.current?.categoryId != null ? cats.find(c => String(c.id) === String(restored.current.categoryId)) : null
          restored.current = null
          const allCat = back || real.find(c => c.id === '*') ||
                         real.find(c => c.title?.trim().toLowerCase() === 'all') ||
                         real[0] || cats[0]
          selectCategory(allCat)
        }
      })
      .catch(e => { if (active) { setCatsError(e.message); setCatsLoading(false) } })
    return () => { active = false; invalidateItems(); clearTimeout(searchTimer.current) }
  }, [tab, vodType, showAdult, selectCategory, vodFilterKey, invalidateItems])

  function handleSearchChange(q) {
    setSearch(q)
    searchRef.current = q
    clearTimeout(searchTimer.current)
    if (filtering) return   // the whole listing is here: searched as it's typed
    if (q.trim().length >= 3 && selectedCategory && !isAllCategory) return   // …it is about to be
    searchTimer.current = setTimeout(() => {
      if (selectedCategory) {
        setItems([])
        setCurrentPage(1)
        const token = ++itemsTokenRef.current
        loadItems(selectedCategory.id, q, 1, token)
      }
    }, 400)
  }

  function loadMore() {
    if (tab === 'home') return
    if (filtering) { setVisibleCount((c) => c + SHOW_STEP); return }
    if (!selectedCategory || !hasMore || itemsLoadingRef.current) return
    loadItems(selectedCategory.id, search, currentPage + 1, itemsTokenRef.current)
  }
  const loadMoreRef = useRef(loadMore)
  useEffect(() => { loadMoreRef.current = loadMore })

  // Load the next batch as the sentinel nears the viewport. The observer is
  // rebuilt whenever a load finishes: an IntersectionObserver only reports
  // changes, so if the new batch didn't push the sentinel off-screen (tall
  // window, short batch) the fresh observer's initial callback keeps going.
  useEffect(() => {
    const root = gridScrollRef.current
    const sentinel = sentinelRef.current
    if (tab === 'home' || !root || !sentinel || !moreToShow || (!filtering && (itemsLoading || itemsError))) return
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some(e => e.isIntersecting)) loadMoreRef.current() },
      { root, rootMargin: '0px 0px 1200px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [tab, moreToShow, filtering, itemsLoading, itemsError, shownItems.length])

  // A title opens its details (movies too); playing starts from there.
  function handleItemClick(item) {
    setDetailsItem(item)
  }

  // Playing leaves this page; the history entry keeps which title (and category)
  // was open, so exiting the player comes back to that title's details.
  function rememberPlace(item) {
    navigate(`${location.pathname}${location.search}`, { replace: true, state: { vodPlace: { item, categoryId: selectedCategory?.id ?? null } } })
  }

  function handlePlayMovie(item) {
    rememberPlace(item)
    setDetailsItem(null)
    navigate(`/vod-player?${buildPlayerParams(item)}`)
  }

  // show: the show item; season: { id, name }; ep: { episodeId, seriesNumber, name }
  function handlePlayEpisode(show, season, ep) {
    rememberPlace(show)
    setDetailsItem(null)
    navigate(`/vod-player?${buildPlayerParams(show, {
      seriesNo:     ep.seriesNumber,
      seasonNo:     seasonNoOf(season),
      seasonId:     season.id,
      episodeId:    ep.episodeId,
      episodeTitle: ep.name || `Episode ${ep.seriesNumber}`,
      screenshotUrl: ep.screenshotUrl || season.screenshotUrl || show.screenshotUrl,
    })}`)
  }

  async function handleDownload(item) {
    if (isSeriesTitle(item)) {
      setDetailsItem(item)
      return
    }
    return downloadMovie(item)
  }

  async function downloadMovie(item) {
    try {
      await queueDownload([{ videoId: item.id, cmd: item.cmd || '', series: 0, title: item.name }])
      showToast(`Queued "${item.name}" for download`, 'success')
    } catch (e) {
      showToast(e.message || 'Could not queue download', 'error')
    }
  }

  async function downloadEpisode(show, season, ep) {
    try {
      await queueDownload([{
        videoId:     show.id,
        cmd:         show.cmd || '',
        series:      ep.seriesNumber,
        seasonId:    season.id,
        episodeId:   ep.episodeId,
        title:       ep.name || `Episode ${ep.seriesNumber}`,
        seriesTitle: show.name,
      }])
      showToast(`Queued "${ep.name || `Episode ${ep.seriesNumber}`}" for download`, 'success')
    } catch (e) {
      showToast(e.message || 'Could not queue download', 'error')
    }
  }

  async function downloadSeason(show, season, episodes) {
    const items = episodes.map(ep => ({
      videoId:     show.id,
      cmd:         show.cmd || '',
      series:      ep.seriesNumber,
      seasonId:    season.id,
      episodeId:   ep.episodeId,
      title:       ep.name || `Episode ${ep.seriesNumber}`,
      seriesTitle: show.name,
    }))
    try {
      await queueDownload(items)
      showToast(`Queued ${items.length} episode${items.length === 1 ? '' : 's'} from "${season.name}"`, 'success')
    } catch (e) {
      showToast(e.message || 'Could not queue season download', 'error')
    }
  }

  const categoryList = (
    <CategoryList
      categories={categories}
      loading={catsLoading}
      error={catsError}
      selectedId={selectedCategory?.id}
      onPick={(cat) => { setCatsOpen(false); selectCategory(cat) }}
    />
  )

  const mylistSection = (
    <MyListView
      entries={myList}
      onOpen={handleItemClick}
      onDownload={handleDownload}
    />
  )

  return (
    // dvh: the height left with a phone browser's bars showing (100vh ran under Safari's toolbar).
    <div className="fade-in flex h-[calc(100dvh-3.5rem)] lg:h-dvh">

      {/* ── Left sidebar: tabs and categories (tablets and up; phones get the bar below). ── */}
      {/* Home fills the page by itself: no sidebar, no categories, no filters. */}
      {tab !== 'home' && (
        <aside className="hidden md:flex w-56 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
          <div className="p-2 border-b border-[var(--color-border)]">
            <VodTabs tab={tab} onChange={changeTab} />
          </div>
          <div className="flex-1 overflow-y-auto py-1">{categoryList}</div>
        </aside>
      )}

      {/* ── Main area ── */}
      <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden">

        {tab === 'home' ? (
          <>
            {/* Home: the tabs and the Home search on one line, at every width */}
            <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center gap-3">
              <VodTabs tab={tab} onChange={changeTab} className="shrink-0" />
              <div className="relative flex-1 max-w-sm">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-muted)] pointer-events-none" />
                <input
                  placeholder="Search Home…"
                  value={homeSearch}
                  onChange={e => setHomeSearch(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape' && homeSearch) setHomeSearch('') }}
                  className="w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] pl-8 pr-7 py-1.5 text-xs text-[var(--color-text)] placeholder:text-[var(--color-muted)] outline-none focus:border-[var(--color-primary-light)]"
                />
                <ClearSearch value={homeSearch} onClear={() => setHomeSearch('')} />
              </div>
            </div>
            <HomeView
              key={vodFilterKey + showAdult}
              search={homeSearch}
              onOpenItem={handleItemClick}
              onOpenHistory={openHistoryEntry}
              onDownload={handleDownload}
              hasMyList={myList.length > 0}
              renderMyList={() => mylistSection}
            />
          </>
        ) : (
          <>
            {/* Phones: the tabs and the category on one line; the list opens as a sheet */}
            <div className="md:hidden flex items-center gap-2 px-4 pt-3">
              <VodTabs tab={tab} onChange={changeTab} className="shrink-0" />
              <button
                type="button"
                onClick={() => setCatsOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={catsOpen}
                className="flex-1 min-w-0 flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] px-3 py-1.5 text-xs text-[var(--color-text)]"
              >
                <span className="truncate flex-1 text-left">{selectedCategory?.title || 'Choose a category'}</span>
                <ChevronDown size={14} className="shrink-0 text-[var(--color-muted)]" />
              </button>
            </div>
            {catsOpen && (
              <CategorySheet title={vodType === 'series' ? 'Series' : 'Movies'} onClose={closeCats}>{categoryList}</CategorySheet>
            )}

        {/* Search bar */}
        <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-muted)] pointer-events-none" />
            <input
              placeholder={selectedCategory ? `Search ${selectedCategory.title} — titles, cast…` : 'Select a category first'}
              value={search}
              onChange={e => handleSearchChange(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape' && search) handleSearchChange('') }}
              disabled={!selectedCategory}
              className="w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] pl-8 pr-7 py-1.5 text-xs text-[var(--color-text)] placeholder:text-[var(--color-muted)] outline-none focus:border-[var(--color-primary-light)] disabled:opacity-40"
            />
            <ClearSearch value={search} onClear={() => handleSearchChange('')} />
          </div>
          {selectedCategory && (
            <span className="hidden sm:inline text-xs text-[var(--color-muted)]">
              {filtering
                ? `${filtered.length.toLocaleString()} of ${listing.loaded.toLocaleString()} titles`
                : totalItems > 0 ? `${totalItems.toLocaleString()} titles` : ''}
            </span>
          )}
          <label className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-[var(--color-muted)]">
            Sort
            <select
              aria-label="Sort titles"
              value={activeSort}
              onChange={(e) => changeSort(e.target.value)}
              className="rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] px-2 py-1 text-xs text-[var(--color-text)] outline-none focus:border-[var(--color-primary-light)]"
            >
              {SORTS.map((o) => (
                <option key={o.id} value={o.id} disabled={isAllCategory && needsListing(o.id)}>{o.label}</option>
              ))}
            </select>
          </label>
        </div>

        <VodFilters
          filters={filters}
          onChange={setFilters}
          options={options}
          meta={meta}
          disabled={!selectedCategory || isAllCategory}
          note={isAllCategory ? 'Pick a category to filter — "All" is the whole catalog.'
            : listing.error ? listing.error
            : listing.partial ? "Some titles couldn't be read — try again in a few minutes."
            : filtering && listing.complete && listing.refreshing ? 'Updating… the titles stay as they are until the new list is in.'
            : null}
        />

        {/* Items grid */}
        <div ref={gridScrollRef} className="flex-1 overflow-y-auto p-4">
          {!selectedCategory && (
            <>
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-[var(--color-muted)]">
                <Film size={48} className="opacity-20" />
                <p className="text-sm">Select a category to browse {vodType === 'series' ? 'series' : 'movies'}</p>
              </div>
            </>
          )}

          {itemsError && (
            <p className="text-sm text-[var(--color-live)] text-center py-8">{itemsError}</p>
          )}

          {shownItems.length > 0 && (
            <>
              <div className={TILE_GRID}>
                {shownItems.map(item => (
                  <VodCard key={item.id} item={item} onClick={handleItemClick} onDownload={handleDownload} />
                ))}
              </div>

              {/* Infinite-scroll sentinel + status. The button stays as a
                  fallback (keyboard / TV remote, or after a failed load). */}
              <div ref={sentinelRef} className="flex items-center justify-center gap-3 mt-6 pb-2">
                {(filtering ? !listing.complete : itemsLoading) && <Loader2 size={18} className="animate-spin text-[var(--color-primary-light)]" />}
                {filtering && !listing.complete && (
                  <p className="text-xs text-[var(--color-muted)]">Reading titles… {listing.loaded.toLocaleString()}{listing.total ? ` of ${listing.total.toLocaleString()}` : ''}</p>
                )}
                {moreToShow && (filtering || !itemsLoading) && (
                  <button
                    onClick={loadMore}
                    className="px-4 py-2 rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] text-sm text-[var(--color-text)] hover:bg-[var(--color-primary)]/10 hover:border-[var(--color-primary-light)] transition-colors"
                  >
                    Load more
                  </button>
                )}
                {!filtering && !hasMore && totalItems > 0 && (
                  <p className="text-xs text-[var(--color-muted)]">All {totalItems.toLocaleString()} titles loaded</p>
                )}
              </div>
            </>
          )}

          {filtering && listing.complete && filtered.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-[var(--color-muted)]">
              <Film size={32} className="opacity-20" />
              <p className="text-sm">{filtersActive(filters) || search ? 'No titles match.' : 'No titles in this category.'}</p>
            </div>
          )}

          {filtering && !listing.complete && filtered.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 gap-3 text-[var(--color-muted)]">
              <Loader2 size={28} className="animate-spin text-[var(--color-primary-light)]" />
              <p className="text-xs">Reading titles… {listing.loaded.toLocaleString()}{listing.total ? ` of ${listing.total.toLocaleString()}` : ''}</p>
            </div>
          )}

          {!filtering && selectedCategory && !itemsLoading && items.length === 0 && !itemsError && (
            <div className="flex flex-col items-center justify-center h-48 gap-2 text-[var(--color-muted)]">
              <Film size={32} className="opacity-20" />
              <p className="text-sm">{search ? `No results for "${search}"` : 'No titles in this category.'}</p>
            </div>
          )}

          {!filtering && selectedCategory && itemsLoading && items.length === 0 && (
            <div className="flex items-center justify-center h-48">
              <Loader2 size={28} className="animate-spin text-[var(--color-primary-light)]" />
            </div>
          )}
        </div>
          </>
        )}

        {/* A title's details fill this window — the titles area, not the whole screen. */}
        {detailsItem && (
          <TitleDetails
            key={detailsItem.key ?? detailsItem.id}
            item={detailsItem}
            onClose={closeDetails}
            onPlayMovie={handlePlayMovie}
            onPlayEpisode={handlePlayEpisode}
            onDownloadMovie={downloadMovie}
            onDownloadEpisode={downloadEpisode}
            onDownloadSeason={downloadSeason}
            onOpenItem={setDetailsItem}
          />
        )}
      </div>
    </div>
  )
}
