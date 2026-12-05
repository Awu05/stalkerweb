// What the current viewer has watched on the VOD page — resume points, the
// "Recently watched" history and the titles finished — kept on the server per
// viewer (backend viewers/WatchStore.js), so it follows them to any device.
// Held here in memory for instant reads: loadWatch() fetches it (on start-up,
// on a viewer switch, when the VOD page opens), and each save answers with the
// viewer's lists, which replace it.

import { isSeriesTitle, startedTitleIds } from './seriesProgress'
import { getWatch, saveWatch, removeWatchTitle, clearWatchHistory, addToWatchList, removeFromWatchList, setWatchListCompleted, setWatchedEpisode } from '../stalkerApi'

// Mirrors backend viewers/WatchStore.js.
export const VOD_RESUME_MIN_SECS = 30     // less is "only just started"
export const VOD_DONE_FRACTION   = 0.95   // more is finished

let watch = { progress: [], history: [], watched: [], watchedEpisodes: [], list: [] }
const listeners = new Set()

function set(next) {
  if (!next || !Array.isArray(next.progress)) return
  watch = { list: [], watchedEpisodes: [], ...next }
  listeners.forEach((fn) => fn(watch))
}

// Answers can arrive out of order — a progress save sent before a My List
// change can answer after it, with the list as it was. Each request is
// numbered when sent; its answer replaces what's here only if nothing newer
// has been answered, nor changed here, since it was sent.
let sent = 0          // numbers handed out
let answered = 0      // the newest request whose answer was used
let changedAt = 0     // the request that carried the latest change made here

/** `call` (a request to the server) whose answer, when still current, replaces the lists. */
function request(call, { local = false } = {}) {
  const n = ++sent
  if (local) changedAt = n
  return call().then((r) => {
    if (n > answered && n >= changedAt) { answered = n; set(r) }
    return r
  })
}

/** Called with the viewer's lists whenever they change; returns an unsubscribe. */
export function onWatchChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The viewer's lists as they are now (progress, history, watched, watchedEpisodes, list). */
export function getWatchState() {
  return watch
}

/** An episode ticked as watched, or not, by hand (key: makeVodKey of the episode). */
export function setEpisodeWatched(key, watched) {
  const k = String(key)
  const rest = watch.watchedEpisodes.filter((x) => x !== k)
  set({
    ...watch,
    watchedEpisodes: watched ? [k, ...rest] : rest,
    progress: watched ? watch.progress.filter((e) => e.key !== k) : watch.progress,
  })
  request(() => setWatchedEpisode(k, watched), { local: true }).catch(() => loadWatch())
}

export async function loadWatch() {
  try {
    await request(getWatch)
    return watch
  } catch { return null }
}

// Composite key so a movie and each episode of a series track independently.
export function makeVodKey({ videoId, seasonId = '', episodeId = '' }) {
  return [videoId, seasonId, episodeId].filter(Boolean).join(':')
}

export function getVodProgress(key) {
  return watch.progress.find((e) => e.key === key) || null
}

/** Recently watched, newest first: a show once, with the episode played last. */
export function getVodHistory() {
  return watch.history
}

// entry: { key, title, episodeTitle, screenshotUrl, params, position, duration }.
// The server decides what to keep: nothing for a title only just started, no
// resume point once finished (but it stays in the history, marked watched).
export function saveVodProgress(entry) {
  if (!entry?.key || !entry.duration || !isFinite(entry.duration)) return
  request(() => saveWatch(entry)).catch(() => {})
}

export function removeFromVodHistory(titleId) {
  set({ ...watch, history: watch.history.filter((e) => e.id !== titleId), progress: watch.progress.filter((e) => e.key.split(':')[0] !== titleId) })
  request(() => removeWatchTitle(titleId), { local: true }).catch(() => loadWatch())
}

export function clearVodHistory() {
  set({ ...watch, history: [] })
  request(clearWatchHistory, { local: true }).catch(() => loadWatch())
}

/** Ids of titles the viewer started or finished — for the "Not watched" filter. */
export function getWatchedVodIds() {
  return startedTitleIds(watch)
}

// ── My List ───────────────────────────────────────────────────────────────
// Titles saved to watch later: [{ id, item, addedAt, completedAt }], newest
// first. A title moves to Completed only by
// hand. Changes show at once; the server's answer then replaces them.

const myListKind = (item) => isSeriesTitle(item) ? 'series' : 'movie'
export const myListKey = (item) => `${myListKind(item)}:${item.id}`

export function getMyListEntry(key) {
  return watch.list.find((entry) => myListKey(entry.item) === key)
}

/** On the list → off it; off it → on it. `item` is the VOD title. */
export function toggleMyList(item) {
  const id = String(item.id)
  const entry = getMyListEntry(myListKey(item))
  if (entry) {
    set({ ...watch, list: watch.list.filter((e) => e !== entry) })
    request(() => removeFromWatchList(id, myListKind(item)), { local: true }).catch(() => loadWatch())
  } else {
    set({ ...watch, list: [{ id, item, addedAt: Date.now(), completedAt: null }, ...watch.list] })
    request(() => addToWatchList(item), { local: true }).catch(() => loadWatch())
  }
}

/**
 * `item` to Completed, or back to To watch. One not on My List is put on it
 * first — on the server too, in one request, so the add is in before it's
 * completed (and no answer in between shows it back in To watch).
 */
export function markMyListCompleted(item, completed) {
  const id = String(item.id)
  if (getMyListEntry(myListKey(item))) { setMyListCompleted(item, completed); return }
  if (!completed) return
  set({ ...watch, list: [{ id, item, addedAt: Date.now(), completedAt: Date.now() }, ...watch.list] })
  request(() => addToWatchList(item).then(() => setWatchListCompleted(id, true, myListKind(item))), { local: true }).catch(() => loadWatch())
}

export function setMyListCompleted(item, completed) {
  const entry = getMyListEntry(myListKey(item))
  if (!entry) return
  set({ ...watch, list: watch.list.map((e) => (e === entry ? { ...e, completedAt: completed ? Date.now() : null } : e)) })
  request(() => setWatchListCompleted(String(item.id), completed, myListKind(item)), { local: true }).catch(() => loadWatch())
}
