import { useEffect, useState } from 'react'
import { bufferBarLayout, liveBufferWindow, sameBufferWindow } from '@/lib/bufferBar'
import { rangesOf } from '@/lib/stallRecovery'

const EVENTS = ['progress', 'timeupdate', 'loadedmetadata', 'durationchange', 'playing', 'waiting', 'seeking', 'seeked', 'emptied']

// The live player's buffer bar: the buffered part of a rolling window around
// the playhead. VOD uses the seek bar's own buffered ranges instead.
//
// It follows the <video> itself, so only the bar re-renders as playback moves
// (not the whole player page), and only when what it draws has changed.
export default function BufferBar({ videoRef, className }) {
  const [win, setWin] = useState(null)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    const update = () => {
      const t = v.currentTime
      const next = Number.isFinite(t) ? liveBufferWindow(rangesOf(v.buffered), t) : null
      setWin((prev) => (sameBufferWindow(prev, next) ? prev : next))
    }
    EVENTS.forEach((e) => v.addEventListener(e, update))
    const timer = setInterval(update, 1000)
    update()
    return () => {
      EVENTS.forEach((e) => v.removeEventListener(e, update))
      clearInterval(timer)
    }
  }, [videoRef])

  const layout = bufferBarLayout(win)
  if (!layout) return null
  return (
    <div className={className}>
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20" aria-hidden="true">
        {layout.bars.map(({ left, width }, i) => (
          <div key={i} className="absolute inset-y-0 bg-white/45" style={{ left: `${left}%`, width: `${width}%` }} />
        ))}
        {layout.playhead != null && (
          <div
            className="absolute inset-y-0 w-0.5 bg-[var(--color-primary-light)]"
            style={{ left: `${layout.playhead}%` }}
          />
        )}
      </div>
    </div>
  )
}
