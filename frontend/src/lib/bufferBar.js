// Buffered ranges for the players' buffer bars.
//
// VOD: the buffered ranges over the whole title, as fractions of its duration.
// Live: a rolling window around the playhead — a little behind, mostly ahead —
// since a live stream has no finite duration to scale against.

export const LIVE_BEHIND_SECS = 5
export const LIVE_AHEAD_SECS = 60

/** Buffered `ranges` ([start, end] seconds) clipped to [start, end], as fractions of the window. */
export function bufferFractions(ranges, start, end) {
  const span = end - start
  if (!(span > 0)) return []
  return (ranges ?? [])
    .map(([a, b]) => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => b > a)
    .map(([a, b]) => [(a - start) / span, (b - start) / span])
}

/** The VOD seek bar's buffered ranges as 0..1 fractions of `duration`. */
export function vodBufferFractions(ranges, duration) {
  return duration > 0 ? bufferFractions(ranges, 0, duration) : []
}

/** Live: the playhead 5 s into a 65 s window, with the buffered ranges within it. */
export function liveBufferWindow(ranges, currentTime) {
  if (!Number.isFinite(currentTime) || currentTime < 0) return null
  const start = Math.max(0, currentTime - LIVE_BEHIND_SECS)
  const end = currentTime + LIVE_AHEAD_SECS
  return {
    start,
    end,
    position: currentTime,
    segments: bufferFractions(ranges, start, end),
  }
}

/**
 * Where a live window's parts go on the bar, in percent: `bars` for the
 * buffered segments (already fractions of the window) and `playhead` for
 * `position` (in seconds). Nothing to draw → null.
 */
export function bufferBarLayout(w) {
  if (!w || !(w.end > w.start)) return null
  return {
    bars: w.segments.map(([a, b]) => ({ left: a * 100, width: Math.max(0, b - a) * 100 })),
    playhead: Number.isFinite(w.position) ? ((w.position - w.start) / (w.end - w.start)) * 100 : null,
  }
}

/** Whether two live windows draw the same bar (so a re-render can be skipped). */
export function sameBufferWindow(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  return a.start === b.start && a.end === b.end && a.position === b.position
    && a.segments.length === b.segments.length
    && a.segments.every(([x, y], i) => x === b.segments[i][0] && y === b.segments[i][1])
}
