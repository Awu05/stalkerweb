'use strict';

// Apply saved provider ratings to the shared catalogue when the lists change.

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
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

// With a TMDB key, titles without an external score stay unrated.
function applyTmdbRatings(entries, lists, { strict = true } = {}) {
  const previous = applied.get(entries);
  const current = { ...lists };
  if (!previous && !strict && !Object.keys(current).length) return;
  if (previous?.strict === strict && sameLists(previous.lists, current)) return;
  applied.set(entries, { lists: current, strict });

  const byName = ratingIndex(current);
  const set = (entry) => {
    entry.portalRating ??= entry.rating;
    entry.rating = entry.detailRating ?? match(entry, byName)?.rating ?? (strict ? 0 : entry.portalRating);
  };
  for (const entry of entries) {
    set(entry);
    for (const alternate of entry.alternates ?? []) set(alternate);
  }
}

module.exports = { applyTmdbRatings, tmdbIdFor };
