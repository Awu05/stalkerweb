import { invalidateChannelCache } from './lib/channelCache'
import { invalidateFavoritesCache } from './lib/useFavorites'
import { getViewerId } from './lib/viewer'

const BASE = '/api'
const TIMEOUT_MS = 30_000
export const ACCESS_REQUIRED = 'sw:access-required'
// This device's viewer was deleted on another device: App shows the picker.
export const VIEWER_GONE = 'sw:viewer-gone'
// A request someone made (not a background one) finished, answered or not:
// while asleep, App checks the status again so the badge follows the wake.
export const REQUEST_DONE = 'sw:request-done'

async function _fetch(path, opts = {}, viewer = getViewerId()) {
  const controller = new AbortController()
  const id = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const headers = viewer ? { ...opts.headers, 'X-Viewer': viewer } : opts.headers
    const r = await fetch(BASE + path, { ...opts, headers, signal: controller.signal })
    if (!r.ok) {
      const e = await r.json().catch(() => ({ error: r.statusText }))
      // Signed out (ACCESS_KEY set, cookie missing or revoked): App shows the login.
      if (r.status === 401 && e.accessRequired) window.dispatchEvent(new Event(ACCESS_REQUIRED))
      if (r.status === 409 && e.viewerGone) window.dispatchEvent(new Event(VIEWER_GONE))
      // The answer's details go with it (a 409's clash, for one).
      throw Object.assign(new Error(e.error || r.statusText), { status: r.status, body: e })
    }
    return r.json()
  } finally {
    clearTimeout(id)
    if (!opts.headers?.['X-Background'] && typeof window !== 'undefined') window.dispatchEvent(new Event(REQUEST_DONE))
  }
}

// { background: true }: asked by a timer or a poll, not by someone using the
// app — the one rule for that: it goes with X-Background: 1 and never wakes the
// server's portal session (asleep after the idle timeout, backend
// middleware/session.js). Every interval and polling loop passes it.
async function _get(path, { background = false, viewer } = {}) {
  return _fetch(path, background ? { headers: { 'X-Background': '1' } } : {}, viewer)
}

async function _post(path, body) {
  return _fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function _put(path, body, viewer) {
  return _fetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, viewer)
}

async function _delete(path) {
  return _fetch(path, { method: 'DELETE' })
}

export const getProxiedLogoUrl = (url) => {
  if (!url || !url.startsWith('http') || url.startsWith('/api/logos/render')) return url
  return `/api/logos/render?url=${encodeURIComponent(url)}`
}

// ── Access key (ACCESS_KEY) ───────────────────────────────────────────────
export const getAccessStatus = () => _get('/access/status')
export const accessLogin     = (key) => _post('/access/login', { key })
export const accessLogout    = () => _post('/access/logout', {})

// ── Auth ──────────────────────────────────────────────────────────────────
export const connect = (body) => _post('/auth/connect', body)
export const getPortalDump = ({ sessionId, redacted = true }) =>
  _get(`/auth/portal-dump?session=${encodeURIComponent(sessionId)}${redacted ? '' : '&redact=0'}`)
export const getVodMetaStatus = () => _get('/vod/meta/status', { background: true })
export const startVodMeta = () => _post('/vod/meta/start', {})
export const getVodMetaMissed = () => _get('/vod/meta/missed')
export const resolveVodMeta = (key, input) => _post('/vod/meta/missed', { key, input })
export const retryVodMeta = () => _post('/vod/meta/retry', {})
export const cancelVodMeta = () => _post('/vod/meta/cancel', {})
export const getPackages = () => _get('/packages')
export const getPackagePrice = (id, scope) =>
  _get(`/packages/${encodeURIComponent(id)}/price?scope=${encodeURIComponent(scope)}`)
export const setPackageSubscribed = (id, subscribe, quote) =>
  _post(`/packages/${encodeURIComponent(id)}`, { subscribe, confirm: true, quote })
export const getDevicePresets = () => _get('/device-presets')
export const saveDevicePreset = (name, fields) => _post('/device-presets', { name, fields })
export const deleteDevicePreset = (id) => _delete(`/device-presets/${encodeURIComponent(id)}`)
export const getDeviceDefaults = ({ mac = '', serial_number = '' } = {}) =>
  _get(`/auth/device-defaults?mac=${encodeURIComponent(mac)}&serial_number=${encodeURIComponent(serial_number)}`)
export async function disconnect() {
  const result = await _delete('/auth/disconnect')
  invalidateChannelCache()
  invalidateFavoritesCache()
  return result
}
export const getStatus = (opts) => _get('/auth/status', opts)
// Languages offered for the per-profile hide filter — union of channel genres
// and VOD categories, so portal spelling variants are each togglable.
export const getLanguages = () => _get('/channels/languages')
export const getConfig = () => _get('/auth/config')
export const saveConfig = (body) => _put('/auth/config', body)

// ── Settings ──────────────────────────────────────────────────────────────
export const getSettings = () => _get('/settings')
export const saveSettings = (body) => _post('/settings', body)

// ── Viewers ───────────────────────────────────────────────────────────────
// Each person's favorites and channel filters (backend routes/viewers.js).
// "me" is whichever viewer this device sends in X-Viewer.
export const getViewers    = () => _get('/viewers')
export const createViewer  = (body) => _post('/viewers', body)
export const updateViewer  = (id, body) => _put(`/viewers/${encodeURIComponent(id)}`, body)
export const deleteViewer  = (id) => _delete(`/viewers/${encodeURIComponent(id)}`)
export const makeViewerAdmin = (id) => _put(`/viewers/${encodeURIComponent(id)}/admin`, {})
export const getMyViewer   = (viewer) => _get('/viewers/me', { viewer })
export const saveMyFilters = (body, viewer) => _put('/viewers/me/filters', body, viewer)

// ── Profiles ──────────────────────────────────────────────────────────────
// Server-side portal connection profiles — same list on every browser/device
// talking to this container (see lib/profiles.js).
export const getProfilesRemote      = ()          => _get('/profiles')
export const createProfileRemote    = (profile)   => _post('/profiles', profile)
export const updateProfileRemote    = (id, patch) => _put(`/profiles/${id}`, patch)
export const deleteProfileRemote    = (id)        => _delete(`/profiles/${id}`)
export const setActiveProfileRemote = (id)        => _put('/profiles/active', { id })

// ── Channels & Groups ─────────────────────────────────────────────────────
export const getChannels = (group = null, refresh = false, opts) => {
  const params = new URLSearchParams()
  if (group) params.set('group', group)
  if (refresh) params.set('refresh', '1')
  return _get(`/channels?${params}`, opts)
}

export const getGroups = (refresh = false, opts) =>
  _get(`/channels/groups/all${refresh ? '?refresh=1' : ''}`, opts)

// ── EPG ───────────────────────────────────────────────────────────────────
export const getEpg = (period = 24) => _get(`/epg?period=${period}`)
export const getChannelEpg = (channelId, period = 24, opts) =>
  _get(`/epg/${channelId}?period=${period}`, opts)
export const getNowNext = (opts) => _get('/epg/now', opts)

// ── Logos ─────────────────────────────────────────────────────────────────
export const getLogos = () => _get('/logos')
export const getLogoMap = () => _get('/logos/map')
export const addLogoOverride = (name, url) => _post('/logos', { name, url })
export const deleteLogoOverride = (name) => _delete(`/logos/${encodeURIComponent(name)}`)
export const refreshLogosDb = () => _post('/logos/refresh', {})
export const getLogoStripWords = () => _get('/logos/strip')
export const addLogoStripWord = (word) => _post('/logos/strip', { word })
export const deleteLogoStripWord = (word) => _delete(`/logos/strip/${encodeURIComponent(word)}`)

// ── Favorites ─────────────────────────────────────────────────────────────
export const getFavorites = () => _get('/favorites')
export const addFavoriteChannel = (uniqueId) => _post('/favorites/channels', { uniqueId })
export const removeFavoriteChannel = (uniqueId) => _delete(`/favorites/channels/${uniqueId}`)
export const createFavoriteGroup = (name) => _post('/favorites/groups', { name })
export const renameFavoriteGroup = (id, name) => _put(`/favorites/groups/${id}`, { name })
export const deleteFavoriteGroup = (id) => _delete(`/favorites/groups/${id}`)
export const addChannelToGroup = (groupId, uniqueId) => _post(`/favorites/groups/${groupId}/channels`, { uniqueId })
export const removeChannelFromGroup = (groupId, uniqueId) => _delete(`/favorites/groups/${groupId}/channels/${uniqueId}`)

// ── STBEmu export ─────────────────────────────────────────────────────────
// Pass a profile object to export that specific profile (connected or not);
// omit it to export the currently-connected/saved config.
export async function downloadStbEmuBackup(profile) {
  const r = await fetch('/api/export/stbemu', profile ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  } : undefined)
  if (!r.ok) {
    const e = await r.json().catch(() => ({ error: r.statusText }))
    throw new Error(e.error || r.statusText)
  }
  const blob = await r.blob()
  const cd   = r.headers.get('Content-Disposition') || ''
  const m    = cd.match(/filename="([^"]+)"/)
  const name = m ? m[1] : 'stbemu.backup.json'
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url; a.download = name; a.click()
  URL.revokeObjectURL(url)
}

// ── Channel progress ──────────────────────────────────────────────────────
export const getChannelProgress = (opts) => _get('/channels/progress', opts)

// ── Channel stream health ───────────────────────────────────────────────────
// { [uniqueId]: { errors, lastError } } — recent stream-resolution failures,
// self-healing (cleared on a successful play). In-memory per server process.
export const getChannelHealth = (opts) => _get('/channels/health', opts)

// ── Favorites order ───────────────────────────────────────────────────────
export const reorderFavoriteChannels = (order) => _put('/favorites/channels/order', { order })
export const reorderFavoriteGroups   = (order) => _put('/favorites/groups/order',   { order })

// ── Stream ────────────────────────────────────────────────────────────────
export const getStreamUrl = (channelId) => _get(`/stream/${channelId}`)
// What's playing through this server now, whose, and on what (Settings → Activity).
export const getActivity = (opts) => _get('/activity', opts)
// How the server sends this stream to this device: { delivery: { mode, detail } | null } (the player's Stats).
export const getStreamDelivery = (kind, id, opts) => _get(`/activity/delivery?kind=${kind}&id=${encodeURIComponent(id)}`, opts)
// The round trip to the server, in ms (the player's Stats); null when it doesn't answer.
export async function pingServer(opts) {
  const t0 = performance.now()
  try { await _get('/health', opts); return Math.round(performance.now() - t0) } catch { return null }
}
// The links a cast device (Chromecast, Apple TV) opens itself: { url, contentType, live, reachable }.
export const getChannelCastLink = (channelId) => _get(`/stream/${encodeURIComponent(channelId)}/cast`)
// The TV left the channel: the server stops repackaging it (and lets go of its portal connection).
export const stopChannelCast = (channelId) => _delete(`/stream/${encodeURIComponent(channelId)}/cast`).catch(() => {})
export const getVodCastLink = ({ videoId, cmd = '', series = 0, seasonId = '', episodeId = '' }) => {
  const p = new URLSearchParams({ videoId: String(videoId) })
  if (cmd)       p.set('cmd', cmd)
  if (series)    p.set('series', String(series))
  if (seasonId)  p.set('seasonId', String(seasonId))
  if (episodeId) p.set('episodeId', String(episodeId))
  return _get(`/vod/cast?${p}`)
}
export const streamKeepalive = (opts) => _get('/stream/keepalive', opts)

// ── VOD progress (Continue Watching) ─────────────────────────────────────
// What the current viewer watched (backend viewers/WatchStore.js).
export const getWatch          = ()      => _get('/vod/watch')
export const saveWatch         = (entry) => _put('/vod/watch', entry)
export const removeWatchTitle  = (id)    => _delete(`/vod/watch/history/${encodeURIComponent(id)}`)
export const clearWatchHistory = ()      => _delete('/vod/watch/history')
// My List (watch later), per viewer.
export const addToWatchList        = (item)          => _put('/vod/watch/list', item)
export const removeFromWatchList   = (id, kind)            => _delete(`/vod/watch/list/${encodeURIComponent(id)}?kind=${kind}`)
export const setWatchListCompleted = (id, completed, kind) => _put(`/vod/watch/list/${encodeURIComponent(id)}/completed?kind=${kind}`, { completed })
export const setWatchedEpisode     = (key, watched)  => _put(`/vod/watch/episodes/${encodeURIComponent(key)}`, { watched })

// ── VOD ───────────────────────────────────────────────────────────────────
// The server's saved movie & series lists (backend vod/VodRefresher): status, and Refresh now.
export const getVodCacheStatus = () => _get('/vod/cache', { background: true })
export const refreshVodCache   = () => _post('/vod/cache/refresh', {})
export const retryVodCache     = () => _post('/vod/cache/retry', {})
export const cancelVodCache    = () => _post('/vod/cache/cancel', {})

// VOD Home: the viewer's rows, one row's items, a Home search, and whether
// TMDB is set up (backend routes/vodHome.js).
export const getVodHome     = ()      => _get('/vod/home', { background: true })
export function getVodHomeRow(id, page, cursor) {
  const params = new URLSearchParams()
  if (page !== undefined) params.set('page', page)
  if (cursor) params.set('cursor', cursor)
  const query = params.toString()
  return _get(`/vod/home/rows/${encodeURIComponent(id)}${query ? `?${query}` : ''}`, { background: true })
}
export const searchVodHome  = (q)     => _get(`/vod/home/search?q=${encodeURIComponent(q)}`, { background: true })
// A title's TMDB details and its similar catalogue titles: { configured, details, similar }.
export const getVodDetails  = (kind, id) => _get(`/vod/home/details/${kind === 'series' ? 'series' : 'movie'}/${encodeURIComponent(id)}`, { background: true })
export const getTmdbStatus  = ()      => _get('/vod/home/tmdb', { background: true })

export const getVodCategories = (type = 'vod') =>
  _get(`/vod/categories?type=${type}`)
// Every category, hidden ones included — for Settings → My channels.
export const getAllVodCategories = (type = 'vod') =>
  _get(`/vod/categories?type=${type}&all=1`)

// sort: 'name' (A–Z) or 'added' (newest first) — the portal's own order.
// A category's whole listing as it is read (backend routes/vod.js): titles from
// `from` on, plus loaded / total / complete.
export const getVodListing = ({ type = 'vod', category, from = 0 }) =>
  _get(`/vod/listing?${new URLSearchParams({ type, category: String(category), from: String(from) })}`)

export const getVodItems = ({ type = 'vod', category, page = 1, search = '', fav = 0, sort = 'added' }) => {
  const p = new URLSearchParams({ type, category: String(category), page: String(page), sort })
  if (search) p.set('search', search)
  if (fav)    p.set('fav', '1')
  return _get(`/vod/items?${p}`)
}

export const getVodSeasons = (showId) =>
  _get(`/vod/seasons/${showId}`)

export const getVodEpisodes = (showId, seasonId) =>
  _get(`/vod/episodes/${showId}/${seasonId}`)

export const getVodStreamUrl = ({ videoId, cmd = '', series = 0, seasonId = '', episodeId = '' }) => {
  const p = new URLSearchParams({ videoId: String(videoId) })
  if (cmd)       p.set('cmd', cmd)
  if (series)    p.set('series', String(series))
  if (seasonId)  p.set('seasonId', String(seasonId))
  if (episodeId) p.set('episodeId', String(episodeId))
  return _get(`/vod/stream?${p}`)
}

// A movie or episode as the server's skip-intro and subtitle lookups both
// take it — the same query, since both go through the same IMDb match
// (backend lib/skipSegments.js): `name` the movie's or show's title, season
// and episode numbers for an episode.
function titleQuery({ videoId, name, year = '', season = '', episode = '', movie = false }) {
  const p = new URLSearchParams({ videoId: String(videoId), name: name || '' })
  if (year)    p.set('year', String(year))
  if (season)  p.set('season', String(season))
  if (episode) p.set('episode', String(episode))
  if (movie)   p.set('movie', '1')
  return p
}

/** Skip intro / recap / credits for a movie or episode. */
export const getVodSkip = (q) => _get(`/vod/skip?${titleQuery(q)}`)
/** Online subtitles for a movie or episode. */
export const getVodSubtitles = (q) => _get(`/vod/subtitles?${titleQuery(q)}`)
/** The show's IMDb match by hand: "tt…" (or its IMDb link), "off", or null to find it by name. */
export const setVodSkipMatch = (videoId, imdbId) => _put(`/vod/skip/match/${encodeURIComponent(videoId)}`, { imdbId })

// ── Downloads (save VOD to server disk) ──────────────────────────────────
export const getDownloads     = ()       => _get('/downloads')
export const enqueueDownloads = (items)  => _post('/downloads', { items })
export const cancelDownload   = (id)     => _delete(`/downloads/${encodeURIComponent(id)}`)

// ── Live TV recordings (the server's recordings/) ─────────────────────────
export const getRecordings     = (all = false, opts) => _get(`/recordings${all ? '?all=1' : ''}`, opts)
export const scheduleRecording = (programme)   => _post('/recordings', programme)            // { channelId, channelName, title, startAt, endAt, force? }
export const recordNow         = (p)           => _post('/recordings/now', p)                // { channelId, channelName, title, endAt | null, force? }
export const stopRecording     = (id)          => _post(`/recordings/${encodeURIComponent(id)}/stop`, {})
export const deleteRecording   = (id)          => _delete(`/recordings/${encodeURIComponent(id)}`)
/**
 * A finished recording as HLS (byte ranges into its .ts file), for the player —
 * naming this device's viewer, whose channel filters the server applies to
 * someone else's recording (the player sends no X-Viewer).
 */
export const recordingStreamUrl = (id) => {
  const viewer = getViewerId()
  return `/proxy/recording/${encodeURIComponent(id)}/index.m3u8${viewer ? `?viewer=${encodeURIComponent(viewer)}` : ''}`
}

