'use strict';

// Each VOD category's last complete title list, kept on disk so Movies and
// Series (and their added "All") open at once — after an hour, after a
// restart — while the portal is re-read behind them (VodManager, VodRefresher).
//
// One folder per portal and MAC (another connection never reads this one's
// titles), one file per category, plus meta.json for the last full refresh.
// Files are written whole (a .tmp, then renamed), and one that can't be read
// counts as not saved.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const log = require('../logger');
const TAG = 'VodListStore';

const fileOf = (type, categoryId) => `${type}-${encodeURIComponent(String(categoryId))}.json`;
const META = 'meta.json';

class VodListStore {
  constructor(dir, portal, mac) {
    const key = crypto.createHash('sha1').update(`${String(portal).trim()}|${String(mac).trim().toUpperCase()}`).digest('hex').slice(0, 16);
    this.dir = path.join(dir, key);
    this._lists = new Map();   // file name → { items, savedAt } | null (read once)
    this._allRead = false;
  }

  _read(name) {
    if (this._lists.has(name)) return this._lists.get(name);
    let value = null;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
      if (Array.isArray(raw?.items) && Number.isFinite(raw?.savedAt)) value = { items: raw.items, savedAt: raw.savedAt };
    } catch (e) {
      if (e.code !== 'ENOENT') log.warn(TAG, `${name}: not readable (${e.message}) — read again from the portal`);
    }
    this._lists.set(name, value);
    return value;
  }

  _write(name, data) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, name);
    fs.writeFileSync(file + '.tmp', JSON.stringify(data));
    fs.renameSync(file + '.tmp', file);
  }

  /** A category's saved list, { items, savedAt }, or null. */
  get(type, categoryId) {
    return this._read(fileOf(type, categoryId));
  }

  /** Keeps a complete list; a failed write is logged and changes nothing. */
  save(type, categoryId, items, now = Date.now()) {
    const name = fileOf(type, categoryId);
    try {
      this._write(name, { savedAt: now, items });
      this._lists.set(name, { items, savedAt: now });
    } catch (e) {
      log.warn(TAG, `${name}: couldn't save (${e.message})`);
    }
  }

  /** Titles saved per section. */
  counts() {
    if (!this._allRead) {
      let names = [];
      try { names = fs.readdirSync(this.dir); } catch { /* nothing saved yet */ }
      for (const n of names) if (n.endsWith('.json') && n !== META) this._read(n);
      this._allRead = true;
    }
    const out = { vod: 0, series: 0 };
    for (const [name, v] of this._lists) {
      if (!v) continue;
      const type = name.slice(0, name.indexOf('-'));
      if (type in out) out[type] += v.items.length;
    }
    return out;
  }

  lastFullRefreshAt() {
    try {
      const at = JSON.parse(fs.readFileSync(path.join(this.dir, META), 'utf8')).lastFullRefreshAt;
      return Number.isFinite(at) ? at : null;
    } catch {
      return null;
    }
  }

  setLastFullRefreshAt(ts) {
    try { this._write(META, { lastFullRefreshAt: ts }); } catch (e) { log.warn(TAG, `meta: couldn't save (${e.message})`); }
  }
}

module.exports = { VodListStore };
