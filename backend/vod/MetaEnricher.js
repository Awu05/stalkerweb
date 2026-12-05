'use strict';

// Fills in what the portal leaves out of a title — genres, rating, country —
// from TMDB (only while a TMDB key is set) and, for anime, AniList first (no key
// needed), in the background. What it learns
// is kept in one small file and is added to the listings the VOD page filters
// (routes/vod.js /listing), so the genre, rating and country filters cover the
// titles the portal sent nothing for, and take their place over what the portal sent. One title at a time, paced, so it never
// competes with playback; a title nobody knows is tried again after a month (or
// at once with retryMissed). It runs once a day, and a title opened without any
// details is looked up on its own then (learn, from routes/vodHome.js).

const fs = require('fs');
const path = require('path');
const { setImmediate } = require('node:timers');
const { writeJsonAtomic } = require('../lib/jsonFile');
const { catalogIndex, peekCatalogIndex } = require('./home/catalog');
const { normalizeTitle, yearOf } = require('./home/titleMatch');
const { isAnime } = require('./home/recommend');
const { nextOccurrence } = require('../lib/schedule');
const { listKind: kindOf } = require('../lib/vodTitle');
const log = require('../logger');

const TAG = 'vodMeta';
const MISS_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
const SAVE_EVERY = 25;
const SLICE = 1000;   // titles looked at before letting other requests in
const RATE_LIMIT_TRIES = 4;
const FLAKY_WAIT_MS = 5_000;
const MAX_SKIPS_IN_A_ROW = 5;

/** A failure that is the network's or the service's, not the title's: a timeout, a dropped connection, a 5xx. */
function isTransient(e) {
  return e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.status >= 500
    || /abort|time.?d? ?out|fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket|network/i.test(e?.message ?? '');
}

function describeFailure(e, source) {
  const name = source || 'The service';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /abort|time.?d? ?out/i.test(e?.message ?? '')) return `${name} didn't answer in time`;
  return `${name}: ${e?.message || 'could not be reached'}`;
}
const RATE_LIMIT_WAIT_MS = 60_000;
const RATE_LIMIT_MAX_WAIT_MS = 5 * 60_000;

// Worked out once per catalogue entry (the catalogue's entries are kept between reads): a pass over
// all 30,000 titles would otherwise normalize every name again each time one is asked for.
const keys = new WeakMap();
const keyOf = (item) => {
  if (!item || typeof item !== 'object') return `movie|${normalizeTitle(item?.name)}|`;
  let key = keys.get(item);
  if (key === undefined) {
    key = `${kindOf(item)}|${normalizeTitle(item.name)}|${yearOf(item) ?? ''}`;
    keys.set(item, key);
  }
  return key;
};

/**
 * What someone typed to point a not-found title at the right entry: a TMDB or
 * AniList link, a bare TMDB id, or another title to search for. null when it is
 * none of those (a link to some other site).
 */
function parseHint(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  let m = text.match(/themoviedb\.org\/(movie|tv)\/(\d+)/i);
  if (m) return { tmdbId: Number(m[2]), kind: m[1].toLowerCase() === 'tv' ? 'series' : 'movie' };
  m = text.match(/anilist\.co\/anime\/(\d+)/i);
  if (m) return { anilistId: Number(m[1]) };
  if (/^\d+$/.test(text)) return { tmdbId: Number(text) };
  if (/^https?:\/\//i.test(text)) return null;
  return { query: text };
}

class MetaEnricher {
  /**
   * @param {{ appState: object, tmdb: object, anilist?: object, file: string, delayMs?: number, anilistDelayMs?: number, now?: () => number }} opts
   * anilistDelayMs: AniList allows 90 requests a minute (30 when it is struggling), so its lookups are paced to stay under that.
   */
  constructor({ appState, tmdb, anilist = null, file, delayMs = 250, anilistDelayMs = 2000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now }) {
    this._appState = appState;
    this._tmdb = tmdb;
    this._anilist = anilist;
    this._anilistDelayMs = anilistDelayMs;
    this._sleep = sleep;
    this._file = file;
    this._delayMs = delayMs;
    this._now = now;
    this._map = null;
    this._resolving = new Set();
    this._revision = 0;
    this._unsaved = 0;
    this._progress = { running: false, total: 0, done: 0, found: 0, foundBy: {}, missed: 0, skipped: 0, skipReason: '', mode: 'fill', current: '', source: '', waitingUntil: 0, startedAt: 0, finishedAt: 0, error: '' };
    this._cancel = false;
    this._lastAt = 0;
    this._started = false;
    this._timer = null;
    this._schedule = { enabled: true, time: '00:00' };
  }

  _load() {
    if (!this._map) {
      try { this._map = JSON.parse(fs.readFileSync(this._file, 'utf8')) ?? {}; } catch { this._map = {}; }
    }
    return this._map;
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this._file), { recursive: true });
      writeJsonAtomic(this._file, this._map);
      this._unsaved = 0;
    } catch (e) {
      log.warn(TAG, `could not save the details: ${e.message}`);
    }
  }

  /** What TMDB told us about a catalogue title: { genres, rating, countries }, or null. */
  lookup(item) {
    const hit = this._load()[keyOf(item)];
    return hit && !hit.miss ? hit : null;
  }

  /** The item with TMDB's / AniList's genres, rating and country in place of the portal's (the portal's stay where they have nothing). */
  enrich(item) {
    const hit = this.lookup(item);
    if (!hit) return item;
    const out = { ...item };
    if (hit.genres?.length) out.genres = hit.genres;
    if (hit.rating > 0) out.rating = hit.rating;
    if (hit.countries?.length) out.country = hit.countries.join(', ');
    return out;
  }

  /** What the saved file holds: how many titles TMDB knew, how many it didn't, and when it last learned something. */
  _saved() {
    let found = 0;
    let missed = 0;
    let retried = 0;
    const foundBy = {};
    let at = this._lastAt;
    for (const v of Object.values(this._load())) {
      if (v.miss) { missed++; if (v.retried) retried++; } else { found++; if (v.via) foundBy[v.via] = (foundBy[v.via] ?? 0) + 1; }
      if (v.at > at) at = v.at;
    }
    return { found, foundBy, missed, retried, lastAt: at };
  }

  /** Whether there is anything to look titles up with (cheap, unlike status). */
  configured() {
    return this._enabled();
  }

  _enabled() {
    return this._tmdb.configured() || !!this._anilist;
  }

  /** One lookup, waiting out a rate limit (HTTP 429, for as long as the service asks) and trying the same title again. */
  async _withBackoff(entry, hint, progress = null) {
    const lookup = { source: '', pace: 0 };
    for (let attempt = 1; ; attempt++) {
      try {
        const details = await this._lookup(entry, hint, lookup, progress);
        return { details, pace: lookup.pace };
      } catch (e) {
        const limited = e.status === 429;
        const flaky = isTransient(e);
        if ((!limited && !flaky) || (progress && this._cancel)) throw e;
        if (attempt >= RATE_LIMIT_TRIES) {
          throw Object.assign(new Error(describeFailure(e, lookup.source), { cause: e }), { transient: true });
        }
        const wait = limited ? Math.min(e.retryAfterMs ?? RATE_LIMIT_WAIT_MS, RATE_LIMIT_MAX_WAIT_MS) : FLAKY_WAIT_MS;
        log.warn(TAG, `${lookup.source}: ${limited ? 'too many requests' : describeFailure(e, lookup.source)}; waiting ${Math.round(wait / 1000)} s`);
        if (progress) progress.waitingUntil = this._now() + wait;
        await this._sleep(wait);
        if (progress) progress.waitingUntil = 0;
        if (progress && this._cancel) throw e;
      }
    }
  }

  /** Anime go to AniList first; TMDB covers the rest (and an anime AniList lacks) while its key is set. */
  async _lookup(e, hint, lookup, progress) {
    const query = {
      kind: hint?.kind ?? kindOf(e),
      name: hint?.query ?? e.name,
      year: hint?.query ? null : yearOf(e),
    };
    const use = (source, delay) => {
      if (progress) progress.source = source;
      lookup.source = source;
      lookup.pace = Math.max(lookup.pace, delay);
    };
    if (this._anilist && (hint?.anilistId || (isAnime(e) && !hint?.tmdbId))) {
      use('AniList', this._anilistDelayMs);
      const d = await this._anilist.details({ ...query, anilistId: hint?.anilistId ?? null, fresh: true });
      if (d) return { ...d, countries: d.countries?.length ? d.countries : ['Japan'], via: 'AniList' };
    }
    if (!this._tmdb.configured()) return null;
    use('TMDB', this._delayMs);
    // fresh: a pass someone started searches again; it does not trust an old "no match" saved from opening the title.
    const d = await this._tmdb.details({ ...query, tmdbId: hint?.tmdbId ?? null, fresh: true });
    return d ? { ...d, via: 'TMDB' } : null;
  }

  _entry(details, hint) {
    return details
      ? { at: this._now(), genres: details.genres ?? [], rating: details.rating || 0, countries: details.countries ?? [], ...(details.via ? { via: details.via } : {}), ...(hint ? { hint } : {}) }
      : { at: this._now(), miss: true, ...(hint ? { hint } : {}) };
  }

  /** The catalogue titles that were looked up and not found: [{ key, name, year, kind, hint }], by name. */
  missed() {
    const store = this._appState.vodManager?.store ?? this._appState.sleepingVodStore;
    const map = this._load();
    const seen = new Set();
    const out = [];
    for (const e of catalogIndex(store).entries) {
      const key = keyOf(e);
      if (!map[key]?.miss || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, name: e.name, year: yearOf(e) ?? '', kind: kindOf(e), hint: map[key].hint ?? null, entry: e });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Points a not-found title at the right entry (a TMDB / AniList link or id, or
   * another name to search for) and looks it up at once. The hint is kept, so a
   * title that still isn't found is tried with it on the next pass. { found }.
   */
  async resolve(key, input) {
    if (this._resolving.has(key)) throw Object.assign(new Error('A correction is already in progress for this title.'), { status: 409 });
    const target = this.missed().find((m) => m.key === key);
    if (!target) throw Object.assign(new Error('That title is not in the not-found list.'), { status: 404 });
    const hint = parseHint(input);
    if (!hint) throw Object.assign(new Error('Paste a TMDB or AniList link, a TMDB id, or another title to search for.'), { status: 400 });
    if (!this._enabled()) throw Object.assign(new Error('Nothing to look titles up with yet.'), { status: 400 });
    const map = this._load();
    this._resolving.add(key);
    try {
      const { details } = await this._withBackoff(target.entry, hint);
      if (details || !this.lookup(target.entry)) {
        map[key] = this._entry(details, hint);
        if (details) this._revision++;
        this._staleCount();
        this._lastAt = this._now();
        this._save();
      }
      return { found: !!details, title: details?.title ?? '' };
    } finally {
      this._resolving.delete(key);
    }
  }

  status() {
    const running = this._progress.running;
    return {
      configured: this._enabled(),
      tmdb: this._tmdb.configured(),
      anilist: !!this._anilist,
      revision: this._revision,
      ...this._progress,
      cancelling: running && this._cancel,
      saved: this._saved(),
      // Titles still to look up (not worth counting every 2 s while a pass runs).
      pending: running ? Math.max(0, this._progress.total - this._progress.done) : this._pendingCount(),
    };
  }

  /** Asks a running pass to stop after the title it is on. */
  cancel() {
    if (this._progress.running) this._cancel = true;
  }

  // The count is out of date (kept to show meanwhile, counted again at the next ask).
  _staleCount() {
    if (this._pendingCache) this._pendingCache.at = 0;
  }

  _store() {
    return this._appState.vodManager?.store ?? this._appState.sleepingVodStore;
  }

  /**
   * How many titles are still to look up, for the status the page asks for every
   * few seconds. Never walks the catalogue itself: it answers from the last count
   * (null until there is one) and, when the catalogue is already built, refreshes
   * the count in the background a slice at a time. Building the catalogue reads
   * every saved list, which on a slow disk keeps the whole server busy for a long
   * time; that is only ever done by a pass someone started (or midnight's).
   */
  _pendingCount() {
    const fresh = this._pendingCache && this._now() - this._pendingCache.at < 5 * 60_000;
    if (!fresh && !this._counting && peekCatalogIndex(this._store())) {
      this._counting = true;
      this._pending()
        .then((list) => { this._pendingCache = { at: this._now(), n: list.length }; })
        .catch((e) => log.warn(TAG, `could not count the titles left: ${e.message}`))
        .finally(() => { this._counting = false; });
    }
    return this._pendingCache?.n ?? null;
  }

  /** The titles to look up. Walked a slice at a time, so a long list never holds up other requests. */
  async _pending(onlyMissed = false) {
    const started = Date.now();
    const index = catalogIndex(this._store());
    const built = Date.now() - started;
    const seen = new Set();
    const map = this._load();
    const pending = [];
    let n = 0;
    for (const e of index.entries) {
      if (++n % SLICE === 0) await new Promise((resolve) => setImmediate(resolve));
      if (!this._tmdb.configured() && !(this._anilist && isAnime(e))) continue;
      const key = keyOf(e);
      if (key.split('|')[1] === '' || seen.has(key)) continue;
      seen.add(key);
      const known = map[key];
      if (onlyMissed) { if (known?.miss && !known.retried) pending.push(e); continue; }
      if (known && (!known.miss || this._now() - known.at < MISS_RETRY_MS)) continue;
      pending.push(e);
    }
    if (Date.now() - started > 2000) log.info(TAG, `worked out the ${pending.length} titles to look up in ${Date.now() - started} ms (reading the catalogue: ${built} ms)`);
    return pending;
  }

  /** One pass over the titles still missing details. Resolves when it is done or TMDB can't be reached. */
  async run({ onlyMissed = false, begun = false } = {}) {
    if (!begun) {
      if (this._progress.running || !this._enabled()) return;
      this._startProgress(onlyMissed);
    }
    const map = this._load();
    let completed = false;
    let skipsInARow = 0;
    try {
      const pending = await this._pending(onlyMissed);
      delete this._progress.starting;
      this._progress.total = pending.length;
      if (pending.length) log.info(TAG, `filling in details for ${pending.length} title(s)`);
      for (const e of pending) {
        if (this._cancel || !this._enabled()) break;
        const key = keyOf(e);
        const previous = map[key];
        if (this._resolving.has(key) || (previous && !previous.miss)) continue;
        this._progress.current = e.name;
        let result;
        try {
          result = await this._withBackoff(e, previous?.hint, this._progress);
          skipsInARow = 0;
        } catch (err) {
          if (this._cancel) break;
          if (!err.transient && err.status !== 429) throw err;
          // The service is struggling, not the title's fault: leave this one for the next pass and go on,
          // unless it keeps happening (then the service is down and the pass stops).
          this._progress.skipped++;
          this._progress.skipReason = err.message;
          log.warn(TAG, `skipped "${e.name}": ${err.message}`);
          if (++skipsInARow >= MAX_SKIPS_IN_A_ROW) throw new Error(`${err.message} (${MAX_SKIPS_IN_A_ROW} titles in a row)`, { cause: err });
          continue;
        }
        this._progress.done++;
        if (!this._resolving.has(key) && map[key] === previous) {
          const { details } = result;
          const entry = this._entry(details, previous?.hint);
          if (!details && onlyMissed) entry.retried = true;
          map[key] = entry;
          this._lastAt = this._now();
          if (details) {
            this._revision++;
            this._progress.found++;
            this._progress.foundBy[entry.via] = (this._progress.foundBy[entry.via] ?? 0) + 1;
          } else this._progress.missed++;
          if (++this._unsaved >= SAVE_EVERY) this._save();
        }
        if (result.pace && !this._cancel) await this._sleep(result.pace);
      }
      completed = !this._cancel && this._enabled();
    } catch (e) {
      log.warn(TAG, `stopped: ${e.message} (tried again tomorrow)`);
      this._progress.error = e.message;
    } finally {
      // A retry that went through every not-found title is over: the next one starts afresh.
      // One that was stopped keeps what it did, and the next carries on from there.
      if (onlyMissed && completed) {
        for (const entry of Object.values(map)) {
          if (!entry.retried) continue;
          delete entry.retried;
          this._unsaved++;
        }
      }
      this._staleCount();
      this._progress.running = false;
      delete this._progress.starting;
      this._progress.current = '';
      this._progress.source = '';
      this._progress.finishedAt = this._now();
      this._cancel = false;
      if (this._unsaved) this._save();
    }
  }

  /**
   * Starts a pass and answers at once: the pass is marked running now, and the catalogue is
   * walked for what to look up a moment later, so the request that asked is not kept waiting
   * (on a slow disk the first walk can take a while). { starting: true } until the walk is done.
   */
  begin({ onlyMissed = false } = {}) {
    if (this._progress.running || !this._enabled()) return this.liveStatus();
    this._startProgress(onlyMissed);
    setImmediate(() => this.run({ onlyMissed, begun: true }).catch((e) => {
      log.warn(TAG, e.message);
      this._progress = { ...this._progress, running: false, starting: false, error: e.message, finishedAt: this._now() };
    }));
    return this.liveStatus();
  }

  _startProgress(onlyMissed) {
    this._cancel = false;
    this._progress = { mode: onlyMissed ? 'retry' : 'fill', running: true, starting: true, total: 0, done: 0, found: 0, foundBy: {}, missed: 0, skipped: 0, skipReason: '', current: '', startedAt: this._now(), finishedAt: 0, error: '' };
  }

  /** The pass's own numbers, without the walks over the catalogue and the saved file that status makes. */
  liveStatus() {
    return { configured: this._enabled(), tmdb: this._tmdb.configured(), anilist: !!this._anilist, ...this._progress, cancelling: this._progress.running && this._cancel };
  }

  /** One pass over only the titles that were not found, tried again whatever their age. */
  retryMissed() {
    return this.run({ onlyMissed: true });
  }

  /**
   * A title opened with no details of its own: keep what a details lookup
   * already fetched for it (so the filters know it too). Does nothing for a
   * title already known.
   */
  learn(item, details) {
    if (!details || !normalizeTitle(item?.name)) return;
    if (this.lookup(item)) return;
    const countries = details.countries?.length ? details.countries : details.source === 'anilist' ? ['Japan'] : [];
    this._load()[keyOf(item)] = { at: this._now(), genres: details.genres ?? [], rating: details.rating || 0, countries };
    this._revision++;
    this._lastAt = this._now();
    this._staleCount();
    this._save();
  }

  /** Settings → Connection: { enabled, time } — the nightly pass, or none, at a time of day (server time). */
  setSchedule(schedule) {
    const next = { enabled: schedule.enabled !== false, time: schedule.time || '00:00' };
    if (next.enabled === this._schedule.enabled && next.time === this._schedule.time) return;
    this._schedule = next;
    if (this._started) this._arm();
  }

  /**
   * Looks for titles to fill in at the scheduled time (midnight, server time, unless set), every
   * day. Nothing runs at start-up, so a restart costs nothing; Start now runs a pass whenever one
   * is wanted.
   */
  start() {
    if (this._started) return;
    this._started = true;
    this._arm();
  }

  stop() {
    this._started = false;
    clearTimeout(this._timer);
    this._timer = null;
  }

  _arm() {
    clearTimeout(this._timer);
    this._timer = null;
    if (!this._schedule.enabled) return;
    const now = this._now();
    this._timer = setTimeout(() => {
      this._arm();
      this.run().catch((e) => log.warn(TAG, e.message));
    }, Math.max(1000, nextOccurrence(now, this._schedule.time) - now));
    this._timer.unref?.();
  }
}

module.exports = { MetaEnricher, keyOf, parseHint };
