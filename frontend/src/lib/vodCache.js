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

// Lists read again one by one, beyond a full pass: "Updating channels and 2 categories…".
function updating(refreshing) {
  const n = refreshing?.categories ?? 0
  const cats = n ? `${n} ${n === 1 ? 'category' : 'categories'}` : ''
  if (refreshing?.channels) return cats ? `Updating channels and ${cats}…` : 'Updating channels…'
  return cats ? `Updating ${cats}…` : null
}

export function vodCacheLine(status, now = Date.now()) {
  if (status?.running) return `${status.mode === 'retry' ? 'Retrying' : 'Refreshing'} ${status.done ?? 0} of ${status.total ?? 0} lists…`
  const update = updating(status?.refreshing)
  if (update) return update
  const saved = `Saved: ${count(status?.saved?.movies)} movies, ${count(status?.saved?.series)} series titles, ${count(status?.saved?.channels)} channels`
  const last = status?.lastRefreshAt
  const next = status?.nextAt
  const summary = `${saved} · ${last == null ? 'not refreshed yet' : `refreshed ${span(now - last)} ago`}`
  if (status?.scheduleEnabled === false) return `${summary} · automatic refresh off`
  if (last == null && next == null) return summary
  return `${summary} · ${next == null || next <= now ? 'due now' : `next in ${span(next - now)}`}`
}

/** The last refresh that failed, in one line — or null. */
export function vodCacheError(status, now = Date.now()) {
  const e = status?.lastError
  if (!e) return null
  return `Last refresh failed ${span(Math.max(0, now - e.at))} ago: ${e.what}: ${e.message}`
}

/** The last failure, if this device hasn't shown it yet ([seenAt]: the newest it has). */
export function newRefreshError(status, seenAt = 0) {
  const e = status?.lastError
  return e && e.at > (seenAt || 0) ? e : null
}

/** The lists that failed and haven't read fine since, the first few by name, and why the newest did — or null. */
export function vodCacheFailed(status) {
  const failed = status?.failed ?? []
  if (!failed.length) return null
  const names = failed.slice(0, 3).map((f) => f.what).join(', ')
  const more = failed.length > 3 ? ` (+${failed.length - 3} more)` : ''
  const why = failed[failed.length - 1].message
  return `${failed.length} ${failed.length === 1 ? 'list' : 'lists'} failed: ${names}${more}${why ? ` — last: ${why}` : ''}`
}
