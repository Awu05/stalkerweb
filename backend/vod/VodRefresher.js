'use strict';

// Keeps the saved VOD lists (vod/VodListStore) fresh: once a day, while the
// server is connected to its portal, every Movies and Series category is read
// again in turn (VodManager.refreshListing, paced as any read) and saved when
// complete. An asleep server isn't woken for it — the pass runs at the next
// check after a wake. Refresh now (Settings) runs a pass at once, waking the
// server if need be. One pass at a time.

const { vodLayout } = require('../lib/seriesCategories');
const log = require('../logger');
const TAG = 'VodRefresher';

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;
const RETRY_AFTER_FAILED_PASS_MS = 60 * 60 * 1000;

class VodRefresher {
  constructor({ appState, now = Date.now, checkEveryMs = CHECK_EVERY_MS, periodMs = DAY_MS }) {
    this.appState = appState;
    this.now = now;
    this.checkEveryMs = checkEveryMs;
    this.periodMs = periodMs;
    this.pass = null;            // the pass under way
    this.done = 0;
    this.total = 0;
    this.lastAt = null;          // without a store: this process's last pass
    this.lastStore = null;       // the last connection's saved lists (shown while asleep)
    this.timer = null;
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
    return this.lastStore ?? null;
  }

  // From the store; this process's own last pass only when there's no store
  // at all (never another connection's time).
  _lastRefreshAt() {
    const store = this._store();
    return store ? store.lastFullRefreshAt() : this.lastAt;
  }

  /** The timer's check: a pass when connected and a day has gone by. */
  async tick() {
    this._store();   // noted while connected, for the card while asleep
    if (this._connected()) await this._noteLayout(this.appState.vodManager);
    if (this.pass || !this._connected()) return;
    if (this.retryAt && this.now() < this.retryAt) return;   // the last pass read nothing
    const last = this._lastRefreshAt();
    if (last != null && this.now() - last < this.periodMs) return;
    await this._run();
  }

  /** Refresh now: a pass at once (waking the server), or the one already under way. */
  async refreshNow() {
    if (this.pass) return this.pass;
    this.pass = (async () => {
      if (this.appState.asleep || !this.appState.vodManager) await this.appState.ensureSession?.();
      if (!this.appState.vodManager) return;
      await this._passOver(this.appState.vodManager);
    })().finally(() => { this.pass = null; });
    return this.pass;
  }

  _run() {
    this.pass = this._passOver(this.appState.vodManager).finally(() => { this.pass = null; });
    return this.pass;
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

  async _passOver(vm) {
    if (vm.store) this.lastStore = vm.store;
    const layout = await this._noteLayout(vm);
    const seen = new Set();
    const order = [
      ...layout.movies.map((c) => ['vod', c.id]),
      ...layout.series.map((c) => [layout.seriesType, c.id]),
    ].filter(([type, id]) => { const k = `${type}:${id}`; return seen.has(k) ? false : (seen.add(k), true); });
    const channels = this.appState.channelManager;
    this.done = 0;
    this.total = order.length + (channels ? 1 : 0);
    log.info(TAG, `refreshing ${channels ? 'the channels and ' : ''}${order.length} movie and series categories`);
    // Each step counts as use: a pass is work under way, and the idle timeout
    // dropping the session part-way would stop it (and the next would start over).
    let read = 0;
    if (channels) {
      try {
        await channels.refreshChannels();
        read++;
      } catch (e) {
        log.warn(TAG, `channels: ${e.message} — skipped`);
      }
      this.done++;
      this.appState.touchActivity?.();
    }
    for (const [type, id] of order) {
      if (this.appState.vodManager !== vm) {
        log.info(TAG, 'the connection changed — refresh stopped');
        return;
      }
      try {
        await vm.refreshListing(type, id);
        read++;
      } catch (e) {
        log.warn(TAG, `${type}/${id}: ${e.message} — skipped`);
      }
      this.done++;
      this.appState.touchActivity?.();
    }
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
      done: this.done,
      total: this.total,
      lastRefreshAt: last,
      nextAt: last != null ? last + this.periodMs : null,
      saved: { movies: counts.vod, series: counts.series, channels: counts.live ?? 0 },
      // Lists being read again right now, beyond a full pass (the pages' "Updating…").
      refreshing: { channels: snap.running.includes('live'), categories: snap.running.filter((k) => k !== 'live').length },
      // The last re-read that failed, until that list is read fine again.
      lastError: err ? { at: err.at, what: this._what(err.key), message: err.message } : null,
    };
  }
}

module.exports = { VodRefresher, DAY_MS };
