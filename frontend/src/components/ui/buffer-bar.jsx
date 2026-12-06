import { cn } from '@/lib/utils'

// The live player's buffer bar: the buffered part of a rolling window around
// the playhead. VOD uses the seek bar's own buffered ranges instead.
export default function BufferBar({ start, end, position, segments, className }) {
  if (!(end > start)) return null
  const pct = (t) => ((t - start) / (end - start)) * 100
  return (
    <div
      className={cn('relative h-1 w-full overflow-hidden rounded-full bg-white/20', className)}
      aria-hidden="true"
    >
      {segments.map(([a, b], i) => (
        <div
          key={i}
          className="absolute inset-y-0 bg-white/45"
          style={{ left: `${pct(a)}%`, width: `${Math.max(0, pct(b) - pct(a))}%` }}
        />
      ))}
      {Number.isFinite(position) && (
        <div
          className="absolute inset-y-0 w-0.5 bg-[var(--color-primary-light)]"
          style={{ left: `${pct(position)}%` }}
        />
      )}
    </div>
  )
}
