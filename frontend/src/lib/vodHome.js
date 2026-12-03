// VOD Home's tabs and rows, remembered on this device. The row list and order
// match the server's (backend/vod/home/rows.js): Settings edits the order, and
// Home reads the rows the server offers.

export const VOD_TABS = [
  { id: 'home', label: 'Home' },
  { id: 'vod', label: 'Movies' },
  { id: 'series', label: 'Series' },
]

export const ROW_TITLES = {
  continue: 'Continue Watching',
  mylist: 'My List',
  newEpisodes: 'New Episodes',
  recommended: 'Recommended for You',
  trendingMovies: 'Trending Movies',
  trendingSeries: 'Trending Series',
  recommendedAnime: 'Recommended Anime',
  trendingAnime: 'Trending Anime',
  trendingKdrama: 'Trending K-Drama',
  trendingKvariety: 'Trending Korean Variety & Reality',
  topRated: 'Top Rated',
  recentlyAdded: 'Recently Added',
}

const ROW_IDS = Object.keys(ROW_TITLES)

/** The tab VOD last opened on, or Home on a fresh device. */
export function lastVodTab() {
  try {
    const tab = localStorage.getItem('sw:vodTab')
    return VOD_TABS.some((t) => t.id === tab) ? tab : 'home'
  } catch {
    return 'home'
  }
}

export function rememberVodTab(tab) {
  try { localStorage.setItem('sw:vodTab', tab) } catch { /* not remembered */ }
}

/**
 * The viewer's row order, completed with every row it lacks. Unknown ids and
 * repeats are dropped; rows added since the order was saved go last and on.
 */
export function completeOrder(saved) {
  const order = []
  const seen = new Set()
  if (Array.isArray(saved)) {
    for (const row of saved) {
      const id = row?.id
      if (typeof id !== 'string' || !ROW_IDS.includes(id) || seen.has(id)) continue
      seen.add(id)
      order.push({ id, on: typeof row.on === 'boolean' ? row.on : true })
    }
  }
  for (const id of ROW_IDS) {
    if (!seen.has(id)) order.push({ id, on: true })
  }
  return order
}

/** Move a row by `delta` places; nothing happens at either end. */
export function moveRow(order, id, delta) {
  const from = order.findIndex((r) => r.id === id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= order.length) return order
  const next = [...order]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row)
  return next
}

export function toggleRow(order, id) {
  return order.map((r) => (r.id === id ? { ...r, on: !r.on } : r))
}

/**
 * How Home opens an item: a resume entry follows its player link, and
 * anything else opens as a title.
 */
export function openArgs(item) {
  return item?.params
    ? { kind: 'history', entry: { params: item.params } }
    : { kind: 'item', item }
}
