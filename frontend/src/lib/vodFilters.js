// Filters for the VOD page (genre, country, movie or series, length, year,
// rating, recently added, HD, not watched yet), applied to a category's whole listing — the portal can only
// search and sort, so the page reads every title (/api/vod/listing) and
// filters them here.

export const NO_FILTERS = { genre: '', country: '', kind: '', length: '', year: '', minRating: 0, addedDays: 0, hd: false, unwatched: false }

export const filtersActive = (f) =>
  !!(f.genre || f.country || f.kind || f.length || f.year || f.minRating || f.addedDays || f.hd || f.unwatched)

// Length choices, in minutes (a movie's running time; shows have none to go by).
export const LENGTHS = [
  { id: 'short', label: 'Under 90 min', test: (m) => m < 90 },
  { id: 'medium', label: '90 – 120 min', test: (m) => m >= 90 && m <= 120 },
  { id: 'long', label: 'Over 2 hours', test: (m) => m > 120 },
]

// A title's countries: the portal's "Japan, United States of America" as a list.
export const countriesOf = (item) =>
  String(item.country ?? '').split(',').map((c) => c.trim()).filter(Boolean)

// '2020s', '2010s' … '1980s', 'Older' for anything before 1980, or null.
export function decadeOf(year) {
  const y = parseInt(year, 10)
  if (!Number.isFinite(y) || y < 1900) return null
  return y < 1980 ? 'Older' : `${Math.floor(y / 10) * 10}s`
}

// The year filter holds a year ("2025") or, when a category spans many, a
// decade ("2010s", "Older").
const isDecade = (sel) => sel === 'Older' || /s$/.test(sel)
function yearMatches(item, sel) {
  if (isDecade(sel)) return decadeOf(item.year) === sel
  return String(parseInt(item.year, 10)) === sel
}

// "2026-10-05 10:00:00" (the portal's local time) → ms, or NaN.
const addedAt = (item) => Date.parse(String(item.added || '').replace(' ', 'T'))

const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' })

// Sort choices. Only A–Z and Newest are the portal's own; the rest need the
// category's whole listing, which the page reads for them like it does for a filter.
export const SORTS = [
  { id: 'name', label: 'A–Z' },
  { id: 'nameDesc', label: 'Z–A' },
  { id: 'added', label: 'Newest added' },
  { id: 'year', label: 'Year, newest' },
  { id: 'yearOld', label: 'Year, oldest' },
  { id: 'rating', label: 'Rating' },
  { id: 'length', label: 'Length, shortest' },
  { id: 'lengthDesc', label: 'Length, longest' },
]
export const isSortId = (id) => SORTS.some((s) => s.id === id)
export const portalSort = (id) => (id === 'added' ? 'added' : 'name')
export const needsListing = (id) => id !== 'name' && id !== 'added'

// Titles with no value for the sort go last, by name.
function byNumber(list, value, descending) {
  return list.sort((a, b) => {
    const va = value(a), vb = value(b)
    const na = !(va > 0), nb = !(vb > 0)
    if (na || nb) return Number(na) - Number(nb) || byName(a, b)
    return (descending ? vb - va : va - vb) || byName(a, b)
  })
}

export function sortVodItems(items, sort) {
  const list = [...items]
  const year = (i) => parseInt(i.year, 10)
  const minutes = (i) => Number(i.durationMin)
  switch (sort) {
    case 'added':
      // Newest first; titles without a date last, by name.
      return list.sort((a, b) => {
        const ta = addedAt(a), tb = addedAt(b)
        if (Number.isNaN(ta) || Number.isNaN(tb)) return Number.isNaN(ta) - Number.isNaN(tb) || byName(a, b)
        return tb - ta
      })
    case 'nameDesc': return list.sort((a, b) => byName(b, a))
    case 'year': return byNumber(list, year, true)
    case 'yearOld': return byNumber(list, year, false)
    case 'rating': return byNumber(list, (i) => Number(i.rating), true)
    case 'length': return byNumber(list, minutes, false)
    case 'lengthDesc': return byNumber(list, minutes, true)
    default: return list.sort(byName)
  }
}

// What a search looks in: the name, the cast and the director.
const searchText = (item) => `${item.name ?? ''}
${item.actors ?? ''}
${item.director ?? ''}`.toLowerCase()

/**
 * The titles that pass every filter. `watched` holds the ids of titles started
 * or finished (lib/vodProgress.js); `search` matches part of the name.
 */
export function applyVodFilters(items, f, { now = Date.now(), watched = new Set(), search = '' } = {}) {
  const q = search.trim().toLowerCase()
  const since = f.addedDays ? now - f.addedDays * 24 * 60 * 60 * 1000 : null
  return items.filter((item) => {
    if (q && !searchText(item).includes(q)) return false
    if (f.genre && !(item.genres ?? []).includes(f.genre)) return false
    if (f.country && !countriesOf(item).includes(f.country)) return false
    if (f.kind && (f.kind === 'series') !== !!item.isSeries) return false
    if (f.length) {
      const minutes = Number(item.durationMin)
      if (!(minutes > 0) || !LENGTHS.find((l) => l.id === f.length)?.test(minutes)) return false
    }
    if (f.year && !yearMatches(item, f.year)) return false
    if (f.minRating && !(item.rating >= f.minRating)) return false
    if (since !== null && !(addedAt(item) >= since)) return false
    if (f.hd && !item.isHD) return false
    if (f.unwatched && watched.has(String(item.id))) return false
    return true
  })
}

const DECADE_ORDER = (d) => (d === 'Older' ? -1 : parseInt(d, 10))

// Up to this many different years, the year filter lists each one; more, and
// it lists decades instead.
const MAX_SINGLE_YEARS = 12

// What the titles offer: genres and years (or decades) present, and whether
// any carry a rating or an HD flag — a filter with nothing to pick isn't shown.
export function filterOptions(items) {
  const genres = new Set()
  const countries = new Set()
  const kinds = new Set()
  let hasDuration = false
  const years = new Set()
  const decades = new Set()
  let hasRating = false
  let hasHD = false
  for (const item of items) {
    for (const g of item.genres ?? []) genres.add(g)
    for (const c of countriesOf(item)) countries.add(c)
    kinds.add(item.isSeries ? 'series' : 'movie')
    if (Number(item.durationMin) > 0) hasDuration = true
    const d = decadeOf(item.year)
    if (d) { decades.add(d); years.add(String(parseInt(item.year, 10))) }
    if (item.rating > 0) hasRating = true
    if (item.isHD) hasHD = true
  }
  return {
    genres: [...genres].sort((a, b) => a.localeCompare(b)),
    countries: [...countries].sort((a, b) => a.localeCompare(b)),
    hasBothKinds: kinds.size > 1,
    hasDuration,
    years: years.size <= MAX_SINGLE_YEARS
      ? [...years].sort((a, b) => b - a)
      : [...decades].sort((a, b) => DECADE_ORDER(b) - DECADE_ORDER(a)),
    hasRating,
    hasHD,
  }
}
