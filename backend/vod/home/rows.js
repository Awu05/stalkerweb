'use strict';

// The rows of VOD Home: what each one holds, in what order, and how a viewer's
// saved order is completed.
//
// Every row starts from the viewer's visible catalogue entries (routes/vodHome
// builds them), so a hidden category, language or adult title is absent from
// every row. Watch data can name a title the saved lists no longer have: that
// is kept — the viewer is mid-way through something we can still play — while
// a title the catalogue knows but the viewer hid is dropped. TMDB rows only
// exist while there is a TMDB key.

const { titleIdOf, tasteOf, recommend, isAnime } = require('./recommend');
const { matchToCatalog } = require('./titleMatch');

const MAX_ITEMS = 40;   // what one row may send; the apps scroll a strip

// The default order and titles. A viewer's Settings may reorder these and
// switch them off; new rows are appended on, so an older saved order still
// works after a release adds one.
const ROWS = [
  { id: 'continue', title: 'Continue Watching' },
  { id: 'mylist', title: 'My List' },
  { id: 'newEpisodes', title: 'New Episodes' },
  { id: 'recommended', title: 'Recommended for You' },
  { id: 'trendingMovies', title: 'Trending Movies' },
  { id: 'trendingSeries', title: 'Trending Series' },
  { id: 'recommendedAnime', title: 'Recommended Anime' },
  { id: 'trendingAnime', title: 'Trending Anime' },
  { id: 'topRated', title: 'Top Rated' },
  { id: 'recentlyAdded', title: 'Recently Added' },
  { id: 'recentlyWatched', title: 'Recently Watched' },
];

const ROW_IDS = new Set(ROWS.map((r) => r.id));
const TMDB_ROWS = new Set(['trendingMovies', 'trendingSeries', 'trendingAnime']);

/**
 * The viewer's row order, completed with every row they have not saved yet.
 *
 * A saved file can be old, hand-edited or damaged, so anything but a known id
 * is ignored; a repeated id keeps its first place. Rows added since the order
 * was saved go last and on, which is what a viewer expects after an update.
 */
function rowOrderOf(saved) {
  const order = [];
  const seen = new Set();
  if (Array.isArray(saved)) {
    for (const row of saved) {
      const id = row?.id;
      if (typeof id !== 'string' || !ROW_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      order.push({ id, on: typeof row.on === 'boolean' ? row.on : true });
    }
  }
  for (const row of ROWS) {
    if (!seen.has(row.id)) order.push({ id: row.id, on: true });
  }
  return order;
}

/** The rows a request can offer: the three Trending ones need TMDB. */
function rowsAvailable(ctx = {}) {
  const ids = new Set(ROW_IDS);
  if (!ctx.tmdbLists) for (const id of TMDB_ROWS) ids.delete(id);
  return ids;
}

// A title the catalogue does not know is kept (there is nothing to hide);
// one it knows is shown only when the viewer's filters let it through.
const watchTitleVisible = (id, byId, visibleIds) => !byId.has(String(id)) || visibleIds.has(String(id));

/**
 * The Home item's fields, copied from a catalogue entry (or a watch entry when
 * the catalogue no longer has the title), plus what the row adds: a line, the
 * player link, a progress bar, or the finished mark.
 */
function toItem(entry, extra = {}) {
  return {
    key: entry.key,
    id: String(entry.id),
    type: entry.type ?? 'vod',
    kind: entry.kind ?? 'movie',
    isSeries: !!entry.isSeries,
    name: String(entry.name ?? ''),
    year: String(entry.year ?? ''),
    isHD: !!entry.isHD,
    rating: Number(entry.rating) || 0,
    genres: Array.isArray(entry.genres) ? entry.genres : [],
    screenshotUrl: entry.screenshotUrl ?? null,
    cmd: String(entry.cmd ?? ''),
    categoryId: entry.categoryId == null ? '' : String(entry.categoryId),
    episodes: Array.isArray(entry.episodes) ? entry.episodes : [],
    durationMin: Number(entry.durationMin) || 0,
    description: String(entry.description ?? ''),
    director: String(entry.director ?? ''),
    actors: String(entry.actors ?? ''),
    added: String(entry.added ?? ''),
    line: null,
    params: null,
    progress: null,
    finished: false,
    ...extra,
  };
}

// The player link carries the episode's numbers: "season=2&series=5". A
// portal that omits one still gets the other ("S2", "E5") rather than a blank.
function episodeLine(params) {
  const q = new URLSearchParams(String(params ?? ''));
  const season = q.get('season');
  const episode = q.get('series');
  const parts = [];
  if (season) parts.push(`S${season}`);
  if (episode) parts.push(`E${episode}`);
  return parts.length ? parts.join(' · ') : null;
}

// A movie's remaining time, rounded to the nearest minute. Without a duration
// there is nothing honest to say, so the line is left empty.
function minutesLeft(position, duration) {
  const total = Number(duration) || 0;
  if (total <= 0) return null;
  return `${Math.max(1, Math.round((total - (Number(position) || 0)) / 60))} min left`;
}

/** One Continue Watching item: the catalogue's title when known, else the progress entry. */
function continueItem(p, { byId = new Map(), visibleIds = new Set() } = {}) {
  const titleId = titleIdOf(p.key);
  if (!watchTitleVisible(titleId, byId, visibleIds)) return null;
  const episode = String(p.key).includes(':');
  const entry = byId.get(titleId) ?? {
    key: `progress:${p.key}`,
    id: titleId,
    type: 'vod',
    kind: episode ? 'series' : 'movie',
    isSeries: episode,
    name: p.title ?? '',
    year: '',
    genres: [],
    director: '',
    actors: '',
    rating: 0,
    added: '',
    isHD: false,
    episodes: [],
    durationMin: p.duration ? Math.round(Number(p.duration) / 60) : 0,
    cmd: '',
    description: '',
    screenshotUrl: p.screenshotUrl || null,
    categoryId: '',
  };
  return toItem(entry, {
    key: `progress:${p.key}`,
    params: p.params || null,
    progress: p.duration ? (Number(p.position) || 0) / Number(p.duration) : null,
    line: episode
      ? (episodeLine(p.params) ?? (p.episodeTitle || null))
      : minutesLeft(p.position, p.duration),
  });
}

/** One My List item, from the list entry (the catalogue's copy when it has one). */
function listItem(l, { byId = new Map(), visibleIds = new Set() } = {}) {
  const saved = l.item ?? {};
  const id = String(l.id ?? saved.id ?? '');
  if (!id || !watchTitleVisible(id, byId, visibleIds)) return null;
  const entry = byId.get(id) ?? {
    key: `list:${id}`,
    id,
    type: 'vod',
    kind: saved.isSeries || saved.episodes?.length ? 'series' : 'movie',
    isSeries: !!(saved.isSeries || saved.episodes?.length),
    name: saved.name ?? '',
    year: saved.year ?? '',
    genres: saved.genres,
    director: saved.director,
    actors: saved.actors,
    rating: saved.rating,
    added: saved.added,
    isHD: saved.isHD,
    episodes: saved.episodes,
    durationMin: saved.durationMin,
    cmd: saved.cmd,
    description: saved.description,
    screenshotUrl: saved.screenshotUrl || null,
    categoryId: '',
  };
  return toItem(entry, { key: `list:${id}` });
}

/** One Recently Watched item; a finished title keeps no progress bar. */
function historyItem(h, { byId = new Map(), visibleIds = new Set() } = {}) {
  const id = String(h.id ?? titleIdOf(h.key));
  if (!watchTitleVisible(id, byId, visibleIds)) return null;
  const episode = String(h.key ?? '').includes(':');
  const entry = byId.get(id) ?? {
    key: `history:${id}`,
    id,
    type: 'vod',
    kind: episode ? 'series' : 'movie',
    isSeries: episode,
    name: h.title ?? '',
    year: '',
    genres: [],
    director: '',
    actors: '',
    rating: 0,
    added: '',
    isHD: false,
    episodes: [],
    durationMin: h.duration ? Math.round(Number(h.duration) / 60) : 0,
    cmd: '',
    description: '',
    screenshotUrl: h.screenshotUrl || null,
    categoryId: '',
  };
  const finished = !!h.finished;
  return toItem(entry, {
    key: `history:${id}`,
    params: h.params || null,
    progress: finished || !h.duration ? null : (Number(h.position) || 0) / Number(h.duration),
    finished,
    line: episode ? (episodeLine(h.params) ?? (h.episodeTitle || null)) : null,
  });
}

// The TMDB anime lists matched to the catalogue, as one set of entry keys: a
// title only some viewers' lists call "anime" still belongs in the row.
function animeKeysOf(tmdb, entries) {
  const keys = new Set();
  if (!tmdb) return keys;
  for (const e of matchToCatalog(tmdb.animeMovies ?? [], entries, 'movie')) keys.add(e.key);
  for (const e of matchToCatalog(tmdb.animeSeries ?? [], entries, 'series')) keys.add(e.key);
  return keys;
}

/**
 * One row's items, at most 40, in the order the row promises. An unknown id is
 * an empty row rather than an error: a newer app may ask for a row this server
 * does not have yet.
 */
function buildRow(id, ctx = {}) {
  const entries = Array.isArray(ctx.entries) ? ctx.entries : [];
  const byId = ctx.byId instanceof Map ? ctx.byId : new Map(entries.map((e) => [e.id, e]));
  const visibleIds = ctx.visibleIds instanceof Set ? ctx.visibleIds : new Set(entries.map((e) => e.id));
  const watch = ctx.watch ?? {};
  const tmdb = ctx.tmdbLists ?? null;
  const watchCtx = { byId, visibleIds };

  switch (id) {
    case 'continue': {
      const items = [];
      const seen = new Set();
      for (const p of watch.progress ?? []) {
        if (!p?.key) continue;
        const titleId = titleIdOf(p.key);
        // The newest resume point of a show wins; older episodes of it follow
        // in watch order, not in the row.
        if (seen.has(titleId)) continue;
        seen.add(titleId);
        const item = continueItem(p, watchCtx);
        if (item) items.push(item);
        if (items.length === MAX_ITEMS) break;
      }
      return items;
    }

    case 'mylist': {
      const items = [];
      for (const l of watch.list ?? []) {
        if (l.completedAt) continue;   // Completed is a separate list in the app
        const item = listItem(l, watchCtx);
        if (item) items.push(item);
        if (items.length === MAX_ITEMS) break;
      }
      return items;
    }

    case 'newEpisodes': {
      const items = [];
      for (const found of ctx.newEpisodes ?? []) {
        if (!found?.entry) continue;
        // New Episodes is built from the whole catalogue (every viewer's shows),
        // so this row applies the viewer's filters itself.
        if (!watchTitleVisible(found.entry.id, byId, visibleIds)) continue;
        items.push(toItem(found.entry, { line: found.line ?? null }));
        if (items.length === MAX_ITEMS) break;
      }
      return items;
    }

    case 'recommended':
      return recommend(entries, watch, tasteOf(watch, byId), { limit: MAX_ITEMS })
        .map((e) => toItem(e));

    case 'recommendedAnime': {
      const animeKeys = animeKeysOf(tmdb, entries);
      return recommend(entries, watch, tasteOf(watch, byId), {
        limit: MAX_ITEMS,
        only: (e) => isAnime(e, animeKeys),
      }).map((e) => toItem(e));
    }

    case 'trendingMovies':
      return tmdb
        ? matchToCatalog(tmdb.trendingMovies ?? [], entries, 'movie').slice(0, MAX_ITEMS).map((e) => toItem(e))
        : [];

    case 'trendingSeries':
      return tmdb
        ? matchToCatalog(tmdb.trendingSeries ?? [], entries, 'series').slice(0, MAX_ITEMS).map((e) => toItem(e))
        : [];

    case 'trendingAnime': {
      if (!tmdb) return [];
      const series = matchToCatalog(tmdb.animeSeries ?? [], entries, 'series');
      const movies = matchToCatalog(tmdb.animeMovies ?? [], entries, 'movie');
      const items = [];
      // Series lead, a show then a film, so a strip is not all one kind while
      // both lists have matches.
      for (let i = 0; i < Math.max(series.length, movies.length); i++) {
        if (series[i]) items.push(toItem(series[i]));
        if (movies[i]) items.push(toItem(movies[i]));
      }
      return items.slice(0, MAX_ITEMS);
    }

    case 'topRated': {
      const finished = new Set((watch.watched ?? []).map(String));
      return entries
        .filter((e) => Number(e.rating) >= 7 && !finished.has(String(e.id)))
        .sort((a, b) => (Number(b.rating) - Number(a.rating))
          || (Number(b.year) - Number(a.year)))
        .slice(0, MAX_ITEMS)
        .map((e) => toItem(e));
    }

    case 'recentlyAdded':
      return entries
        .filter((e) => e.added)
        .sort((a, b) => (a.added < b.added ? 1 : a.added > b.added ? -1 : 0))
        .slice(0, MAX_ITEMS)
        .map((e) => toItem(e));

    case 'recentlyWatched': {
      const items = [];
      for (const h of watch.history ?? []) {
        const item = historyItem(h, watchCtx);
        if (item) items.push(item);
        if (items.length === MAX_ITEMS) break;
      }
      return items;
    }

    default:
      return [];
  }
}

module.exports = {
  ROWS, rowOrderOf, rowsAvailable, buildRow,
  toItem, continueItem, listItem, historyItem,
};
