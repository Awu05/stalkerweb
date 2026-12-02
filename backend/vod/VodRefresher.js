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

  _lastRefreshAt() {
    return this.appState.vodManager?.store?.lastFullRefreshAt() ?? this.lastAt;
  }

  /** The timer's check: a pass when connected and a day has gone by. */
  async tick() {
    if (this.pass || !this._connected()) return;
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

  async _passOver(vm) {
    const layout = await vodLayout(vm);
    const seen = new Set();
    const order = [
      ...layout.movies.map((c) => ['vod', c.id]),
      ...layout.series.map((c) => [layout.seriesType, c.id]),
    ].filter(([type, id]) => { const k = `${type}:${id}`; return seen.has(k) ? false : (seen.add(k), true); });
    this.done = 0;
    this.total = order.length;
    log.info(TAG, `refreshing ${order.length} movie and series categories`);
    for (const [type, id] of order) {
      if (this.appState.vodManager !== vm) {
        log.info(TAG, 'the connection changed — refresh stopped');
        return;
      }
      try {
        await vm.refreshListing(type, id);
      } catch (e) {
        log.warn(TAG, `${type}/${id}: ${e.message} — skipped`);
      }
      this.done++;
    }
    const at = this.now();
    this.lastAt = at;
    vm.store?.setLastFullRefreshAt(at);
    log.info(TAG, `refreshed ${order.length} categories`);
  }

  status() {
    const last = this._lastRefreshAt();
    const counts = this.appState.vodManager?.store?.counts() ?? { vod: 0, series: 0 };
    return {
      running: !!this.pass,
      done: this.done,
      total: this.total,
      lastRefreshAt: last,
      nextAt: last != null ? last + this.periodMs : null,
      saved: { movies: counts.vod, series: counts.series },
    };
  }
}

module.exports = { VodRefresher, DAY_MS };
