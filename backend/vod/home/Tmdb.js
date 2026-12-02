'use strict';

// TMDB's trending and anime lists for VOD Home (vod/home/rows.js), fetched
// once a day and kept on disk, so Home answers instantly — and while the
// portal is asleep — without asking TMDB on every request. Only these four
// lists and a key check are ever requested; nothing about viewers is sent.
//
// TMDB takes either a v3 key (in the query) or a v4 read access token (a
// bearer header); Settings accepts both, and the key's last characters are
// kept with the cache so a changed key never reuses the old one's lists.

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const log = require('../../logger');

const TAG = 'tmdb';
const TIMEOUT_MS = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;   // a failed refresh waits this long

const TMDB_BASE = 'https://api.themoviedb.org/3';

// The rows Home matches against the catalogue, in the order they are read:
// popular for the world, and Japanese animation for the anime rows.
const LISTS = [
  { key: 'trendingMovies', path: '/trending/movie/week', pages: 3 },
  { key: 'trendingSeries', path: '/trending/tv/week', pages: 3 },
  { key: 'animeMovies', path: '/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc', pages: 2 },
  { key: 'animeSeries', path: '/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc', pages: 2 },
];

// TMDB's answer as Home's matcher wants it: the title in English when it has
// one, the original title, and the year when it has one.
function mapped(results) {
  return (Array.isArray(results) ? results : []).map((r) => ({
    title: r.title ?? r.name ?? '',
    originalTitle: r.original_title ?? r.original_name ?? '',
    year: parseInt((r.release_date ?? r.first_air_date ?? '').slice(0, 4), 10) || null,
  }));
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
    this._pending = null;      // the refresh under way, which others await
    this._failedAt = null;     // when the last refresh failed
  }

  _keyValue() {
    return String(this._key?.() ?? '').trim();
  }

  /** Whether Settings has a key (Home offers the TMDB rows only then). */
  configured() {
    return this._keyValue() !== '';
  }

  async _get(pathAndQuery, key) {
    const headers = { Accept: 'application/json' };
    let url = TMDB_BASE + pathAndQuery;
    // A v4 read access token is a JWT; a v3 key is a query parameter.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url += `${pathAndQuery.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`;
    return this._fetch(url, { headers, signal: globalThis.AbortSignal.timeout(TIMEOUT_MS) });
  }

  /** One of the four lists, all its pages, mapped. */
  async _list({ path: listPath, pages }, key) {
    const items = [];
    for (let page = 1; page <= pages; page++) {
      const sep = listPath.includes('?') ? '&' : '?';
      const r = await this._get(`${listPath}${sep}page=${page}`, key);
      if (!r.ok) throw new Error(`TMDB answered ${r.status} for ${listPath}.`);
      const body = await r.json().catch(() => null);
      items.push(...mapped(body?.results));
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

  async _refresh() {
    const key = this._keyValue();
    const now = this._now();
    const keyHint = key.slice(-4);
    const cached = this._cached();
    if (cached && now - cached.at < DAY_MS && cached.keyHint === keyHint) return cached.lists;
    // A refresh that just failed is not tried again for an hour; the previous
    // lists, if any, still answer the request.
    if (this._failedAt !== null && now - this._failedAt < RETRY_MS) return cached?.lists ?? null;
    try {
      const lists = Object.fromEntries(await Promise.all(
        LISTS.map(async (l) => [l.key, await this._list(l, key)]),
      ));
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        writeJsonAtomic(this.file, { at: now, keyHint, lists });
      } catch (e) {
        // The lists are still good for this run; only the next start refetches.
        this._log.warn(TAG, `couldn't save the lists: ${e.message}`);
      }
      this._failedAt = null;
      return lists;
    } catch (e) {
      this._failedAt = now;
      this._log.warn(TAG, `couldn't refresh the lists: ${e.message}`);
      return cached?.lists ?? null;
    }
  }

  /** The four lists, refreshed at most once a day; null without a key. */
  async lists() {
    if (!this.configured()) return null;
    if (!this._pending) {
      this._pending = this._refresh().finally(() => { this._pending = null; });
    }
    return this._pending;
  }

  /** Whether TMDB accepts the saved key: { ok: true } or { ok: false, error }. */
  async check() {
    const key = this._keyValue();
    if (!key) return { ok: false, error: 'No TMDB key set.' };
    try {
      const r = await this._get('/configuration', key);
      if (r.ok) return { ok: true };
      return { ok: false, error: `TMDB refused the key (HTTP ${r.status}).` };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
}

module.exports = { Tmdb, TMDB_BASE };
