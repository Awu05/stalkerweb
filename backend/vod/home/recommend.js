'use strict';

// Recommendations and anime, for VOD Home.
//
// The viewer's taste is what they finished, are watching, played before and
// saved to My List, looked up in the same catalogue index the rows read. It
// counts genres, directors, actors and categories, so a viewer of French
// crime dramas gets more of those and not merely more of the same show. The
// scoring is a fixed, transparent formula: no model, no per-viewer training,
// and the same answer on every device.

const { titleKeyOf } = require('./catalog');
const { titleIdentity, uniqueTitles } = require('./titleMatch');

const titleIdOf = (key) => String(key).split(':')[0];
const watchKind = (key) => String(key ?? '').includes(':') ? 'series' : 'movie';
const listKind = (item) => item?.isSeries || item?.episodes?.length ? 'series' : 'movie';

function watchedTitles(watch, byTitle) {
  const watched = new Set();
  const series = new Set((watch.watchedEpisodes ?? []).map(titleIdOf));
  const finished = new Map((watch.history ?? []).filter((entry) => entry.finished).map((entry) => [String(entry.id), watchKind(entry.key)]));
  for (const value of watch.watched ?? []) {
    const id = String(value);
    const movie = titleKeyOf('movie', id);
    const show = titleKeyOf('series', id);
    if (series.has(id) || finished.get(id) === 'series') watched.add(show);
    if (finished.get(id) === 'movie') watched.add(movie);
    if (series.has(id) || finished.has(id)) continue;
    if (byTitle.has(movie) !== byTitle.has(show)) watched.add(byTitle.has(movie) ? movie : show);
  }
  return watched;
}

function seenTitles(watch, byTitle) {
  const ids = watchedTitles(watch, byTitle);
  for (const p of watch.progress ?? []) ids.add(titleKeyOf(watchKind(p.key), titleIdOf(p.key)));
  for (const h of watch.history ?? []) ids.add(titleKeyOf(watchKind(h.key), h.id ?? titleIdOf(h.key)));
  for (const l of watch.list ?? []) ids.add(titleKeyOf(listKind(l.item), l.id));
  return ids;
}

// Genres are compared case-insensitively: a portal is not consistent about
// "Drama" and "DRAMA". Directors and actors are only trimmed — names keep
// their case.
const genreKey = (g) => String(g ?? '').trim().toLowerCase();

const bump = (map, key, weight) => {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + weight);
};

/**
 * What the viewer likes, counted from the titles in their watch data:
 * watched and My List weigh 2, history and resume points 1 — a title in
 * several places adds up. `size` is the number of distinct titles found, so
 * the caller can tell an empty taste from a real one.
 */
function tasteOf(watch, byTitle) {
  const genres = new Map();
  const directors = new Map();
  const actors = new Map();
  const categories = new Map();
  const found = new Set();

  const add = (id, weight) => {
    const entry = byTitle.get(id);
    if (!entry) return;   // a title the saved lists no longer have
    found.add(id);
    for (const g of entry.genres ?? []) bump(genres, genreKey(g), weight);
    bump(directors, String(entry.director ?? '').trim(), weight);
    // A portal lists actors as one comma-separated line; the first five are
    // the names viewers recognise, and counting all thirty would wash them out.
    const names = String(entry.actors ?? '').split(',').map((a) => a.trim()).filter(Boolean).slice(0, 5);
    for (const a of names) bump(actors, a, weight);
    bump(categories, entry.categoryKey, weight);
  };

  for (const key of watchedTitles(watch, byTitle)) add(key, 2);
  for (const l of watch.list ?? []) add(titleKeyOf(listKind(l.item), l.id), 2);
  for (const h of watch.history ?? []) add(titleKeyOf(watchKind(h.key), h.id ?? titleIdOf(h.key)), 1);
  for (const p of watch.progress ?? []) add(titleKeyOf(watchKind(p.key), titleIdOf(p.key)), 1);

  return { size: found.size, genres, directors, actors, categories };
}

const maxValue = (map) => {
  let max = 0;
  for (const v of map.values()) if (v > max) max = v;
  return max;
};

// 0 for a key the viewer has no taste for, 0..1 for the rest; an empty map
// shares nothing, so the division by its maximum must not happen.
const share = (map, key, max) => (!key || !max ? 0 : (map.get(key) ?? 0) / max);

/**
 * The titles to offer, best first.
 *
 * Candidates are everything `only` allows that the viewer has not finished,
 * started, played or saved. With fewer than two known titles there is no
 * taste to go by, so the best rated (then newest) lead. Otherwise each title
 * scores its category, genres, director, actors, rating and recency. A title
 * with no taste match at all comes after every title that has one, so the row
 * is not padded with random titles ahead of the matches.
 */
function recommend(entries, watch, byTitle, {
  limit = 40, only = () => true, excluded = [], nowYear = new Date().getFullYear(),
} = {}) {
  const seen = seenTitles(watch, byTitle);
  const identities = new Set(excluded);
  for (const key of seen) {
    const entry = byTitle.get(key);
    if (entry) identities.add(titleIdentity(entry));
  }
  const taste = tasteOf(watch, byTitle);
  const candidates = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => only(entry) && !seen.has(titleKeyOf(entry.kind, entry.id)));

  if (taste.size < 2) {
    candidates.sort((a, b) => (b.entry.rating - a.entry.rating)
      || (Number(b.entry.year) - Number(a.entry.year))
      || (a.index - b.index));
    return uniqueTitles(candidates.map(({ entry }) => entry), limit, identities);
  }

  const maxGenre = maxValue(taste.genres);
  const maxDirector = maxValue(taste.directors);
  const maxActor = maxValue(taste.actors);
  const maxCategory = maxValue(taste.categories);
  const actorsOf = (entry) => String(entry.actors ?? '').split(',').map((a) => a.trim()).filter(Boolean).slice(0, 5);

  const scored = candidates.map(({ entry, index }) => {
    const genreScore = entry.genres?.length
      ? entry.genres.reduce((sum, g) => sum + share(taste.genres, genreKey(g), maxGenre), 0) / entry.genres.length
      : 0;
    const actorScore = actorsOf(entry).reduce((sum, a) => sum + share(taste.actors, a, maxActor), 0);
    const tasteScore =
      3 * share(taste.categories, entry.categoryKey, maxCategory)
      + 2 * genreScore
      + 1 * share(taste.directors, String(entry.director ?? '').trim(), maxDirector)
      + 0.5 * Math.min(4, actorScore);
    const score = tasteScore
      + 0.5 * ((Number(entry.rating) || 0) / 10)
      + (Number(entry.year) >= nowYear - 2 ? 0.3 : 0);
    return { entry, index, score, tasteScore };
  });

  scored.sort((a, b) => {
    if ((a.tasteScore > 0) !== (b.tasteScore > 0)) return a.tasteScore > 0 ? -1 : 1;
    return (b.score - a.score)
      || (b.entry.rating - a.entry.rating)
      || (a.index - b.index);
  });
  return uniqueTitles(scored.map(({ entry }) => entry), limit, identities);
}

/**
 * Is this title anime? A TMDB anime list says so, or the portal puts it in a
 * category with "anime" in its name, or a genre says "Anime". "Animation" is
 * a genre on many children's films and is not anime by itself.
 */
function isAnime(entry, tmdbAnimeKeys = new Set()) {
  return tmdbAnimeKeys.has(entry.key)
    || /\banime\b/i.test(entry.categoryTitle ?? '')
    || (entry.genres ?? []).some((g) => /\banime\b/i.test(g));
}

module.exports = { titleIdOf, watchKind, listKind, watchedTitles, recommend, isAnime };
