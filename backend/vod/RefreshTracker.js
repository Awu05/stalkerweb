'use strict';

// What's being read again from the portal right now — the channel list
// ('live') and VOD categories ('vod:<id>', 'series:<id>') — and the last one
// that failed: for the pages' "Updating…" notes, the Settings card, and the
// failure notification. One per server (appState.listRefresh), outliving
// connections. A failure is cleared by a later good re-read of the same list.

class RefreshTracker {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.running = new Set();
    this.lastError = null;   // { at, key, message }
    this._failures = new Map();   // every list that failed, until it reads fine: key → { at, message }
  }

  /**
   * The connection (portal + MAC: its saved lists' folder) the keys belong to.
   * Another one starts afresh: its categories are other ones, and an old
   * portal's failure must not stay on the card under the new one's names.
   */
  setScope(scope) {
    if (scope === this.scope) return;
    this.scope = scope;
    this.running.clear();
    this.lastError = null;
    this._failures.clear();
  }

  start(key) { this.running.add(key); }

  /** A read that won't happen after all (its connection went): forgotten, a failure kept. */
  cancel(key) { this.running.delete(key); }

  done(key) {
    this.running.delete(key);
    this._failures.delete(key);
    if (this.lastError?.key === key) this.lastError = null;
  }

  failed(key, message) {
    this.running.delete(key);
    this.lastError = { at: this.now(), key, message: String(message || 'failed') };
    this._failures.delete(key);   // to the end: the newest last
    this._failures.set(key, { at: this.lastError.at, message: this.lastError.message });
  }

  /** Every list that failed and hasn't read fine since (Retry failed), oldest first: [{ key, at, message }]. */
  failures() {
    return [...this._failures].map(([key, f]) => ({ key, ...f }));
  }

  /** Whether [key]'s last failure was the portal's rate limit (HTTP 429). */
  rateLimited(key) {
    return /\b429\b|rate.?limit/i.test(this._failures.get(key)?.message ?? '');
  }

  isRunning(key) { return this.running.has(key); }

  snapshot() {
    return { running: [...this.running], lastError: this.lastError };
  }
}

module.exports = { RefreshTracker };
