import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { getVodHomeRow } from '@/stalkerApi'
import { Skeleton } from '@/components/ui/skeleton'
import HomeTile from './HomeTile'

// One Home row: a heading and a sideways strip of its titles. The row loads
// its own items, so a slow or failed row never holds up the others; an empty
// row isn't shown unless it still has something to offer (My List's See all).
export default function HomeRow({ id, title, onOpenItem, onOpenHistory, onDownload, onSeeAll, showWhenEmpty }) {
  const [items, setItems] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const stripRef = useRef(null)
  const [ends, setEnds] = useState({ left: false, right: false })

  useEffect(() => {
    let alive = true
    setItems(null)
    setFailed(false)
    getVodHomeRow(id)
      .then((r) => { if (alive) setItems(r.items || []) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [id, attempt])

  const updateEnds = useCallback(() => {
    const el = stripRef.current
    if (!el) return
    setEnds({
      left: el.scrollLeft > 4,
      right: el.scrollWidth - el.clientWidth - el.scrollLeft > 4,
    })
  }, [])

  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    updateEnds()
    el.addEventListener('scroll', updateEnds, { passive: true })
    window.addEventListener('resize', updateEnds)
    return () => {
      el.removeEventListener('scroll', updateEnds)
      window.removeEventListener('resize', updateEnds)
    }
  }, [items, updateEnds])

  const scroll = (direction) => {
    const el = stripRef.current
    if (el) el.scrollBy({ left: direction * el.clientWidth * 0.9, behavior: 'smooth' })
  }

  if (items?.length === 0 && !showWhenEmpty) return null

  return (
    <section aria-label={title}>
      <div className="flex items-baseline gap-3 mb-2">
        <h2 className="text-sm font-semibold text-[var(--color-text)]">{title}</h2>
        {onSeeAll && (
          <button type="button" onClick={onSeeAll} aria-label={`See All ${title}`} className="text-xs text-[var(--color-muted)] hover:text-[var(--color-text)]">
            See All
          </button>
        )}
      </div>

      {failed ? (
        <div className="flex items-center gap-3 text-sm text-[var(--color-muted)]">
          <p role="status">Couldn&apos;t load {title}.</p>
          <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </div>
      ) : !items && (
        <div className="flex gap-3 overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="w-[150px] shrink-0 aspect-[2/3]" />
          ))}
        </div>
      )}

      {items?.length > 0 && <div className="relative group/row">
        <div
          ref={stripRef}
          className="flex gap-3 overflow-x-auto scroll-smooth snap-x pt-1 pb-2 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item) => (
            <div key={item.key || item.id} className="w-[150px] shrink-0 snap-start">
              <HomeTile item={item} onOpenItem={onOpenItem} onOpenHistory={onOpenHistory} onDownload={onDownload} />
            </div>
          ))}
        </div>

        {ends.left && (
          <button
            type="button"
            onClick={() => scroll(-1)}
            aria-label={`Scroll ${title} left`}
            className="hidden md:flex absolute left-0 top-1/2 -translate-y-1/2 -ml-2 z-10 p-2 rounded-full bg-black/60 text-white/80 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-black/80 hover:text-white transition-all"
          >
            <ChevronLeft size={18} />
          </button>
        )}
        {ends.right && (
          <button
            type="button"
            onClick={() => scroll(1)}
            aria-label={`Scroll ${title} right`}
            className="hidden md:flex absolute right-0 top-1/2 -translate-y-1/2 -mr-2 z-10 p-2 rounded-full bg-black/60 text-white/80 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-black/80 hover:text-white transition-all"
          >
            <ChevronRight size={18} />
          </button>
        )}
      </div>}
    </section>
  )
}
