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

  start(key) { this.running.add(key); }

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
