'use strict';

// TMDB's ratings in place of the portal's, which are often empty or wrong.
//
// The catalogue is built from the saved portal lists (catalog.js), so its
// entries start with the portal's rating. While a TMDB key is set and some of
// its lists are saved, each entry's rating becomes TMDB's average for the same
// title (matched by kind, normalized name and a year within one), or 0 when
// TMDB doesn't list it — the portal's number is not trusted. Without a key the
// portal's rating is put back. Applied in place and only when the lists change,
// since the entries are shared by every viewer's view.

const { normalizeTitle, yearOf } = require('./titleMatch');
const { isAnime } = require('./recommend');
const { LIST_KINDS: TMDB_LIST_KINDS } = require('./Tmdb');

// Which kind of title each TMDB list holds; the two "known" lists are every
// title TMDB has ever told us about (Tmdb.ratingLists).
const LIST_KINDS = { ...TMDB_LIST_KINDS, knownMovies: 'movie', knownSeries: 'series', anilistMovies: 'movie', anilistSeries: 'series' };

// For an anime AniList's rating wins and TMDB's fills in; any other title is
// TMDB's, with AniList only as a last resort (a name can be shared).
const fromAnilist = (listName) => listName.startsWith('anilist');

const applied = new WeakMap();   // entries → the list arrays last applied

function ratingIndex(lists) {
  const byName = new Map();
  for (const [name, items] of Object.entries(lists)) {
    const kind = LIST_KINDS[name];
    if (!kind || !Array.isArray(items)) continue;
    for (const item of items) {
      if (!(item?.rating > 0)) continue;
      const year = Number.isFinite(item.year) ? item.year : null;
      for (const title of new Set([normalizeTitle(item.title), normalizeTitle(item.originalTitle)])) {
        if (!title) continue;
        const key = `${kind}:${title}`;
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push({ year, rating: item.rating, tmdbId: item.tmdbId ?? null, anilist: fromAnilist(name) });
      }
    }
  }
  return byName;
}

function match(entry, byName, { tmdbOnly = false } = {}) {
  const candidates = byName.get(`${entry.kind}:${normalizeTitle(entry.name)}`);
  if (!candidates) return null;
  const year = yearOf(entry);
  const anime = isAnime(entry);
  let best = null;
  for (const c of candidates) {
    if (tmdbOnly && c.anilist) continue;
    if (year !== null && c.year !== null && Math.abs(year - c.year) > 1) continue;
    const distance = year !== null && c.year !== null ? Math.abs(year - c.year) : 1;
    const priority = c.anilist === anime ? 0 : 1;
    if (!best || priority < best.priority || (priority === best.priority && distance < best.distance)) {
      best = { distance, priority, rating: c.rating, tmdbId: c.tmdbId };
    }
  }
  return best;
}

/** The TMDB id a TMDB list gives a catalogue title (null when none lists it), sparing the details call a search. */
function tmdbIdFor(entry, lists) {
  return (lists && match(entry, ratingIndex(lists), { tmdbOnly: true })?.tmdbId) || null;
}

function sameLists(a, b) {
  const keys = Object.keys(a ?? {});
  return !!a && !!b && keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * Sets every entry's (and alternate's) rating from the saved TMDB / AniList
 * lists, or back to the portal's when there are none. `strict` (a TMDB key is
 * set): a title no list rates gets 0, the portal's number isn't trusted.
 * Without it (only AniList) titles it doesn't rate keep the portal's.
 */
function applyTmdbRatings(entries, lists, { strict = true } = {}) {
  const previous = applied.get(entries);
  const current = lists && Object.keys(lists).length ? { ...lists } : null;
  if (!previous && !current) return;                                 // portal ratings, untouched
  if (previous && current && previous.strict === strict && sameLists(previous.lists, current)) return;   // nothing new
  applied.set(entries, current ? { lists: current, strict } : null);

  const byName = current ? ratingIndex(current) : null;
  const set = (entry) => {
    entry.portalRating ??= entry.rating;
    // A title opened before has its own rating from its details; that wins.
    entry.rating = !byName ? entry.portalRating : entry.detailRating ?? (match(entry, byName)?.rating ?? (strict ? 0 : entry.portalRating));
  };
  for (const entry of entries) {
    set(entry);
    for (const alternate of entry.alternates ?? []) set(alternate);
  }
}

module.exports = { applyTmdbRatings, tmdbIdFor };
