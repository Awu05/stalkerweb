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
    this._held = new Map();       // lists being tried again at once: key → whether they failed meanwhile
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
    this._held.clear();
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
    const f = { at: this.now(), message: String(message || 'failed') };
    this._failures.delete(key);   // to the end: the newest last
    this._failures.set(key, f);
    // Being tried again (hold): not announced yet — only if it still fails (release).
    if (this._held.has(key)) this._held.set(key, true);
    else this.lastError = { key, ...f };
  }

  /**
   * [key] is being tried again at once (the portal's rate limit: a pause, then
   * a second read): a failure meanwhile is listed but not announced (lastError,
   * the toast and notification) until release — and not at all if it reads fine.
   */
  hold(key) { if (!this._held.has(key)) this._held.set(key, false); }

  release(key) {
    const failedMeanwhile = this._held.get(key);
    this._held.delete(key);
    const f = this._failures.get(key);
    if (failedMeanwhile && f) this.lastError = { at: this.now(), key, message: f.message };
  }

  /** A list that's gone (no longer the portal's): its failure forgotten. */
  forget(key) {
    this._failures.delete(key);
    if (this.lastError?.key === key) this.lastError = null;
  }

  /** [key]'s failure as recorded (a new one per failure), or undefined. */
  failure(key) { return this._failures.get(key); }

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
