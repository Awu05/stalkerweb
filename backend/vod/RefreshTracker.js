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
  }

  start(key) { this.running.add(key); }

  /** A read that won't happen after all (its connection went): forgotten, a failure kept. */
  cancel(key) { this.running.delete(key); }

  done(key) {
    this.running.delete(key);
    if (this.lastError?.key === key) this.lastError = null;
  }

  failed(key, message) {
    this.running.delete(key);
    this.lastError = { at: this.now(), key, message: String(message || 'failed') };
  }

  isRunning(key) { return this.running.has(key); }

  snapshot() {
    return { running: [...this.running], lastError: this.lastError };
  }
}

module.exports = { RefreshTracker };
