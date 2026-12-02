// Settings → Connection → Movies & series: the server's saved movie and series
// lists (backend vod/VodRefresher, GET /api/vod/cache) said in one line.
// The Android app says it the same way (VodCacheText.kt).

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function span(ms) {
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))} min`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h`
  return `${Math.floor(ms / DAY)} d`
}

const count = (n) => Number(n || 0).toLocaleString('en-US')

export function vodCacheLine(status, now = Date.now()) {
  if (status?.running) return `Refreshing ${status.done ?? 0} of ${status.total ?? 0} categories…`
  const saved = `Saved: ${count(status?.saved?.movies)} movies, ${count(status?.saved?.series)} series titles, ${count(status?.saved?.channels)} channels`
  if (status?.lastRefreshAt == null) return `${saved} · not refreshed yet`
  const when = `refreshed ${span(now - status.lastRefreshAt)} ago`
  const next = status.nextAt == null || status.nextAt <= now ? 'due now' : `next in ${span(status.nextAt - now)}`
  return `${saved} · ${when} · ${next}`
}
