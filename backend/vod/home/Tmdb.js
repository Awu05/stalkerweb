'use strict';

// TMDB lists and status, cached by credential. Requests carry no viewer data.

const fs = require('fs');
const { createHash } = require('crypto');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const log = require('../../logger');

const TAG = 'tmdb';
const TIMEOUT_MS = 10000;
const LIST_TIMEOUT_MS = 25000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;   // a failed refresh waits this long

const TMDB_BASE = 'https://api.themoviedb.org/3';
const MAX_LIST_PAGES = 6;

const LISTS = {
  trendingMovies: '/trending/movie/week',
  trendingSeries: '/trending/tv/week',
  popularMovies: '/movie/popular',
  popularSeries: '/tv/popular',
  animeMovies: '/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc',
  animeSeries: '/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc',
};

function mapTitle(r) {
  return {
    title: r.title ?? r.name ?? '',
    originalTitle: r.original_title ?? r.original_name ?? '',
    year: parseInt((r.release_date ?? r.first_air_date ?? '').slice(0, 4), 10) || null,
  };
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

  async _get(pathAndQuery, key, timeout = TIMEOUT_MS) {
    const headers = { Accept: 'application/json' };
    let url = TMDB_BASE + pathAndQuery;
    // A v4 read access token is a JWT; a v3 key is a query parameter.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url += `${pathAndQuery.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`;
    return this._fetch(url, { headers, signal: globalThis.AbortSignal.timeout(timeout) });
  }

  async _list(listPath, key) {
    const items = [];
    const seen = new Set();
    const sep = listPath.includes('?') ? '&' : '?';
    const deadline = Date.now() + LIST_TIMEOUT_MS;
    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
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
      const items = await this._list(LISTS[name], key);
      if (this._keyValue() !== key || this._state !== state) return;
      state.lists[name] = items;
      state.updatedAt[name] = this._now();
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
