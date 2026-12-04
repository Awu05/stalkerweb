'use strict';

// AniList (no key needed): anime TMDB doesn't cover. Its trending and popular
// feeds feed the anime rows after TMDB's, its scores fill in ratings TMDB
// lacks, and one search call gives an anime's details view everything.
// Everything read is kept on disk and only updated by later reads.

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const { baseTitle, cleanTitle, compactTitle, normalizeTitle } = require('./titleMatch');
const { IdIndex } = require('./idIndex');
const { httpError } = require('./httpError');
const log = require('../../logger');

const TAG = 'anilist';
const ENDPOINT = 'https://graphql.anilist.co';
const TIMEOUT_MS = 12000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const DETAILS_REFRESH_MS = 30 * DAY_MS;
const PAGES = 4;          // of 50: the top 200 of each feed
const MAX_CAST = 12;
const MAX_SIMILAR = 15;

const TITLE_FIELDS = 'id title { romaji english native } synonyms format seasonYear startDate { year } averageScore';

const FEEDS = { trending: 'TRENDING_DESC', popular: 'POPULARITY_DESC' };
const FEED_QUERY = `query ($page: Int, $sort: [MediaSort]) {
  Page(page: $page, perPage: 50) { pageInfo { hasNextPage } media(type: ANIME, sort: $sort, isAdult: false) { ${TITLE_FIELDS} } }
}`;

const DETAILS_FIELDS = `${TITLE_FIELDS} description(asHtml: false) status episodes duration genres isAdult
  coverImage { extraLarge } bannerImage trailer { id site }
  characters(sort: [ROLE, RELEVANCE], perPage: ${MAX_CAST}) { edges { node { name { full } } voiceActors(language: JAPANESE) { name { full } image { large } } } }
  recommendations(sort: RATING_DESC, perPage: ${MAX_SIMILAR}) { nodes { mediaRecommendation { ${TITLE_FIELDS} } } }`;
const SEARCH_QUERY = `query ($q: String) { Page(perPage: 6) { media(search: $q, type: ANIME) { ${DETAILS_FIELDS} } } }`;
const BY_ID_QUERY = `query ($id: Int) { Media(id: $id, type: ANIME) { ${DETAILS_FIELDS} } }`;

const STATUS = {
  FINISHED: 'Ended', RELEASING: 'Returning Series', NOT_YET_RELEASED: 'Planned', CANCELLED: 'Canceled', HIATUS: 'On Hiatus',
};

const ENTITIES = { '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#039;': "'", '&nbsp;': ' ' };
function plainText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:quot|amp|lt|gt|#039|nbsp);/g, (m) => ENTITIES[m])
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const score = (m) => (m?.averageScore > 0 ? Math.round(m.averageScore) / 10 : 0);
const yearOfMedia = (m) => m?.seasonYear || m?.startDate?.year || null;
const kindOf = (m) => (m?.format === 'MOVIE' ? 'movie' : 'series');

/** An AniList media as a list item: names matched against the catalogue, and its score out of 10. */
function mapMedia(m) {
  const t = m.title ?? {};
  const title = t.english || t.romaji || t.native || '';
  const names = [t.romaji, t.native, ...(m.synonyms ?? [])].filter((n) => n && n !== title);
  return {
    anilistId: m.id,
    kind: kindOf(m),
    title,
    originalTitle: t.romaji || t.native || '',
    altTitles: [...new Set(names)].slice(0, 6),
    year: yearOfMedia(m),
    rating: score(m),
  };
}

function mapDetails(m) {
  const base = mapMedia(m);
  const cast = (m.characters?.edges ?? []).flatMap((e) => {
    const actor = e.voiceActors?.[0];
    return actor?.name?.full
      ? [{ name: actor.name.full, character: e.node?.name?.full ? `${e.node.name.full} (voice)` : '', photoUrl: actor.image?.large ?? null }]
      : [];
  });
  const trailer = m.trailer?.site === 'youtube' && m.trailer.id ? { site: 'YouTube', key: m.trailer.id } : null;
  return {
    source: 'anilist',
    anilistId: m.id,
    kind: base.kind,
    title: base.title,
    originalTitle: base.originalTitle,
    tagline: '',
    overview: plainText(m.description),
    year: base.year,
    rating: base.rating,
    voteCount: 0,
    genres: m.genres ?? [],
    runtime: m.duration || 0,
    status: STATUS[m.status] ?? '',
    certification: '',
    seasons: 0,
    episodes: base.kind === 'series' ? (m.episodes || 0) : 0,
    posterUrl: m.coverImage?.extraLarge ?? null,
    backdropUrl: m.bannerImage ?? null,
    trailer,
    cast,
    similar: (m.recommendations?.nodes ?? []).map((n) => n.mediaRecommendation).filter(Boolean).map(mapMedia).slice(0, MAX_SIMILAR),
  };
}

class Anilist {
  /** @param {{ file: string, fetch?: Function, now?: () => number, log?: object }} opts file: where the feeds are kept. */
  constructor({ file, fetch = globalThis.fetch, now = Date.now, log: logger = log }) {
    this.file = file;
    this._fetch = fetch;
    this._now = now;
    this._log = logger;
    this._ids = new IdIndex(path.join(path.dirname(file), 'anilist-ids.json'), now);
    this._feeds = null;
    this._pending = null;
    this._failedAt = null;
    this._known = null;
  }

  async _query(query, variables) {
    const r = await this._fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: globalThis.AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) throw httpError(r, `AniList answered ${r.status}.`);
    const body = await r.json();
    if (body?.errors?.length && !body.data) throw new Error(body.errors[0]?.message || 'AniList returned an error.');
    return body?.data ?? {};
  }

  // ── Known titles: every anime read from a feed or opened, with its score, kept for good ──
  _knownFile() { return path.join(path.dirname(this.file), 'anilist-titles.json'); }

  _knownTitles() {
    if (!this._known) {
      let titles = {};
      try { titles = JSON.parse(fs.readFileSync(this._knownFile(), 'utf8')) ?? {}; } catch { /* none yet */ }
      this._known = { titles, lists: null };
    }
    return this._known;
  }

  _remember(item) {
    if (!item?.anilistId) return false;
    const known = this._knownTitles();
    const before = known.titles[item.anilistId];
    const entry = { ...item, rating: item.rating > 0 ? item.rating : (before?.rating ?? 0) };
    if (before && JSON.stringify(before) === JSON.stringify(entry)) return false;
    known.titles[item.anilistId] = entry;
    known.lists = null;
    return true;
  }

  _saveKnown() {
    try {
      fs.mkdirSync(path.dirname(this._knownFile()), { recursive: true });
      writeJsonAtomic(this._knownFile(), this._knownTitles().titles);
    } catch (e) {
      this._log.warn(TAG, 'could not save the titles: ' + e.message);
    }
  }

  /** Every anime ever seen as { anilistMovies, anilistSeries } for rating matches; null when none. */
  ratingLists() {
    const known = this._knownTitles();
    if (!known.lists) {
      const all = Object.values(known.titles);
      known.lists = {
        anilistMovies: all.filter((t) => t.kind === 'movie' && t.rating > 0),
        anilistSeries: all.filter((t) => t.kind !== 'movie' && t.rating > 0),
      };
    }
    return known.lists.anilistMovies.length || known.lists.anilistSeries.length ? known.lists : null;
  }

  // ── Feeds ──
  _readFeeds() {
    if (this._feeds) return this._feeds;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this._feeds = data && typeof data.at === 'number' && data.feeds ? data : { at: 0, feeds: {} };
    } catch {
      this._feeds = { at: 0, feeds: {} };
    }
    return this._feeds;
  }

  async _refresh() {
    const feeds = {};
    for (const [name, sort] of Object.entries(FEEDS)) {
      const items = [];
      for (let page = 1; page <= PAGES; page++) {
        const data = await this._query(FEED_QUERY, { page, sort: [sort] });
        items.push(...(data.Page?.media ?? []).map(mapMedia));
        if (!data.Page?.pageInfo?.hasNextPage) break;
      }
      feeds[name] = items;
    }
    this._feeds = { at: this._now(), feeds };
    let learned = false;
    for (const items of Object.values(feeds)) for (const item of items) learned = this._remember(item) || learned;
    if (learned) this._saveKnown();
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeJsonAtomic(this.file, this._feeds);
    } catch (e) {
      this._log.warn(TAG, 'could not save the feeds: ' + e.message);
    }
  }

  /**
   * Anime as { anilistMovies, anilistSeries } (trending then popular, each
   * title once) and per feed — anilistTrendingMovies / Series,
   * anilistPopularMovies / Series — read again once a day. The saved feeds answer when AniList
   * can't; null when there are none.
   */
  async lists() {
    const saved = this._readFeeds();
    const stale = this._now() - saved.at >= DAY_MS;
    const blocked = this._failedAt != null && this._now() - this._failedAt < RETRY_MS;
    if (stale && !blocked) {
      this._pending ??= this._refresh()
        .then(() => { this._failedAt = null; })
        .catch((e) => { this._failedAt = this._now(); this._log.warn(TAG, `could not refresh the feeds: ${e.message}`); })
        .finally(() => { this._pending = null; });
      await this._pending;
    }
    const seen = new Set();
    const out = { anilistMovies: [], anilistSeries: [] };
    for (const [feed, items] of Object.entries(this._readFeeds().feeds)) {
      const name = feed[0].toUpperCase() + feed.slice(1);          // trending → Trending
      out[`anilist${name}Movies`] = [];
      out[`anilist${name}Series`] = [];
      for (const item of items) {
        const side = item.kind === 'movie' ? 'Movies' : 'Series';
        out[`anilist${name}${side}`].push(item);
        if (seen.has(item.anilistId)) continue;
        seen.add(item.anilistId);
        out[`anilist${side}`].push(item);
      }
    }
    return out.anilistMovies.length || out.anilistSeries.length ? out : null;
  }

  // ── Details: one call per anime, kept for good ──
  _detailsFile(id) { return path.join(path.dirname(this.file), 'anilist-details', `${id}.json`); }

  _savedDetails(id) {
    try {
      const saved = JSON.parse(fs.readFileSync(this._detailsFile(id), 'utf8'));
      return saved?.details && typeof saved.at === 'number' ? saved : null;
    } catch {
      return null;
    }
  }

  _store(media) {
    const details = mapDetails(media);
    const before = this._savedDetails(media.id)?.details;
    const merged = before ? { ...before, ...Object.fromEntries(Object.entries(details).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length))) } : details;
    try {
      fs.mkdirSync(path.dirname(this._detailsFile(media.id)), { recursive: true });
      writeJsonAtomic(this._detailsFile(media.id), { at: this._now(), details: merged });
    } catch (e) {
      this._log.warn(TAG, 'could not save the details: ' + e.message);
    }
    if (this._remember(mapMedia(media))) this._saveKnown();
    return merged;
  }

  _namesOf(m) {
    const t = m.title ?? {};
    return new Set([t.english, t.romaji, t.native, ...(m.synonyms ?? [])].map(compactTitle).filter(Boolean));
  }

  /** Match the catalogue's kind and name, allowing a one-year date difference. */
  // The names an anime goes by with their subtitles cut off ("Title: Season 2" -> "Title").
  _baseNamesOf(m) {
    const t = m.title ?? {};
    return new Set([t.english, t.romaji, t.native, ...(m.synonyms ?? [])].map(baseTitle).filter(Boolean));
  }

  _pick(results, kind, name, year) {
    const wanted = compactTitle(name);
    if (!wanted) return null;
    const exact = results.find((m) => {
      if (kindOf(m) !== kind || !this._namesOf(m).has(wanted)) return false;
      const y = yearOfMedia(m);
      return year == null || y == null || Math.abs(year - y) <= 1;
    });
    if (exact || year == null) return exact ?? null;
    // A name that only has a subtitle the portal's lacks counts, but only with both years known and close.
    return results.find((m) => {
      const y = yearOfMedia(m);
      return kindOf(m) === kind && y != null && Math.abs(year - y) <= 1 && this._baseNamesOf(m).has(wanted);
    }) ?? null;
  }

  /**
   * Everything the details view shows for one anime, in a single AniList call
   * (none at all when it was opened before). Saved details are answered at
   * any age, and read again behind once a month.
   * @returns {Promise<object|null>} null when AniList has no such anime; throws when it can't be reached.
   */
  async details({ kind, name, year = null, anilistId = null, fresh = false }) {
    const entry = { name: String(name ?? ''), year: Number.isFinite(year) ? year : null };
    const key = JSON.stringify([kind, normalizeTitle(entry.name), entry.year]);
    let id = anilistId ?? (fresh ? undefined : this._ids.get(key));   // fresh: ignore a saved "no match"
    if (id === null) return null;                       // looked for lately, nothing
    if (id !== undefined) {
      const saved = this._savedDetails(id);
      if (saved?.details.kind === kind) {
        if (this._now() - saved.at >= DETAILS_REFRESH_MS) this._refreshDetails(id);
        return saved.details;
      }
      const data = await this._query(BY_ID_QUERY, { id });
      return data.Media && kindOf(data.Media) === kind ? this._store(data.Media) : null;
    }
    const data = await this._query(SEARCH_QUERY, { q: cleanTitle(entry.name) || entry.name });
    const media = this._pick(data.Page?.media ?? [], kind, entry.name, entry.year);
    this._ids.set(key, media?.id ?? null);
    return media ? this._store(media) : null;
  }

  _refreshDetails(id) {
    this._refreshing ??= new Set();
    if (this._refreshing.has(id)) return;
    this._refreshing.add(id);
    this._query(BY_ID_QUERY, { id })
      .then((data) => { if (data.Media) this._store(data.Media); })
      .catch((e) => this._log.warn(TAG, `could not refresh ${id}: ${e.message}`))
      .finally(() => this._refreshing.delete(id));
  }
}

module.exports = { Anilist, mapMedia, mapDetails, plainText };
