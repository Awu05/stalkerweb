'use strict';

// TMDB lists and status, cached by credential. Requests carry no viewer data.

const fs = require('fs');
const { createHash } = require('crypto');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const log = require('../../logger');

const TAG = 'tmdb';
const TIMEOUT_MS = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_MS = 10 * 60 * 1000;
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
    this._state = null;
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
      const body = await r.json();
      if (!Array.isArray(body?.results)) throw new Error('TMDB returned an invalid list.');
      items.push(...mapped(body.results));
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
      this._state = { fingerprint, cached: disk?.fingerprint === fingerprint ? disk : null };
    }
    return this._state;
  }

  async _refresh(key, state, now) {
    try {
      const lists = Object.fromEntries(await Promise.all(
        LISTS.map(async (list) => [list.key, await this._list(list, key)]),
      ));
      if (this._keyValue() !== key || this._state !== state) return null;
      state.cached = { at: now, fingerprint: state.fingerprint, lists };
      state.failedAt = null;
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        writeJsonAtomic(this.file, state.cached);
      } catch (e) {
        this._log.warn(TAG, "could not save the lists: " + e.message);
      }
      return lists;
    } catch (e) {
      state.failedAt = this._now();
      this._log.warn(TAG, "could not refresh the lists: " + e.message);
      return this._keyValue() === key ? state.cached?.lists ?? null : null;
    }
  }

  async lists() {
    const key = this._keyValue();
    if (!key) return null;
    const state = this._forKey(key);
    const now = this._now();
    if (state.cached && now - state.cached.at < DAY_MS) return state.cached.lists;
    if (state.failedAt != null && now - state.failedAt < RETRY_MS) return state.cached?.lists ?? null;
    state.pending ??= this._refresh(key, state, now).finally(() => { state.pending = null; });
    return state.pending;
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

module.exports = { Tmdb, TMDB_BASE };
