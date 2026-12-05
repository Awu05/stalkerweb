'use strict';

// Keeps the saved VOD lists (vod/VodListStore) fresh: once a day, while the
// server is connected to its portal, every Movies and Series category is read
// again in turn (VodManager.refreshListing, paced as any read) and saved when
// complete. A set time or Refresh now can wake an asleep server.

const { vodLayout } = require('../lib/seriesCategories');
const { lastOccurrence, nextOccurrence } = require('../lib/schedule');
const log = require('../logger');
const TAG = 'VodRefresher';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const RETRY_AFTER_FAILED_PASS_MS = 60 * 60 * 1000;
const RATE_LIMIT_PAUSE_MS = 60 * 1000;
const PAUSE_SLICE_MS = 15 * 1000;   // a pause counts as use this often (the idle timeout can be 1 minute)

class VodRefresher {
  constructor({
    appState, now = Date.now, checkEveryMs = CHECK_EVERY_MS, periodMs = DAY_MS,
    rateLimitPauseMs = RATE_LIMIT_PAUSE_MS, wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  }) {
    this.appState = appState;
    this.now = now;
    this.checkEveryMs = checkEveryMs;
    this.periodMs = periodMs;
    this.rateLimitPauseMs = rateLimitPauseMs;   // the portal said "too many requests" (HTTP 429)
    this.wait = wait;
    this.mode = 'refresh';       // what the pass under way is: a full 'refresh', or a 'retry' of failed lists
    this.pass = null;            // the pass under way
    this.cancelled = false;      // Cancel was asked for the pass under way: it stops after the list being read
    this.done = 0;
    this.total = 0;
    this.lastAt = null;          // without a store: this process's last pass
    this.lastStore = null;       // the last connection's saved lists (shown while asleep)
    this.timer = null;
    this.schedule = { enabled: true, time: null };   // lib/schedule.js: a set time of day, or null: whenever a day has passed
  }

  /** Settings → Connection: { enabled, time }. */
  setSchedule(schedule) {
    const next = { enabled: schedule.enabled !== false, time: schedule.time ?? null };
    if (next.enabled === this.schedule.enabled && next.time === this.schedule.time) return;
    this.schedule = next;
    this.retryAt = 0;
  }

  start() {
    this.stop();
    this.timer = setInterval(() => { this.tick().catch((e) => log.warn(TAG, `check failed: ${e.message}`)); }, this.checkEveryMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  _connected() {
    return !!this.appState.vodManager && !this.appState.asleep;
  }

  // The connection's saved lists — or, while asleep (no connection), the last
  // connection's: the Settings card still says what's saved.
  _store() {
    const vm = this.appState.vodManager;
    if (vm) {
      if (vm.store) this.lastStore = vm.store;
      return vm.store ?? null;
    }
    return this.appState.sleepingVodStore ?? this.lastStore;
  }

  // From the store; this process's own last pass only when there's no store
  // at all (never another connection's time).
  _lastRefreshAt() {
    const store = this._store();
    return store ? store.lastFullRefreshAt() : this.lastAt;
  }

  nextRefreshAt(last = this._lastRefreshAt()) {
    const { enabled, time } = this.schedule;
    if (!enabled) return null;
    let next = last == null ? null : last + this.periodMs;
    if (time) {
      const now = this.now();
      const due = lastOccurrence(now, time);
      next = last != null && last >= due ? nextOccurrence(now, time) : due;
    }
    return this.retryAt ? Math.max(next ?? 0, this.retryAt) : next;
  }

  /** The timer's check: a pass when connected and a day has gone by. */
  async tick() {
    this._store();   // noted while connected, for the card while asleep
    if (this._connected()) await this._noteLayout(this.appState.vodManager);
    if (!this.schedule.enabled || this.pass) return;
    const next = this.nextRefreshAt();
    if (next != null && this.now() < next) return;
    if (this.schedule.time) {
      // A set time of day: once the time has come round since the last pass, the pass runs — waking
      // the server for it if it was asleep (that is what scheduling it is for).
      if (this._connected()) { await this._run(); return; }
      try {
        await this.refreshNow();
      } catch (e) {
        this.retryAt = this.now() + RETRY_AFTER_FAILED_PASS_MS;
        log.warn(TAG, `scheduled refresh: could not reach the portal: ${e.message}`);
      }
      return;
    }
    if (!this._connected()) return;
    await this._run();
  }

  /**
   * Refresh now: a pass at once (waking the server), or the one already under
   * way — a retry of failed lists under way: the full pass right after it.
   */
  async refreshNow() {
    if (this.pass) {
      if (this.mode !== 'retry') return this.pass;
      this._fullNext ??= this.pass.catch(() => {}).then(() => { this._fullNext = null; return this.refreshNow(); });
      return this._fullNext;
    }
    this.mode = 'refresh';
    this.pass = (async () => {
      if (this.appState.asleep || !this.appState.vodManager) await this.appState.ensureSession?.();
      if (!this.appState.vodManager) return;
      await this._passOver(this.appState.vodManager);
    })().finally(() => { this.pass = null; this.cancelled = false; });
    return this.pass;
  }

  _run() {
    this.mode = 'refresh';
    this.pass = this._passOver(this.appState.vodManager).finally(() => { this.pass = null; this.cancelled = false; });
    return this.pass;
  }

  /**
   * Retry failed: reads again only the lists that failed (the tracker's), the
   * ones read fine left as they are; wakes the server like Refresh now. Not a
   * full refresh: the daily pass keeps its time.
   */
  async retryFailed() {
    if (this.pass) return this.pass;
    const tracker = this.appState.listRefresh;
    if (!tracker?.failures().length) return;   // nothing to retry: the server isn't woken for it
    this.mode = 'retry';
    this.pass = (async () => {
      if (this.appState.asleep || !this.appState.vodManager) await this.appState.ensureSession?.();
      const vm = this.appState.vodManager;
      if (!vm) return;
      // A list no longer the portal's (its category gone) can't be read again: forgotten.
      const current = await this._steps(vm);
      const keys = [];
      for (const { key } of tracker.failures()) {
        if (current && !current.includes(key)) tracker.forget(key);
        else keys.push(key);
      }
      if (!keys.length) return;
      log.info(TAG, `retrying ${keys.length} lists that failed`);
      await this._readEach(vm, keys);
    })().finally(() => { this.pass = null; this.cancelled = false; });
    return this.pass;
  }

  /**
   * Cancel: the pass under way (a full refresh or a retry) stops after the list
   * being read — one list can't be cut short part-way — and no later list is read.
   * Lists already read stay saved; a stopped pass doesn't count as a refresh,
   * and the daily check leaves it for an hour before it would start another.
   * False when nothing is running.
   */
  cancel() {
    if (!this.pass) return false;
    this.cancelled = true;
    return true;
  }

  // The connection still the one the pass began on (and its channel list's).
  _same(vm, cm) {
    return this.appState.vodManager === vm && this.appState.channelManager === cm;
  }

  // The rate limit's pause: in slices, each counting as use (the idle timeout
  // mustn't drop the session meanwhile). False when the connection changed.
  async _pause(vm, cm) {
    for (let left = this.rateLimitPauseMs; left > 0;) {
      const ms = Math.min(PAUSE_SLICE_MS, left);
      await this.wait(ms);
      left -= ms;
      if (this.cancelled || !this._same(vm, cm)) return false;
      this.appState.touchActivity?.();
    }
    return true;
  }

  // One list read again: the channel list ('live') or a category ('vod:5').
  // Whether it read fine — it didn't throw, and this read recorded no failure
  // (an older one, from before it, doesn't count).
  async _readOne(vm, cm, key) {
    const tracker = this.appState.listRefresh;
    const before = tracker?.failure(key);
    try {
      if (key === 'live') await cm?.refreshChannels();
      else {
        const [type, ...rest] = key.split(':');
        await vm.refreshListing(type, rest.join(':'));
      }
    } catch (e) {
      log.warn(TAG, `${key}: ${e.message} — skipped`);
      return false;
    }
    const after = tracker?.failure(key);
    return !after || after === before;
  }

  /**
   * Reads [keys] in turn: how many read fine, or null when the connection
   * changed part-way. Each step counts as use (the idle timeout mustn't drop
   * the session part-way). The portal's rate limit (HTTP 429): that list is
   * tried once more after a pause; throttled again, every following list waits
   * as long first, for the rest of the pass.
   */
  async _readEach(vm, keys) {
    const tracker = this.appState.listRefresh;
    const cm = this.appState.channelManager;   // 'live' is this connection's channel list
    const changed = () => {
      if (this.cancelled) {
        this.retryAt = this.now() + RETRY_AFTER_FAILED_PASS_MS;
        log.info(TAG, 'refresh cancelled');
      } else log.info(TAG, 'the connection changed — refresh stopped');
      return null;
    };
    this.done = 0;
    this.total = keys.length;
    let read = 0;
    let slow = false;
    for (const key of keys) {
      if (this.cancelled || !this._same(vm, cm)) return changed();
      if (slow && !(await this._pause(vm, cm))) return changed();
      // A rate-limited first try isn't announced (toast, notification) unless the second fails too.
      tracker?.hold(key);
      let ok;
      try {
        ok = await this._readOne(vm, cm, key);
        if (!ok && tracker?.rateLimited(key)) {
          log.warn(TAG, `${key}: the portal is rate-limiting — trying again in ${Math.round(this.rateLimitPauseMs / 1000)} s`);
          if (!(await this._pause(vm, cm))) return changed();
          ok = await this._readOne(vm, cm, key);
          if (!ok && tracker.rateLimited(key) && !slow) {
            slow = true;
            log.warn(TAG, `the portal keeps rate-limiting — slowing down to one list every ${Math.round(this.rateLimitPauseMs / 1000)} s`);
          }
        }
      } finally {
        tracker?.release(key);
      }
      if (ok) read++;
      this.done++;
      this.appState.touchActivity?.();
    }
    return read;
  }

  // Which categories are the Series ones — on a portal without a series section,
  // movie categories named for shows (lib/seriesCategories.js) — so the card
  // counts and names them as series. From the cached category lists.
  async _noteLayout(vm) {
    try { this.layout = await vodLayout(vm); } catch { /* keep the last one */ }
    return this.layout;
  }

  // Series categories kept in the movie section (and not also movie ones).
  _showsInMovies() {
    const l = this.layout;
    if (!l || l.seriesType !== 'vod' || !l.series?.length) return new Set();
    const movies = new Set(l.movies.map((c) => String(c.id)));
    return new Set(l.series.map((c) => String(c.id)).filter((id) => !movies.has(id)));
  }

  // Every list of the connection, in order: the channel list, then each movie
  // and series category ('vod:5'). Null when the categories can't be had.
  async _steps(vm) {
    let layout;
    try { layout = this.layout = await vodLayout(vm); } catch { return null; }   // never an older one: it may be another portal's
    const seen = new Set();
    const order = [
      ...layout.movies.map((c) => ['vod', c.id]),
      ...layout.series.map((c) => [layout.seriesType, c.id]),
    ].map(([type, id]) => `${type}:${id}`).filter((k) => (seen.has(k) ? false : (seen.add(k), true)));
    return [...(this.appState.channelManager ? ['live'] : []), ...order];
  }

  async _passOver(vm) {
    if (vm.store) this.lastStore = vm.store;
    const steps = await this._steps(vm);
    if (!steps) throw new Error('could not read the portal\'s categories');
    log.info(TAG, `refreshing ${steps.length} lists (channels, movie and series categories)`);
    const read = await this._readEach(vm, steps);
    if (read === null) return;   // the connection changed
    // A failure of a list that's no longer the portal's (its category gone): forgotten.
    const tracker = this.appState.listRefresh;
    for (const { key } of tracker?.failures() ?? []) if (!steps.includes(key)) tracker.forget(key);
    // Nothing read at all (the portal down, or refusing): not a refresh — the
    // saved lists stay as they were, and it's tried again in an hour, not a day.
    if (read === 0 && this.total > 0) {
      this.retryAt = this.now() + RETRY_AFTER_FAILED_PASS_MS;
      log.warn(TAG, 'no list could be read — trying again in an hour');
      return;
    }
    this.retryAt = null;
    const at = this.now();
    this.lastAt = at;
    vm.store?.setLastFullRefreshAt(at);
    log.info(TAG, `refreshed ${read} of ${this.total} lists`);
  }

  // A tracker key ('live', 'vod:<id>', 'series:<id>') as the app names it.
  _what(key) {
    if (key === 'live') return 'Channels';
    const [type, ...rest] = String(key).split(':');
    const id = rest.join(':');
    const title = this.appState.vodManager?.categoryTitle?.(key) ?? `category ${id}`;
    const series = type === 'series' || (type === 'vod' && this._showsInMovies().has(id));
    return `${series ? 'Series' : 'Movies'} → ${title}`;
  }

  status() {
    const last = this._lastRefreshAt();
    const snap = this.appState.listRefresh?.snapshot() ?? { running: [], lastError: null };
    const err = snap.lastError;
    const store = this._store();
    const counts = store?.counts() ?? { vod: 0, series: 0, live: 0 };
    // Shows kept in the movie section are counted as series, not movies.
    const shows = [...this._showsInMovies()].reduce((n, id) => n + (store?.countOf?.('vod', id) ?? 0), 0);
    counts.vod -= shows;
    counts.series += shows;
    return {
      running: !!this.pass,
      cancelling: !!this.pass && this.cancelled,
      done: this.done,
      total: this.total,
      lastRefreshAt: last,
      scheduleEnabled: this.schedule.enabled,
      nextAt: this.nextRefreshAt(last),
      saved: { movies: counts.vod, series: counts.series, channels: counts.live ?? 0 },
      // Lists being read again right now, beyond a full pass (the pages' "Updating…").
      refreshing: { channels: snap.running.includes('live'), categories: snap.running.filter((k) => k !== 'live').length },
      // The last re-read that failed, until that list is read fine again.
      lastError: err ? { at: err.at, what: this._what(err.key), message: err.message } : null,
      // Every list that failed and hasn't read fine since (Retry failed), and what's running.
      failed: (this.appState.listRefresh?.failures() ?? []).map((f) => ({ what: this._what(f.key), message: f.message })),
      mode: this.mode,
    };
  }
}

module.exports = { VodRefresher, DAY_MS };
