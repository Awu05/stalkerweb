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
