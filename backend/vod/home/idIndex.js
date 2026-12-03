'use strict';

// Which external id a catalogue title was matched to (a name search's answer),
// kept on disk so opening a title again never searches again. A match is kept
// for good; "no match" is tried again after a week.

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const log = require('../../logger');

const MISS_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

class IdIndex {
  constructor(file, now = Date.now) {
    this.file = file;
    this._now = now;
    this._map = null;
  }

  _load() {
    if (!this._map) {
      try { this._map = JSON.parse(fs.readFileSync(this.file, 'utf8')) ?? {}; } catch { this._map = {}; }
    }
    return this._map;
  }

  /** undefined when never searched (or a miss is due again), null for a recent miss, else the id. */
  get(key) {
    const hit = this._load()[key];
    if (!hit) return undefined;
    if (hit.id != null) return hit.id;
    return this._now() - hit.at < MISS_RETRY_MS ? null : undefined;
  }

  set(key, id) {
    this._load()[key] = { id: id ?? null, at: this._now() };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      writeJsonAtomic(this.file, this._map);
    } catch (e) {
      log.warn('idIndex', `could not save ${path.basename(this.file)}: ${e.message}`);
    }
  }
}

module.exports = { IdIndex };
