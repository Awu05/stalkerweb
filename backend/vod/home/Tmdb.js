'use strict';

// TMDB lists and status, cached by credential. Requests carry no viewer data.

const fs = require('fs');
const { createHash } = require('crypto');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const { httpError } = require('./httpError');
const { baseTitle, cleanTitle, compactTitle, normalizeTitle, numeralSpellings } = require('./titleMatch');

const MAX_SPELLINGS = 4;

/** "A Dogs Perfect Christmas" -> ["A Dog's Perfect Christmas"]: each word that could be a possessive, one at a time. */
function possessiveSpellings(title) {
  const words = title.split(' ');
  const out = [];
  words.forEach((w, i) => {
    if (out.length < MAX_SPELLINGS && /^[A-Za-z]{2,}s$/.test(w) && !/ss$/i.test(w)) {
      out.push([...words.slice(0, i), `${w.slice(0, -1)}'s`, ...words.slice(i + 1)].join(' '));
    }
  });
  return out;
}
const { IdIndex } = require('./idIndex');
const log = require('../../logger');

const TAG = 'tmdb';
const TIMEOUT_MS = 10000;
const LIST_TIMEOUT_MS = 25000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;   // a failed refresh waits this long

const TMDB_BASE = 'https://api.themoviedb.org/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p/';
const DETAILS_REFRESH_MS = 30 * DAY_MS;   // a title's details change rarely: read again behind the saved copy after this
const MAX_CAST = 24;
const MAX_SIMILAR = 20;
const MAX_LIST_PAGES = 6;
// The Top Rated feeds carry the ratings the catalogue uses, so they read deeper.
const LIST_PAGES = { topRatedMovies: 10, topRatedSeries: 10 };

const LISTS = {
  trendingMovies: '/trending/movie/week',
  trendingSeries: '/trending/tv/week',
  popularMovies: '/movie/popular',
  popularSeries: '/tv/popular',
  animeMovies: '/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc',
  animeSeries: '/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc',
  // Korean dramas (scripted: the Drama genre leaves out variety and reality shows).
  kdramaSeries: '/discover/tv?with_origin_country=KR&with_original_language=ko&with_genres=18&sort_by=popularity.desc',
  // Korean variety and reality shows (TMDB files them under Reality and Talk).
  kvarietySeries: '/discover/tv?with_origin_country=KR&with_original_language=ko&with_genres=10764%7C10767&sort_by=popularity.desc',
  topRatedMovies: '/movie/top_rated',
  topRatedSeries: '/tv/top_rated',
};

const image = (size, file) => (file ? `${IMAGE_BASE}${size}${file}` : null);

// A movie's rating label: the first certification for the viewer's region,
// else any. A show's comes from its content ratings.
function certificationOf(kind, body) {
  if (kind === 'series') {
    const rows = body.content_ratings?.results ?? [];
    return (rows.find((r) => r.iso_3166_1 === 'US') ?? rows.find((r) => r.rating))?.rating || '';
  }
  const rows = body.release_dates?.results ?? [];
  const pick = (row) => row?.release_dates?.map((d) => d.certification).find(Boolean) || '';
  return pick(rows.find((r) => r.iso_3166_1 === 'US')) || rows.map(pick).find(Boolean) || '';
}

function trailerOf(body) {
  const videos = (body.videos?.results ?? []).filter((v) => v.site === 'YouTube' && v.key);
  const best = videos.find((v) => v.type === 'Trailer' && v.official) ?? videos.find((v) => v.type === 'Trailer')
    ?? videos.find((v) => v.type === 'Teaser');
  return best ? { site: 'YouTube', key: best.key } : null;
}

/** One TMDB movie/tv answer (with its appended parts) as what the details view shows. */
function mapDetails(kind, body) {
  const series = kind === 'series';
  const date = (series ? body.first_air_date : body.release_date) ?? '';
  return {
    tmdbId: body.id,
    kind,
    title: body.title ?? body.name ?? '',
    originalTitle: body.original_title ?? body.original_name ?? '',
    tagline: body.tagline || '',
    overview: body.overview || '',
    year: parseInt(date.slice(0, 4), 10) || null,
    rating: body.vote_count > 0 && body.vote_average > 0 ? Math.round(body.vote_average * 10) / 10 : 0,
    voteCount: body.vote_count || 0,
    genres: (body.genres ?? []).map((g) => g.name).filter(Boolean),
    countries: (body.production_countries ?? []).map((c) => c.name).filter(Boolean),
    runtime: series ? (body.episode_run_time?.[0] || 0) : (body.runtime || 0),
    status: body.status || '',
    certification: certificationOf(kind, body),
    seasons: series ? (body.number_of_seasons || 0) : 0,
    episodes: series ? (body.number_of_episodes || 0) : 0,
    posterUrl: image('w500', body.poster_path),
    backdropUrl: image('w1280', body.backdrop_path),
    trailer: trailerOf(body),
    cast: (body.credits?.cast ?? []).slice(0, MAX_CAST).map((c) => ({
      name: c.name ?? '',
      character: c.character || '',
      photoUrl: image('w185', c.profile_path),
    })).filter((c) => c.name),
    // Titles TMDB calls similar, for matching to the catalogue.
    similar: (body.similar?.results ?? []).slice(0, MAX_SIMILAR).map(mapTitle),
  };
}

// Which kind of title each list holds.
const LIST_KINDS = {
  trendingMovies: 'movie', popularMovies: 'movie', animeMovies: 'movie', topRatedMovies: 'movie',
  trendingSeries: 'series', popularSeries: 'series', animeSeries: 'series', kdramaSeries: 'series', kvarietySeries: 'series', topRatedSeries: 'series',
};

function mapTitle(r) {
  const item = {
    tmdbId: r.id,
    title: r.title ?? r.name ?? '',
    originalTitle: r.original_title ?? r.original_name ?? '',
    year: parseInt((r.release_date ?? r.first_air_date ?? '').slice(0, 4), 10) || null,
  };
  // TMDB's average counts for nothing until someone has voted.
  if (r.vote_count > 0 && r.vote_average > 0) item.rating = Math.round(r.vote_average * 10) / 10;
  return item;
}

class Tmdb {
  /**
   * @param {{ file: string, key: () => string, fetch?: Function, now?: () => number, log?: object }} opts
   *   file is where the lists are kept; key returns the saved key ('' for none).
   */
  constructor({ file, key, fetch = globalThis.fetch, now = Date.now, log: logger = log }) {
    this.file = file;
    this._key = key;
    this._fetch = fetch;
    this._now = now;
    this._log = logger;
    this._state = null;
    this._idIndex = new IdIndex(path.join(path.dirname(file), 'tmdb-ids.json'), now);
  }

  _keyValue() {
    return String(this._key?.() ?? '').trim();
  }

  /** Whether Settings has a key (Home offers the TMDB rows only then). */
  configured() {
    return this._keyValue() !== '';
  }

  async _get(pathAndQuery, key, timeout = TIMEOUT_MS) {
    const headers = { Accept: 'application/json' };
    let url = TMDB_BASE + pathAndQuery;
    // A v4 read access token is a JWT; a v3 key is a query parameter.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url += `${pathAndQuery.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`;
    return this._fetch(url, { headers, signal: globalThis.AbortSignal.timeout(timeout) });
  }

  async _list(listPath, key, maxPages = MAX_LIST_PAGES) {
    const items = [];
    const seen = new Set();
    const sep = listPath.includes('?') ? '&' : '?';
    const deadline = Date.now() + LIST_TIMEOUT_MS;
    for (let page = 1; page <= maxPages; page++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('TMDB feed timed out.');
      const r = await this._get(`${listPath}${sep}page=${page}`, key, Math.min(remaining, TIMEOUT_MS));
      if (!r.ok) throw new Error(`TMDB answered ${r.status} for ${listPath}.`);
      const body = await r.json();
      if (!Array.isArray(body?.results)) throw new Error('TMDB returned an invalid list.');
      const before = items.length;
      for (const result of body.results) {
        const item = mapTitle(result);
        const id = result.id ?? JSON.stringify(item);
        if (seen.has(id)) continue;
        seen.add(id);
        items.push(item);
      }
      if (items.length === before || page >= body.total_pages) break;
    }
    return items;
  }

  _cached() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return data && typeof data.at === 'number' && data.lists ? data : null;
    } catch {
      return null;
    }
  }

  _forKey(key) {
    const fingerprint = createHash('sha256').update(key).digest('hex');
    if (this._state?.fingerprint !== fingerprint) {
      const disk = this._cached();
      const cached = disk?.fingerprint === fingerprint ? disk : null;
      const lists = cached?.lists ?? {};
      const updatedAt = cached?.updatedAt ?? Object.fromEntries(Object.keys(lists).map((name) => [name, cached.at]));
      this._state = { fingerprint, lists, updatedAt, pending: new Map(), failedAt: new Map() };
    }
    return this._state;
  }

  async _refreshList(name, key, state) {
    try {
      const items = await this._list(LISTS[name], key, LIST_PAGES[name]);
      if (this._keyValue() !== key || this._state !== state) return;
      state.lists[name] = items;
      state.updatedAt[name] = this._now();
      let learned = false;
      for (const item of items) learned = this._remember(LIST_KINDS[name], item) || learned;
      if (learned) this._saveKnown();
      state.failedAt.delete(name);
    } catch (e) {
      state.failedAt.set(name, this._now());
      this._log.warn(TAG, `could not refresh ${name}: ${e.message}`);
      return;
    }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeJsonAtomic(this.file, {
        at: this._now(), fingerprint: state.fingerprint, lists: state.lists, updatedAt: state.updatedAt,
      });
    } catch (e) {
      this._log.warn(TAG, "could not save the lists: " + e.message);
    }
  }

  async lists(names = Object.keys(LISTS)) {
    const key = this._keyValue();
    if (!key) return null;
    const state = this._forKey(key);
    const now = this._now();
    await Promise.all(names.map((name) => {
      if (Array.isArray(state.lists[name]) && now - state.updatedAt[name] < DAY_MS) return;
      if (now - state.failedAt.get(name) < RETRY_MS) return;
      if (!state.pending.has(name)) {
        state.pending.set(name, this._refreshList(name, key, state).finally(() => state.pending.delete(name)));
      }
      return state.pending.get(name);
    }));
    if (this._keyValue() !== key || this._state !== state) return null;
    const lists = Object.fromEntries(names.filter((name) => Array.isArray(state.lists[name])).map((name) => [name, state.lists[name]]));
    return Object.keys(lists).length ? lists : null;
  }

  /**
   * Whatever lists are saved for the current key, without asking TMDB: rows
   * that only want ratings must not wait on a refresh. null with no key or
   * nothing saved yet.
   */
  cachedLists() {
    const key = this._keyValue();
    if (!key) return null;
    const lists = this._forKey(key).lists;
    return Object.keys(lists).length ? lists : null;
  }

  // Every title TMDB has told us about — from the lists and from opened titles —
  // with its rating, kept for good: a title that drops off a list keeps its
  // rating, and a read only updates its entry (tmdb-titles.json).
  _knownFile() {
    return path.join(path.dirname(this.file), 'tmdb-titles.json');
  }

  _knownTitles() {
    if (!this._known) {
      let saved = {};
      try { saved = JSON.parse(fs.readFileSync(this._knownFile(), 'utf8')) ?? {}; } catch { /* none yet */ }
      this._known = { titles: saved && typeof saved === 'object' ? saved : {}, lists: null };
    }
    return this._known;
  }

  _remember(kind, title) {
    if (!title?.tmdbId || !kind) return false;
    const known = this._knownTitles();
    const id = `${kind}:${title.tmdbId}`;
    const before = known.titles[id];
    const entry = {
      tmdbId: title.tmdbId,
      title: title.title || before?.title || '',
      originalTitle: title.originalTitle || before?.originalTitle || '',
      year: title.year ?? before?.year ?? null,
      rating: title.rating > 0 ? title.rating : (before?.rating ?? 0),
    };
    if (before && JSON.stringify(before) === JSON.stringify(entry)) return false;
    known.titles[id] = entry;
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

  /**
   * What the catalogue's ratings are matched against: the saved lists plus
   * every title ever seen (as two more lists, stable until one changes). null
   * with no key or nothing saved yet. Never asks TMDB.
   */
  ratingLists() {
    if (!this._keyValue()) return null;
    const known = this._knownTitles();
    if (!known.lists) {
      const rated = (kind) => Object.entries(known.titles).filter(([id, t]) => id.startsWith(kind + ':') && t.rating > 0).map(([, t]) => t);
      known.lists = { knownMovies: rated('movie'), knownSeries: rated('series') };
    }
    const lists = { ...this.cachedLists(), ...known.lists };
    return Object.values(lists).some((items) => items.length) ? lists : null;
  }

  _detailsFile(kind, id) {
    return path.join(path.dirname(this.file), 'tmdb-details', `${kind}-${id}.json`);
  }

  // A saved copy, whatever its age: { details, at }, or null.
  _savedDetails(kind, id) {
    try {
      const saved = JSON.parse(fs.readFileSync(this._detailsFile(kind, id), 'utf8'));
      return saved?.details && typeof saved.at === 'number' ? saved : null;
    } catch {
      return null;
    }
  }

  async _fetchDetails(type, id, key) {
    const append = type === 'series' ? 'credits,videos,similar,content_ratings' : 'credits,videos,similar,release_dates';
    const r = await this._get(`/${type === 'series' ? 'tv' : 'movie'}/${id}?append_to_response=${append}`, key, LIST_TIMEOUT_MS);
    if (r.status === 404) return null;
    if (!r.ok) throw httpError(r, `TMDB answered ${r.status} for the details.`);
    const details = mapDetails(type, await r.json());
    // The new read updates the saved entry; nothing it lacks is lost.
    const before = this._savedDetails(type, id)?.details;
    const merged = before ? { ...before, ...Object.fromEntries(Object.entries(details).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length))) } : details;
    try {
      fs.mkdirSync(path.dirname(this._detailsFile(type, id)), { recursive: true });
      writeJsonAtomic(this._detailsFile(type, id), { at: this._now(), details: merged });
    } catch (e) {
      this._log.warn(TAG, 'could not save the details: ' + e.message);
    }
    if (this._remember(type, merged)) this._saveKnown();
    return merged;
  }

  // The TMDB id for a catalogue title: a search by name, narrowed by year, taking
  // the first result whose name matches (the portal's names carry tags TMDB's don't).
  async _find(kind, name, year, key) {
    const wanted = compactTitle(name);
    if (!wanted) return null;
    const tv = kind === 'series';
    // Searched by the clean name (the portal's "(2026)", tags and brackets are not part of the title).
    // TMDB's search is by whole words, so a portal that dropped an apostrophe ("A Dogs Perfect
    // Christmas") finds nothing: the spellings with one put back ("A Dog's Perfect Christmas") are tried next,
    // and the other way of writing a numeral ("Deathgasm 2" / "Deathgasm II").
    const queries = [cleanTitle(name), ...possessiveSpellings(cleanTitle(name)), ...numeralSpellings(cleanTitle(name))];
    const search = async (query, withYear) => {
      const yearParam = withYear ? `&${tv ? 'first_air_date_year' : 'year'}=${year}` : '';
      const r = await this._get(`/search/${tv ? 'tv' : 'movie'}?query=${encodeURIComponent(query)}${yearParam}`, key);
      if (!r.ok) throw httpError(r, `TMDB answered ${r.status} for the search.`);
      const body = await r.json();
      const results = body?.results ?? [];
      const exact = results.find((x) => {
        const names = [compactTitle(x.title ?? x.name), compactTitle(x.original_title ?? x.original_name)];
        return names.includes(wanted);
      });
      if (exact || !year) return exact;
      // TMDB's name may carry a subtitle the portal's lacks ("How to Talk Australians: The Movie"):
      // the part before it counts, but only for a title released within a year of the portal's.
      return results.find((x) => {
        const released = parseInt(String(x.release_date ?? x.first_air_date ?? '').slice(0, 4), 10);
        return Number.isFinite(released) && Math.abs(released - year) <= 1
          && [baseTitle(x.title ?? x.name), baseTitle(x.original_title ?? x.original_name)].includes(wanted);
      });
    };
    let hit = null;
    // The year narrows the search; a year the portal got wrong falls back to searching without it.
    for (const withYear of year ? [true, false] : [false]) {
      for (const query of queries) {
        hit = await search(query, withYear);
        if (hit) break;
      }
      if (hit) break;
    }
    return hit?.id ?? null;
  }

  /**
   * Everything the details view shows for one title, in a single TMDB call
   * (credits, videos, similar and certifications are appended to it), kept on
   * disk for a month. With the TMDB id from a list the search is skipped.
   *
   * @returns {Promise<object|null>} null with no key or no match; throws when TMDB can't be reached.
   */
  async details({ kind, name, year = null, tmdbId = null, fresh = false }) {
    const key = this._keyValue();
    if (!key) return null;
    const type = kind === 'series' ? 'series' : 'movie';
    // The id a name search found is remembered, so opening a title again costs no search.
    let id = tmdbId;
    if (id == null) {
      const indexKey = JSON.stringify([type, normalizeTitle(name), year]);
      // fresh: search again whatever an earlier search found (the saved "no match" can be from before a fix).
      id = fresh ? undefined : this._idIndex.get(indexKey);
      if (id === undefined) {
        id = await this._find(type, String(name ?? ''), year, key);
        this._idIndex.set(indexKey, id);
      }
    }
    if (!id) return null;
    const saved = this._savedDetails(type, id);
    if (saved) {
      // Answered from disk at once, whatever its age; an old one is read again behind it.
      if (this._now() - saved.at >= DETAILS_REFRESH_MS) this._refreshDetails(type, id, key);
      return saved.details;
    }
    return this._fetchDetails(type, id, key);
  }

  _refreshDetails(type, id, key) {
    const name = `${type}:${id}`;
    this._refreshing ??= new Set();
    if (this._refreshing.has(name)) return;
    this._refreshing.add(name);
    this._fetchDetails(type, id, key)
      .catch((e) => this._log.warn(TAG, `could not refresh ${name}: ${e.message}`))
      .finally(() => this._refreshing.delete(name));
  }

  async check() {
    const key = this._keyValue();
    if (!key) return { ok: false, error: 'No TMDB key set.' };
    const state = this._forKey(key);
    const now = this._now();
    if (state.checked && now - state.checked.at < CHECK_MS) return state.checked.answer;
    state.checking ??= this._check(key).then((answer) => {
      state.checked = { at: this._now(), answer };
      return answer;
    }).finally(() => { state.checking = null; });
    const answer = await state.checking;
    return this._keyValue() === key ? answer : this.check();
  }

  async _check(key) {
    try {
      const r = await this._get('/configuration', key);
      if (r.ok) return { ok: true };
      return { ok: false, error: "TMDB refused the key (HTTP " + r.status + ")." };
    } catch {
      return { ok: false, error: 'Could not reach TMDB.' };
    }
  }
}

module.exports = { Tmdb, TMDB_BASE, LISTS, LIST_KINDS, mapDetails };
