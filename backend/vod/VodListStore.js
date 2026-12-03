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

// encodeURIComponent leaves "*" alone, and Windows cannot name a file with it;
// the portal's "All" category has that id (lib/vodCategoryFilter.js), so
// encode it too — decodeURIComponent in savedCategories reads it back.
const fileOf = (type, categoryId) => `${type}-${encodeURIComponent(String(categoryId)).replace(/\*/g, '%2A')}.json`;
const META = 'meta.json';

// A portal address as the server connects to it (routes/auth.js): ending in /c/.
function normalizePortal(url) {
  return String(url).trim().replace(/\/c\/?$/, '').replace(/\/?$/, '') + '/c/';
}

// A connection's folder: [portal] as connected to (normalised), and its MAC.
function folderFor(dir, portal, mac) {
  const key = crypto.createHash('sha1').update(`${String(portal).trim()}|${String(mac).trim().toUpperCase()}`).digest('hex').slice(0, 16);
  return path.join(dir, key);
}

class VodListStore {
  /**
   * The folder of a saved connection (a profile: its portal as typed) —
   * removed with it (routes/profiles.js).
   */
  static folderForProfile(dir, portal, mac) { return folderFor(dir, normalizePortal(portal), mac); }

  static normalizePortal(url) { return normalizePortal(url); }

  constructor(dir, portal, mac) {
    this.dir = folderFor(dir, portal, mac);
    this._lists = new Map();   // file name → { items, savedAt } | null (read once)
    this._metaCache = null;    // meta.json, read once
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
    return this._read(fileOf(type, categoryId))
      ?? (String(categoryId) === '*' && process.platform !== 'win32' ? this._read(type + '-*.json') : null);
  }

  /**
   * Keeps a complete read of a category. The read is the portal's whole list,
   * so it replaces the saved one: every title in it is updated, and a title it
   * no longer holds is gone — it can't be played any more. A failed write is
   * logged and changes nothing.
   */
  save(type, categoryId, items, now = Date.now(), title = null) {
    const name = fileOf(type, categoryId);
    try {
      this._write(name, { savedAt: now, items });
      this._lists.set(name, { items, savedAt: now });
      const meta = this._meta();
      // The title is only known when it was just read from the portal; a
      // later save without one (a refresh from a caller that lacks it) keeps it.
      const titles = typeof title === 'string' && title ? { ...meta.titles, [name]: title } : meta.titles ?? {};
      this._writeMeta({ ...meta, counts: { ...meta.counts, [name]: items.length }, titles });
    } catch (e) {
      log.warn(TAG, `${name}: couldn't save (${e.message})`);
    }
  }

  // Metadata keeps counts and the last usable category lists for offline reads.
  _meta() {
    if (this._metaCache) return this._metaCache;
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(this.dir, META), 'utf8')) ?? {}; } catch { /* none yet, or unreadable */ }
    this._metaCache = {
      lastFullRefreshAt: Number.isFinite(meta.lastFullRefreshAt) ? meta.lastFullRefreshAt : null,
      counts: meta.counts && typeof meta.counts === 'object' ? meta.counts : {},
      titles: meta.titles && typeof meta.titles === 'object' ? meta.titles : {},
      categoryFiles: meta.categoryFiles && typeof meta.categoryFiles === 'object' ? meta.categoryFiles : {},
      basePath: typeof meta.basePath === 'string' ? meta.basePath : null,
    };
    return this._metaCache;
  }

  _writeMeta(meta) {
    this._write(META, meta);
    this._metaCache = meta;
  }

  /** Titles saved per section, and live channels (their genres aren't counted). */
  counts() {
    const out = { vod: 0, series: 0, live: 0 };
    for (const [name, n] of Object.entries(this._meta().counts)) {
      if (!Number.isFinite(n)) continue;
      if (name === fileOf('live', 'channels')) { out.live += n; continue; }
      const type = name.slice(0, name.indexOf('-'));
      if (type === 'vod' || type === 'series') out[type] += n;
    }
    return out;
  }

  /** Titles saved for one category (0 when none), from meta.json. */
  countOf(type, categoryId) {
    const n = this._meta().counts[fileOf(type, categoryId)];
    return Number.isFinite(n) ? n : 0;
  }

  /** Every saved VOD category (not live), with its title when one was saved, in the order first saved. */
  savedCategories() {
    const meta = this._meta();
    const active = new Map(Object.entries(meta.categoryFiles)
      .filter(([, files]) => Array.isArray(files))
      .map(([type, files]) => [type, new Set(files)]));
    const out = [];
    for (const name of Object.keys(meta.counts)) {
      if (name === fileOf('live', 'channels')) continue;
      const type = name.slice(0, name.indexOf('-'));
      if (type !== 'vod' && type !== 'series') continue;
      const categoryId = decodeURIComponent(name.slice(type.length + 1, -'.json'.length));
      const canonical = fileOf(type, categoryId);
      if (active.has(type) && !active.get(type).has(canonical)) continue;
      if (canonical !== name && Object.hasOwn(meta.counts, canonical)) continue;
      out.push({ type, categoryId, title: meta.titles[canonical] ?? meta.titles[name] ?? null });
    }
    return out;
  }

  // Clean-up: a category the portal no longer lists is gone from the portal, so
  // its saved titles (and their counts and name) go too. `files` are the
  // categories it lists now. Returns the counts that remain — the same object
  // when nothing was stale.
  _dropStale(type, files, meta) {
    const listed = new Set(files);
    const stale = Object.keys(meta.counts).filter((name) => {
      if (!name.startsWith(type + '-') || name === fileOf('live', 'channels')) return false;
      let id;
      try { id = decodeURIComponent(name.slice(type.length + 1, -'.json'.length)); } catch { return false; }
      return !listed.has(fileOf(type, id));
    });
    if (!stale.length) return meta.counts;
    const counts = { ...meta.counts };
    for (const name of stale) {
      delete counts[name];
      delete meta.titles[name];
      this._lists.delete(name);
      try { fs.rmSync(path.join(this.dir, name), { force: true }); } catch (e) { log.warn(TAG, `${name}: couldn't remove (${e.message})`); }
    }
    log.info(TAG, `removed ${stale.length} saved ${type} categories the portal no longer lists`);
    return counts;
  }

  rememberCategories(type, categories) {
    if (!categories.length) return;
    const meta = this._meta();
    const titles = { ...meta.titles };
    const files = categories.map((category) => fileOf(type, category.id));
    const counts = this._dropStale(type, files, meta);
    const previous = meta.categoryFiles[type];
    let changed = counts !== meta.counts || !previous || files.length !== previous.length || files.some((file, i) => previous[i] !== file);
    for (const category of categories) {
      const name = fileOf(type, category.id);
      if (titles[name] === category.title) continue;
      titles[name] = category.title;
      changed = true;
    }
    if (!changed) return;
    try {
      this._writeMeta({ ...meta, counts, titles, categoryFiles: { ...meta.categoryFiles, [type]: files } });
    } catch (e) { log.warn(TAG, e.message); }
  }

  /** The portal address posters and streams are resolved against (meta.json). */
  setBasePath(url) {
    try { this._writeMeta({ ...this._meta(), basePath: url }); } catch (e) { log.warn(TAG, `meta: couldn't save (${e.message})`); }
  }

  basePath() {
    return this._meta().basePath;
  }

  lastFullRefreshAt() {
    return this._meta().lastFullRefreshAt;
  }

  setLastFullRefreshAt(ts) {
    try { this._writeMeta({ ...this._meta(), lastFullRefreshAt: ts }); } catch (e) { log.warn(TAG, `meta: couldn't save (${e.message})`); }
  }
}

module.exports = { VodListStore };
