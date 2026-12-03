// Where a viewer is in a show: what Continue plays, how an episode is named on
// a tile, and how much of a season is watched. Mirrored on Android
// (data/repo/SeriesProgress.kt) — keep the two in step.
//
// Keys are the watch keys "showId:seasonId:episodeId" (vodProgress makeVodKey).

const keyOf = (showId, season, episode) => `${showId}:${season.id}:${episode.episodeId}`

export function isSeriesTitle(item) {
  return item.kind === 'series' || !!item.isSeries || item.episodes?.length > 0
}

// A key's season and episode. Some portals' ids have colons of their own
// ("123:2", "123:2:5"), so the key is matched against the show's seasons, not
// just split; the plain split is the fallback.
const parts = (key, showId, seasons) => {
  const k = String(key)
  const rest = k.startsWith(`${showId}:`) ? k.slice(String(showId).length + 1) : null
  if (rest != null) {
    const season = seasons
      .filter((s) => rest.startsWith(`${s.id}:`))
      .sort((a, b) => String(b.id).length - String(a.id).length)[0]
    if (season) return { seasonId: String(season.id), episodeId: rest.slice(String(season.id).length + 1) }
  }
  const [, seasonId = '', episodeId = ''] = k.split(':')
  return { seasonId, episodeId }
}

/**
 * The titles the viewer has started: finished, in Recently watched, with a
 * resume point, or with an episode ticked. One rule for the "Not watched"
 * filter and for where a show's sheet opens (the apps' SeriesProgress.kt too).
 */
export function startedTitleIds({ watched = [], history = [], progress = [], watchedEpisodes = [] } = {}) {
  const ids = new Set(watched.map(String))
  for (const e of history) ids.add(String(e.id))
  for (const e of progress) ids.add(String(e.key).split(':')[0])
  for (const k of watchedEpisodes) ids.add(String(k).split(':')[0])
  return ids
}

/**
 * Whether the viewer has started a show (startedTitleIds). Only then does its
 * sheet open at Continue's season — a show not started opens at its seasons.
 */
export function hasWatchedShow({ showId, ...lists }) {
  return startedTitleIds(lists).has(String(showId))
}

/**
 * What Continue does for a show:
 * - the episode last played, unfinished → resume it;
 * - finished → the next episode not yet watched, into the next seasons;
 * - never played → the first episode not yet watched.
 * Returns { action: 'resume' | 'play', season, episode }, { needs: seasonId }
 * when a season's episodes must be loaded to know, or null once everything
 * after the last one played is watched.
 */
export function continueTarget({ showId, seasons, episodesBySeason, history = [], progress = [], watchedEpisodes = [] }) {
  const id = String(showId)
  const watched = new Set(watchedEpisodes)
  // "Resume" only where there's a point to resume from (it can drop off the list): else it plays from the start.
  const resumable = new Set(progress.map((e) => String(e.key)))
  const locate = (key) => {
    const { seasonId, episodeId } = parts(key, id, seasons)
    const season = seasons.find((s) => String(s.id) === seasonId)
    if (!season) return null
    const eps = episodesBySeason[season.id]
    if (!eps) return { needs: season.id }
    const episode = eps.find((e) => String(e.episodeId) === episodeId)
    return episode ? { action: resumable.has(String(key)) ? 'resume' : 'play', season, episode } : null
  }

  let after = null
  const last = history.find((e) => String(e.id) === id && String(e.key).includes(':'))
  if (last) {
    if (!last.finished && !watched.has(String(last.key))) {
      const found = locate(last.key)
      if (found) return found
    }
    after = parts(last.key, id, seasons)
  } else {
    const point = progress.find((e) => String(e.key).startsWith(`${id}:`) && !watched.has(String(e.key)))
    if (point) {
      const found = locate(point.key)
      if (found) return found
    }
  }

  // The next one not watched, from after the last played (or from the start).
  let si = after ? seasons.findIndex((s) => String(s.id) === after.seasonId) : 0
  if (si < 0) { si = 0; after = null }
  for (let i = si; i < seasons.length; i++) {
    const eps = episodesBySeason[seasons[i].id]
    if (!eps) return { needs: seasons[i].id }
    const from = after && i === si ? eps.findIndex((e) => String(e.episodeId) === after.episodeId) + 1 : 0
    for (let j = from; j < eps.length; j++) {
      if (!watched.has(keyOf(id, seasons[i], eps[j]))) return { action: 'play', season: seasons[i], episode: eps[j] }
    }
  }
  return null
}

/** A season's number, or the one in its name ("Season 4") when the portal leaves it out. */
export function seasonNoOf(season) {
  const n = String(season?.seasonNumber ?? '').trim()
  if (n) return n
  return /(\d+)/.exec(season?.name || '')?.[1] || ''
}

// "Episode 5", or nothing: no title of its own.
const isPlaceholder = (name, episode) => {
  const n = String(name || '').trim()
  return !n || /^episode\s*\d+$/i.test(n) || (!!episode && n === String(episode))
}

/** "S2 · E5 · The Long Night"; "S2 · E5" for an episode with no title of its own. */
export function episodeLabel({ season = '', episode = '', name = '' }) {
  const out = []
  if (season) out.push(`S${season}`)
  if (episode && episode !== '0') out.push(`E${episode}`)
  if (!isPlaceholder(name, episode)) out.push(String(name).trim())
  return out.join(' · ') || String(name || '').trim()
}

/** An episode in a list: "E11 · Narrow-Minded" — its number too, so the right one is picked; "Episode 11" with no title of its own. */
export function episodeRowLabel(ep) {
  const n = String(ep?.seriesNumber ?? '').trim()
  const name = String(ep?.name ?? '').trim()
  if (isPlaceholder(name, n)) return n ? `Episode ${n}` : name
  return n ? `E${n} · ${name}` : name
}

/**
 * A Recently watched entry's episode, from its player link. Links saved before
 * the season was kept are looked up in `seasonNos` ("showId:seasonId" →
 * number, from the show's seasons); not found, the episode as before.
 */
export function historyEpisodeLabel(entry, seasonNos = {}) {
  const q = new URLSearchParams(entry?.params || '')
  const season = q.get('season') || seasonNos[`${q.get('videoId')}:${q.get('seasonId')}`] || ''
  if (!season) return entry?.episodeTitle || ''
  return episodeLabel({ season, episode: q.get('series') || '', name: entry.episodeTitle || '' })
}

/** How many of a season's episodes are watched. */
export function watchedInSeason(watchedEpisodes, showId, seasonId) {
  const prefix = `${showId}:${seasonId}:`
  return watchedEpisodes.filter((k) => String(k).startsWith(prefix)).length
}

/** How many of these episodes (a season's, as listed now) are watched. */
export function watchedOfEpisodes(watchedEpisodes, showId, seasonId, episodes) {
  const w = new Set(watchedEpisodes)
  return episodes.filter((e) => w.has(`${showId}:${seasonId}:${e.episodeId}`)).length
}

/** "Watched", "2 of 3" (its episodes known), "2 watched", or nothing. */
export function seasonWatchedLabel(count, total) {
  if (!count) return ''
  if (total) return count >= total ? 'Watched' : `${count} of ${total}`
  return `${count} watched`
}

/** The show whose seasons a Recently watched entry needs looked up (an episode saved without its season), or null. */
export function seasonLookupFor(entry) {
  const q = new URLSearchParams(entry?.params || '')
  return q.get('seasonId') && !q.get('season') ? q.get('videoId') || null : null
}
