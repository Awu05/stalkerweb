import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { List, Search, X } from 'lucide-react'
import CanvasPlayer from '@/components/CanvasPlayer'
import CanvasModeMenu from '@/components/CanvasModeMenu'
import { canvasWsUrl } from '@/lib/canvasPlayback'
import { getCachedChannelData, subscribeChannelUpdates } from '@/lib/channelCache'
import { useApp } from '@/lib/appContext'
import { isAdult } from '@/lib/adultFilter'
import { isLanguageDisabled } from '@/lib/languages'
import { ROW_H, useVirtualList } from '@/lib/useVirtualList'
import { cn } from '@/lib/utils'

function ChannelPicker({ channels, activeId, query, onQuery, onPick, onClose, inline = false }) {
  const q = query.trim().toLowerCase()
  const shown = useMemo(
    () => (q ? channels.filter((ch) => (ch.name || '').toLowerCase().includes(q)) : channels),
    [channels, q],
  )
  const scrollRef = useRef(null)
  const { visibleItems, totalHeight, offsetY } = useVirtualList(shown, scrollRef)
  const body = (
    <div className={cn(
      'flex flex-col bg-[var(--color-surface)] border-[var(--color-border)]',
      inline ? 'w-full max-w-md h-[70%] rounded-[var(--radius-md)] border overflow-hidden' : 'relative z-10 w-[min(360px,92vw)] h-full border-l',
    )}>
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--color-border)]">
        <p className="text-sm font-semibold text-[var(--color-text)] flex-1">Channels</p>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close channel list" className="text-[var(--color-muted)] hover:text-[var(--color-text)]">
            <X size={18} />
          </button>
        )}
      </div>
      <div className="relative px-2 py-2 border-b border-[var(--color-border)]">
        <Search size={13} className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-muted)] pointer-events-none" />
        <input
          type="search"
          placeholder="Search channels…"
          aria-label="Search channels"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          className="w-full rounded-[var(--radius-sm)] bg-[var(--color-surface-2)] border border-[var(--color-border)] pl-7 pr-2 py-1.5 text-xs text-[var(--color-text)] placeholder:text-[var(--color-muted)] outline-none focus:border-[var(--color-primary-light)]"
        />
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto [overflow-anchor:none]">
        {shown.length === 0 && <p className="p-3 text-xs text-[var(--color-muted)]">No channels match.</p>}
        <div style={{ height: totalHeight }}>
          <div className="px-1" style={{ transform: `translateY(${offsetY}px)` }}>
            {visibleItems.map((ch) => {
              const active = String(ch.uniqueId) === String(activeId)
              return (
                <button
                  key={ch.uniqueId}
                  type="button"
                  onClick={() => onPick(ch)}
                  style={{ height: ROW_H }}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 rounded-[var(--radius-sm)] text-left text-xs transition-colors',
                    active ? 'bg-[var(--color-primary)]/15 text-[var(--color-primary-light)] font-medium' : 'text-[var(--color-text)] hover:bg-[var(--color-surface-2)]',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{ch.name}</span>
                  {active && <span className="text-[10px] uppercase tracking-wide text-[var(--color-muted)]">Playing</span>}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
  if (inline) return body
  return (
    <div className="absolute inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      {body}
    </div>
  )
}

/**
 * The Live TV player in canvas mode (Tesla Drive). Plays the selected channel
 * through /api/canvas/stream and lets the viewer pick another from the list.
 */
export default function CanvasLivePlayer() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { showAdult, disabledGenres, disabledLanguages } = useApp()
  const channelId = searchParams.get('channel') || ''
  const rawName = searchParams.get('name') || ''
  const urlName = rawName ? (() => { try { return decodeURIComponent(rawName) } catch { return rawName } })() : ''
  const goBack = () => (location.key === 'default' ? navigate('/channels') : navigate(-1))

  const [raw, setRaw] = useState(null)
  const [query, setQuery] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    getCachedChannelData().then((d) => { if (!cancelled) setRaw(d) }).catch(() => {})
    const unsub = subscribeChannelUpdates((d) => { if (!cancelled) setRaw(d) })
    return () => { cancelled = true; unsub() }
  }, [])

  const channels = useMemo(() => {
    const all = raw?.channels || []
    return all.filter((ch) => {
      const genre = ch.genre || ''
      if (!showAdult && (isAdult(genre) || isAdult(ch.name))) return false
      if (disabledGenres?.size > 0 && genre && disabledGenres.has(genre)) return false
      if (genre && isLanguageDisabled(genre, disabledLanguages)) return false
      return true
    })
  }, [raw, showAdult, disabledGenres, disabledLanguages])

  const activeChannel = useMemo(
    () => channels.find((ch) => String(ch.uniqueId) === String(channelId)),
    [channels, channelId],
  )
  const title = activeChannel?.name || urlName || (channelId ? `Channel ${channelId}` : 'Live TV')

  const pick = (ch) => {
    setSearchParams({ channel: String(ch.uniqueId), name: encodeURIComponent(ch.name || '') }, { replace: true })
    setPickerOpen(false)
  }

  const wsUrl = useMemo(() => canvasWsUrl({ type: 'live', id: channelId }), [channelId])

  if (!channelId) {
    return (
      <div className="relative flex h-[calc(100dvh-3.5rem)] lg:h-dvh items-center justify-center bg-black p-4">
        <div className="absolute top-2 right-2 z-30">
          <CanvasModeMenu menuClassName="top-full bottom-auto mt-2" />
        </div>
        <ChannelPicker
          channels={channels}
          activeId=""
          query={query}
          onQuery={setQuery}
          onPick={pick}
          inline
        />
      </div>
    )
  }

  return (
    <div className="relative flex h-[calc(100dvh-3.5rem)] lg:h-dvh bg-black">
      <CanvasPlayer
        wsUrl={wsUrl}
        isLive
        title={title}
        onBack={goBack}
        controls={(
          <button
            type="button"
            onClick={() => setPickerOpen((o) => !o)}
            aria-label="Channel list"
            title="Channel list"
            className="flex items-center gap-1.5 px-2 py-1.5 rounded text-xs text-white/85 hover:text-white hover:bg-white/10 transition-colors"
          >
            <List size={16} /> <span className="hidden sm:inline">Channels</span>
          </button>
        )}
      >
        {pickerOpen && (
          <ChannelPicker
            channels={channels}
            activeId={channelId}
            query={query}
            onQuery={setQuery}
            onPick={pick}
            onClose={() => setPickerOpen(false)}
          />
        )}
      </CanvasPlayer>
    </div>
  )
}
