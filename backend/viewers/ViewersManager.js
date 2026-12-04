'use strict';

// ViewersManager — the people who watch on this server, in data/viewers.json.
// Each viewer has their own favorites and their own choice of which channels
// are shown (hidden genres and languages, adult content); every other setting
// is shared. See docs/superpowers/specs/2026-10-08-viewer-profiles-design.md.
//
// Every change reads the file, changes one viewer and writes it back, so two
// viewers saving in turn never overwrite each other.
//
// One viewer is the admin (adminViewerId; at first the one made on the first
// start): it may delete anyone's recordings (recordings/visibility.js). It
// can't be deleted, and only it hands the role to someone else (setAdmin).
// The default viewer (defaultViewerId) can't be deleted either: every request
// naming no viewer — cast devices, old links, Solo — is it (lib/viewerContext.js),
// and deleting it would quietly make them someone else.

const fs   = require('fs');
const path = require('path');
const FavoritesManager = require('../favorites/FavoritesManager');
const { rowOrderOf } = require('../vod/home/rows');
const log  = require('../logger');
const TAG  = 'ViewersManager';

// The avatar colours (theme/tokens.json, written out by theme/build.mjs).
const COLORS   = require('./viewerColors.json').colors;
const MAX_NAME = 30;
const MAX_FORMER_NAMES = 5;   // old names kept for Xtream usernames (findByName)

// The movie & series player's settings gear. Intro skipping: no Skip button
// ('off'), a Skip button ('button'), or intros and recaps skipped by
// themselves ('auto'). Before skipMode there was only autoSkip (true = 'auto').
const SKIP_MODES = ['off', 'button', 'auto'];
const skipModeOf = (v) => (SKIP_MODES.includes(v?.skipMode) ? v.skipMode : v?.autoSkip === true ? 'auto' : 'button');
// Playing the next episode during the credits (and at the end, the Up next
// card): after this many seconds, 0 at once, or -1 not by itself.
const NEXT_EPISODE_DELAYS = [0, 3, 5, 10, 15, -1];
const DEFAULT_NEXT_EPISODE_DELAY = 5;
const nextEpisodeDelayOf = (v) => (NEXT_EPISODE_DELAYS.includes(v?.nextEpisodeDelay) ? v.nextEpisodeDelay : DEFAULT_NEXT_EPISODE_DELAY);
// The preferred audio language: '' (the stream's own) or a two-letter ISO 639-1 code.
const audioLanguageOf = (v) => (typeof v?.audioLanguage === 'string' && /^[a-z]{2}$/.test(v.audioLanguage) ? v.audioLanguage : '');

class ViewerError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ViewerError';
    this.status = status;
  }
}

function genId() {
  return `view_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

const strings = (a) => (Array.isArray(a) ? a.filter((s) => typeof s === 'string') : []);

function normalFavorites(f) {
  return {
    channels: strings(f?.channels),
    groups: Array.isArray(f?.groups)
      ? f.groups.filter((g) => g && typeof g.id === 'string').map((g) => ({ ...g, channels: strings(g.channels) }))
      : [],
  };
}

function blankViewer(name, color) {
  return {
    id: genId(),
    name,
    color,
    favorites: { channels: [], groups: [] },
    disabledGenres: [],
    disabledLanguages: [],
    disabledVodCategories: [],
    showAdult: false,
    autoSkip: false,
    skipMode: 'button',
    audioLanguage: '',
    nextEpisodeDelay: DEFAULT_NEXT_EPISODE_DELAY,
  };
}

class ViewersManager {
  constructor(dataDir) {
    this._file = path.join(dataDir, 'viewers.json');
    fs.mkdirSync(dataDir, { recursive: true });
  }

  /**
   * First start after the upgrade: one "Default" viewer made from what used to
   * be shared. Does nothing once viewers.json exists. Returns whether it ran.
   */
  ensureInitialized({ favorites = null, disabledGenres = [], disabledLanguages = [] } = {}) {
    if (fs.existsSync(this._file)) return false;
    const v = blankViewer('Default', COLORS[0]);
    v.favorites = normalFavorites(favorites);
    // Show Adult Content always starts off: an old shared setting is not carried over.
    v.disabledGenres = strings(disabledGenres);
    v.disabledLanguages = strings(disabledLanguages);
    this._save({ defaultViewerId: v.id, adminViewerId: v.id, viewers: [v] });
    log.info(TAG, `created the Default viewer with ${v.favorites.channels.length} favorite(s)`);
    return true;
  }

  // Every request asks who its viewer is, so the parsed file is kept in memory
  // and only read again when its size or modified time changes (a hand edit).
  _load() {
    let stat;
    try {
      stat = fs.statSync(this._file);
    } catch (e) {
      if (e.code === 'ENOENT') return { defaultViewerId: null, viewers: [] };
      return this._unreadable(e);
    }
    const c = this._cache;
    if (c && c.mtimeMs === stat.mtimeMs && c.size === stat.size) return c.data;
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(this._file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return { defaultViewerId: null, viewers: [] };
      return this._unreadable(e);
    }
    this._warned = false;
    const viewers = Array.isArray(raw?.viewers) ? raw.viewers.filter((v) => v && typeof v.id === 'string') : [];
    // A hand-edited entry may lack a name or carry odd fields: fill in what the
    // rest of the code relies on, so one bad entry can't break every request.
    viewers.forEach((v, i) => {
      if (typeof v.name !== 'string' || !v.name.trim()) v.name = `Viewer ${i + 1}`;
      if (!COLORS.includes(v.color)) v.color = COLORS[i % COLORS.length];
      v.formerNames = strings(v.formerNames);
      v.skipMode = skipModeOf(v);
      v.autoSkip = v.skipMode === 'auto';
      v.audioLanguage = audioLanguageOf(v);
      v.nextEpisodeDelay = nextEpisodeDelayOf(v);
    });
    const has = (id) => viewers.some((v) => v.id === id);
    const defaultViewerId = has(raw?.defaultViewerId) ? raw.defaultViewerId : (viewers[0]?.id ?? null);
    // Before adminViewerId, the first viewer (the default) was the admin.
    const adminViewerId = has(raw?.adminViewerId) ? raw.adminViewerId : defaultViewerId;
    const data = { defaultViewerId, adminViewerId, viewers };
    this._cache = { mtimeMs: stat.mtimeMs, size: stat.size, data };
    return data;
  }

  // A viewers.json that exists but can't be read or parsed (a hand edit gone
  // wrong, a file locked by a backup tool) is never overwritten: requests get a
  // temporary Default viewer, and every change is refused until it reads again.
  _unreadable(e) {
    if (!this._warned) {
      log.error(TAG, `viewers.json could not be read (${e.message}) — using a temporary Default viewer and saving nothing until it is fixed`);
      this._warned = true;
    }
    const v = blankViewer('Default', COLORS[0]);
    v.id = 'view_unreadable';
    return { unreadable: true, defaultViewerId: v.id, adminViewerId: v.id, viewers: [v] };
  }

  _save(data) {
    if (data.unreadable) throw new ViewerError(503, 'viewers.json could not be read, so nothing was saved. Fix or remove the file, then try again.');
    try {
      const tmp = this._file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, this._file);
      const stat = fs.statSync(this._file);
      this._cache = { mtimeMs: stat.mtimeMs, size: stat.size, data };
    } catch (e) {
      this._cache = null;   // the change was made in memory: read the file again
      log.error(TAG, `save failed: ${e.message}`);
      throw e;
    }
  }

  // The data, never without a viewer: a missing or emptied file gets a Default.
  _data() {
    const d = this._load();
    if (d.viewers.length || d.unreadable) return d;
    const v = blankViewer('Default', COLORS[0]);
    const fresh = { defaultViewerId: v.id, adminViewerId: v.id, viewers: [v] };
    this._save(fresh);
    return fresh;
  }

  _mutate(id, change) {
    const d = this._data();
    const v = d.viewers.find((x) => x.id === id);
    if (!v) throw new ViewerError(404, 'Viewer not found.');
    try {
      change(v, d);
    } catch (e) {
      this._cache = null;   // a change refused halfway must not linger in memory
      throw e;
    }
    this._save(d);
    return v;
  }

  _checkName(d, name, exceptId = null) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (!n || n.length > MAX_NAME) throw new ViewerError(400, `A name of 1–${MAX_NAME} characters is required.`);
    // The control characters (Unicode's Cc: C0, DEL, C1), spelled out: Solo's
    // Node has no ICU, and a Unicode property escape there stops this file
    // from loading (tests/solo-node.test.js).
    // eslint-disable-next-line no-control-regex -- finding control characters is the point
    if (/[\u0000-\u001f\u007f-\u009f]/.test(n)) throw new ViewerError(400, 'A name cannot contain line breaks or control characters.');
    if (d.viewers.some((v) => v.id !== exceptId && v.name.toLowerCase() === n.toLowerCase())) {
      throw new ViewerError(409, `There is already a viewer called "${n}".`);
    }
    return n;
  }

  _checkColor(color, fallback) {
    if (color === undefined) return fallback;
    if (!COLORS.includes(color)) throw new ViewerError(400, 'Pick one of the offered colors.');
    return color;
  }

  list() {
    const d = this._data();
    return {
      defaultViewerId: d.defaultViewerId,
      viewers: d.viewers.map(({ id, name, color }) => ({ id, name, color, admin: id === d.adminViewerId, isDefault: id === d.defaultViewerId })),
    };
  }

  /** Whether viewer `id` is the admin. */
  isAdmin(id) {
    return !!id && id === this._data().adminViewerId;
  }

  /** Makes viewer `id` the admin — asked by `byId`, which must be the admin now. */
  setAdmin(id, byId) {
    const d = this._data();
    if (!d.viewers.some((v) => v.id === id)) throw new ViewerError(404, 'Viewer not found.');
    if (!byId || byId !== d.adminViewerId) throw new ViewerError(403, 'Only the admin can make someone else the admin.');
    d.adminViewerId = id;
    this._save(d);
  }

  get(id) {
    return this._data().viewers.find((v) => v.id === id) || null;
  }

  getDefault() {
    const d = this._data();
    return d.viewers.find((v) => v.id === d.defaultViewerId);
  }

  /**
   * A viewer by name or id, ignoring case (Xtream usernames), or null. A name a
   * viewer had before a rename still finds it, so Xtream apps set up with the
   * old name keep working — unless another viewer now has that name.
   */
  findByName(nameOrId) {
    const n = String(nameOrId ?? '').trim().toLowerCase();
    if (!n) return null;
    const all = this._data().viewers;
    return all.find((v) => v.id.toLowerCase() === n || v.name.toLowerCase() === n)
      || all.find((v) => (v.formerNames ?? []).some((f) => f.toLowerCase() === n))
      || null;
  }

  create({ name, color } = {}) {
    const d = this._data();
    const v = blankViewer(this._checkName(d, name), this._checkColor(color, COLORS[d.viewers.length % COLORS.length]));
    d.viewers.push(v);
    this._save(d);
    return v;
  }

  update(id, { name, color } = {}) {
    return this._mutate(id, (v, d) => {
      if (name !== undefined) {
        const next = this._checkName(d, name, id);
        if (next.toLowerCase() !== v.name.toLowerCase()) {
          v.formerNames = [v.name, ...(v.formerNames ?? []).filter((f) => f.toLowerCase() !== next.toLowerCase())].slice(0, MAX_FORMER_NAMES);
        }
        v.name = next;
      }
      v.color = this._checkColor(color, v.color);
    });
  }

  remove(id) {
    const d = this._data();
    if (!d.viewers.some((v) => v.id === id)) throw new ViewerError(404, 'Viewer not found.');
    if (d.viewers.length === 1) throw new ViewerError(409, 'The last viewer cannot be deleted.');
    if (d.adminViewerId === id) throw new ViewerError(409, "The admin profile can't be removed. Make someone else the admin first.");
    if (d.defaultViewerId === id) {
      throw new ViewerError(409, "The Default profile can't be removed: devices that don't pick a profile use it. You can rename it.");
    }
    d.viewers = d.viewers.filter((v) => v.id !== id);
    this._save(d);
  }

  setFilters(id, { disabledGenres, disabledLanguages, disabledVodCategories, showAdult, autoSkip, skipMode, audioLanguage, nextEpisodeDelay, homeRows } = {}) {
    const list = (value, label) => {
      if (!Array.isArray(value) || value.some((s) => typeof s !== 'string')) throw new ViewerError(400, `${label} must be a list of names.`);
      return [...new Set(value)];
    };
    if (showAdult !== undefined && typeof showAdult !== 'boolean') throw new ViewerError(400, 'showAdult must be true or false.');
    if (autoSkip !== undefined && typeof autoSkip !== 'boolean') throw new ViewerError(400, 'autoSkip must be true or false.');
    if (skipMode !== undefined && !SKIP_MODES.includes(skipMode)) throw new ViewerError(400, `skipMode must be one of ${SKIP_MODES.join(', ')}.`);
    if (audioLanguage !== undefined && (typeof audioLanguage !== 'string' || !/^([a-z]{2})?$/i.test(audioLanguage))) {
      throw new ViewerError(400, "audioLanguage must be a two-letter language code, or empty for the stream's own.");
    }
    if (nextEpisodeDelay !== undefined && !NEXT_EPISODE_DELAYS.includes(nextEpisodeDelay)) {
      throw new ViewerError(400, `nextEpisodeDelay must be one of ${NEXT_EPISODE_DELAYS.join(', ')} (seconds; 0 at once, -1 never).`);
    }
    // Settings → My VOD home: only the shape is checked here; rowOrderOf drops
    // unknown ids and completes the order with rows a newer release added.
    if (homeRows !== undefined && (!Array.isArray(homeRows)
      || homeRows.some((r) => !r || typeof r.id !== 'string' || typeof r.on !== 'boolean'))) {
      throw new ViewerError(400, 'homeRows must be a list of { id, on }.');
    }
    // An older app sends autoSkip (its on/off switch); skipMode wins when both come.
    const mode = skipMode ?? (autoSkip === undefined ? undefined : autoSkip ? 'auto' : 'button');
    const genres    = disabledGenres    !== undefined ? list(disabledGenres, 'disabledGenres') : undefined;
    const languages = disabledLanguages !== undefined ? list(disabledLanguages, 'disabledLanguages') : undefined;
    const vod       = disabledVodCategories !== undefined ? list(disabledVodCategories, 'disabledVodCategories') : undefined;
    return this._mutate(id, (v) => {
      if (genres) v.disabledGenres = genres;
      if (languages) v.disabledLanguages = languages;
      if (vod) v.disabledVodCategories = vod;
      if (showAdult !== undefined) v.showAdult = showAdult;
      if (mode !== undefined) { v.skipMode = mode; v.autoSkip = mode === 'auto'; }
      if (audioLanguage !== undefined) v.audioLanguage = audioLanguage.toLowerCase();
      if (nextEpisodeDelay !== undefined) v.nextEpisodeDelay = nextEpisodeDelay;
      if (homeRows !== undefined) v.homeRows = rowOrderOf(homeRows);
    });
  }

  /** The FavoritesManager API, reading and writing this viewer's favorites. */
  favoritesOf(id) {
    const fav = Object.create(FavoritesManager.prototype);
    fav._load = () => normalFavorites(this.get(id)?.favorites);
    fav._save = (f) => { this._mutate(id, (v) => { v.favorites = normalFavorites(f); }); };
    return fav;
  }
}

module.exports = ViewersManager;
module.exports.COLORS = COLORS;
module.exports.ViewerError = ViewerError;
module.exports.skipModeOf = skipModeOf;
module.exports.audioLanguageOf = audioLanguageOf;
module.exports.nextEpisodeDelayOf = nextEpisodeDelayOf;
