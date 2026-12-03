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

const { titleIdOf, watchKind, listKind, watchedTitles, recommend, isAnime } = require('./recommend');
const { titleKeyOf } = require('./catalog');
const { isAdult } = require('../../lib/exportFilter');
const { matchToCatalog, titleIdentity, uniqueTitles } = require('./titleMatch');

const ROW_PAGE_SIZE = 40;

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
  { id: 'trendingKdrama', title: 'Trending K-Drama' },
  { id: 'trendingKvariety', title: 'Trending Korean Variety & Reality' },
  { id: 'topRated', title: 'Top Rated' },
  { id: 'recentlyAdded', title: 'Recently Added' },
];

const ROW_IDS = new Set(ROWS.map((r) => r.id));
const TRENDING_ROWS = ['trendingMovies', 'trendingSeries', 'trendingAnime', 'trendingKdrama', 'trendingKvariety'];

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

/** The rows a request can offer: the Trending ones need TMDB, except anime, which AniList also covers. */
function rowsAvailable(ctx = {}) {
  const ids = new Set(ROW_IDS);
  if (!ctx.tmdbLists) for (const id of TRENDING_ROWS) ids.delete(id);
  if (ctx.anilist) ids.add('trendingAnime');
  return ids;
}

function entryVisible(entry, name, { visibleByKey, showAdult }) {
  return entry ? visibleByKey.has(entry.key) : showAdult || !isAdult(name);
}

/**
 * The Home item's fields, copied from a catalogue entry (or a watch entry when
 * the catalogue no longer has the title), plus what the row adds: a line, the
 * player link or a progress bar.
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
    line: entry.line ?? null,
    params: entry.params ?? null,
    progress: entry.progress ?? null,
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
function continueItem(p, ctx) {
  const titleId = titleIdOf(p.key);
  const kind = watchKind(p.key);
  const episode = kind === 'series';
  const known = ctx.byTitle.get(titleKeyOf(kind, titleId));
  if (!entryVisible(known, p.title, ctx)) return null;
  const entry = known ?? {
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
function listItem(l, ctx) {
  const saved = l.item ?? {};
  const id = String(l.id ?? saved.id ?? '');
  const kind = listKind(saved);
  const known = ctx.byTitle.get(titleKeyOf(kind, id));
  if (!id || !entryVisible(known, saved.name, ctx)) return null;
  const entry = known ?? {
    key: `list:${id}`,
    id,
    type: 'vod',
    kind,
    isSeries: kind === 'series',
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

function visibleWatchList(list, ctx) {
  return list.filter((saved) => {
    const item = saved.item ?? {};
    const known = ctx.byTitle.get(titleKeyOf(listKind(item), String(saved.id ?? item.id ?? '')));
    return entryVisible(known, item.name, ctx);
  });
}

function mixedMatches(entries, movieList = [], seriesList = []) {
  const movies = matchToCatalog(movieList, entries, 'movie');
  const series = matchToCatalog(seriesList, entries, 'series');
  const matches = [];
  for (let i = 0; i < Math.max(series.length, movies.length); i++) {
    if (series[i]) matches.push(series[i]);
    if (movies[i]) matches.push(movies[i]);
  }
  return matches;
}

function rankRow(id, ctx = {}, limit = ROW_PAGE_SIZE) {
  const entries = Array.isArray(ctx.entries) ? ctx.entries : [];
  const byTitle = ctx.byTitle ?? new Map(entries.map((e) => [titleKeyOf(e.kind, e.id), e]));
  const visibleByKey = ctx.visibleByKey ?? new Map(entries.map((e) => [e.key, e]));
  const watch = ctx.watch ?? {};
  const tmdb = ctx.tmdbLists ?? null;
  const anilist = ctx.anilistLists ?? null;
  const watchCtx = { byTitle, visibleByKey, showAdult: ctx.showAdult };
  // Anime comes from AniList; TMDB only fills in what AniList doesn't give.
  // A title in both lists is one entry, never two.
  const aniMatches = (feed) => (anilist
    ? mixedMatches(entries, anilist[`anilist${feed}Movies`], anilist[`anilist${feed}Series`])
    : []);
  const tmdbAnime = () => (tmdb ? mixedMatches(entries, tmdb.animeMovies, tmdb.animeSeries) : []);
  const distinct = (...lists) => uniqueTitles(lists.flat(), Infinity);
  const rankedRecommendations = (size) => {
    // AniList's popular anime join TMDB's popular titles as what to recommend from.
    const matches = distinct(
      tmdb ? mixedMatches(entries, tmdb.popularMovies, tmdb.popularSeries) : [],
      aniMatches('Popular'),
    );
    if (matches.length) {
      const ranked = recommend(matches, watch, byTitle, { limit: size });
      if (ranked.length) return ranked;
    }
    return recommend(entries, watch, byTitle, { limit: size });
  };

  switch (id) {
    case 'continue': {
      const items = [];
      const seen = new Set();
      for (const p of watch.progress ?? []) {
        if (!p?.key) continue;
        const titleId = titleKeyOf(watchKind(p.key), titleIdOf(p.key));
        // The newest resume point of a show wins; older episodes of it follow
        // in watch order, not in the row.
        if (seen.has(titleId)) continue;
        seen.add(titleId);
        const item = continueItem(p, watchCtx);
        if (item) items.push(item);
      }
      return uniqueTitles(items, limit);
    }

    case 'mylist': {
      const items = [];
      for (const l of watch.list ?? []) {
        if (l.completedAt) continue;   // Completed is a separate list in the app
        const item = listItem(l, watchCtx);
        if (item) items.push(item);
      }
      return uniqueTitles(items, limit);
    }

    case 'newEpisodes': {
      const items = [];
      for (const found of ctx.newEpisodes ?? []) {
        if (!found?.entry) continue;
        // New Episodes is built from the whole catalogue (every viewer's shows),
        // so this row applies the viewer's filters itself.
        const entry = visibleByKey.get(found.entry.key);
        if (entry) items.push(toItem(entry, { line: found.line ?? null }));
      }
      return uniqueTitles(items, limit);
    }

    case 'recommended':
      return rankedRecommendations(limit);

    case 'recommendedAnime': {
      // From AniList's anime first; when there are not enough, TMDB's, each
      // title once. The catalogue's own anime only when neither has any.
      const fed = [distinct(aniMatches('Popular'), aniMatches('Trending')), tmdbAnime()];
      const pools = fed.some((pool) => pool.length) ? fed : [entries.filter(isAnime)];
      const generalEnabled = rowOrderOf(ctx.homeRows).some((row) => row.id === 'recommended' && row.on);
      const excluded = generalEnabled
        ? rankedRecommendations(ROW_PAGE_SIZE).map(titleIdentity)
        : [];
      // Recommended for You's own picks are left out; only when that leaves
      // nothing do they come back.
      for (const exclusions of excluded.length ? [excluded, []] : [[]]) {
        const picked = [];
        for (const pool of pools) {
          if (picked.length >= limit) break;
          if (!pool.length) continue;
          picked.push(...recommend(pool, watch, byTitle, {
            limit: limit - picked.length,
            excluded: [...exclusions, ...picked.map(titleIdentity)],
          }));
        }
        if (picked.length) return picked;
      }
      return [];
    }

    case 'trendingMovies':
      return tmdb
        ? uniqueTitles(matchToCatalog(tmdb.trendingMovies ?? [], entries, 'movie'), limit)
        : [];

    case 'trendingSeries':
      return tmdb
        ? uniqueTitles(matchToCatalog(tmdb.trendingSeries ?? [], entries, 'series'), limit)
        : [];

    case 'trendingAnime':
      return uniqueTitles([...aniMatches('Trending'), ...tmdbAnime()], limit);

    case 'trendingKdrama':
      return tmdb
        ? uniqueTitles(matchToCatalog(tmdb.kdramaSeries ?? [], entries, 'series'), limit)
        : [];

    case 'trendingKvariety':
      return tmdb
        ? uniqueTitles(matchToCatalog(tmdb.kvarietySeries ?? [], entries, 'series'), limit)
        : [];

    case 'topRated': {
      const finished = watchedTitles(watch, byTitle);
      const excluded = [...finished].map((key) => byTitle.get(key)).filter(Boolean).map(titleIdentity);
      const ranked = entries
        .filter((e) => Number(e.rating) >= 7)
        .sort((a, b) => (Number(b.rating) - Number(a.rating))
          || (Number(b.year) - Number(a.year)));
      return uniqueTitles(ranked, limit, excluded);
    }

    case 'recentlyAdded': {
      const ranked = entries
        .filter((e) => e.added)
        .sort((a, b) => (a.added < b.added ? 1 : a.added > b.added ? -1 : 0));
      return uniqueTitles(ranked, limit);
    }

    default:
      return [];
  }
}

function buildRow(id, ctx, { offset = 0, limit = ROW_PAGE_SIZE } = {}) {
  return rankRow(id, ctx, offset + limit).slice(offset).map((entry) => toItem(entry));
}

module.exports = {
  ROWS, ROW_PAGE_SIZE, rowOrderOf, rowsAvailable, buildRow, rankRow, toItem, visibleWatchList,
};
