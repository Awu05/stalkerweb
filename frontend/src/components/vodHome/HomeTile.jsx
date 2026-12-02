import { Check, Download, Film, Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import { openArgs } from '@/lib/vodHome'

// A title on a Home row or in search results: a 2:3 poster with what the row
// knows about it (progress, how far, a Watched tick), opening like a Recently
// watched entry when it carries a player link, as a grid tile otherwise.
export default function HomeTile({ item, onOpenItem, onOpenHistory, onDownload }) {
  const args = openArgs(item)
  const open = () => (args.kind === 'history' ? onOpenHistory(args.entry) : onOpenItem(args.item))
  const pct = typeof item.progress === 'number'
    ? Math.round(Math.max(0, Math.min(1, item.progress)) * 100)
    : null
  const canDownload = item.kind === 'movie' && !item.params

  return (
    <button
      type="button"
      onClick={open}
      aria-label={`${item.finished ? 'Watched' : 'Open'}: ${item.name}${item.line ? `, ${item.line}` : ''}`}
      className="group w-full min-w-0 text-left flex flex-col gap-1.5 rounded-[var(--radius-md)] overflow-hidden transition-all duration-200 hover:scale-[1.03] hover:shadow-[var(--shadow-lg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-primary-light)]"
    >
      <div className="relative w-full aspect-[2/3] bg-[var(--color-surface-2)] rounded-[var(--radius-sm)] overflow-hidden">
        {item.screenshotUrl ? (
          <img src={item.screenshotUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <Film size={24} className="text-[var(--color-muted)] opacity-40" />
          </div>
        )}

        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
          <Play size={28} className="text-white opacity-0 group-hover:opacity-90 transition-opacity drop-shadow-lg" fill="currentColor" />
        </div>

        {item.finished ? (
          <span className="absolute top-1 left-1 flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            <Check size={10} /> Watched
          </span>
        ) : pct !== null && pct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/50">
            <div className="h-full bg-[var(--color-primary-light)]" style={{ width: `${pct}%` }} />
          </div>
        )}

        {item.isHD && (
          <span className={cn(
            'absolute right-1 text-[9px] font-bold px-1 py-0.5 rounded bg-[var(--color-primary)]/80 text-white leading-none',
            pct !== null && pct > 0 && !item.finished ? 'bottom-2.5' : 'bottom-1'
          )}>
            HD
          </span>
        )}

        {canDownload && (
          <div
            role="button"
            tabIndex={0}
            title="Download to server"
            onClick={(e) => { e.stopPropagation(); onDownload(item) }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDownload(item) } }}
            className="absolute top-1.5 right-1.5 z-10 p-2 rounded-full bg-black/60 text-white/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/80 hover:text-white transition-all"
          >
            <Download size={16} />
          </div>
        )}
      </div>

      <div className="px-0.5">
        <p className="text-xs font-medium text-[var(--color-text)] truncate leading-tight">{item.name}</p>
        {(item.line || item.year) && (
          <p className="text-[11px] text-[var(--color-muted)] truncate leading-tight">{item.line || item.year}</p>
        )}
      </div>
    </button>
  )
}
