// routes/settings.js
// GET  /api/settings  — return app-level UI settings
// POST /api/settings  — save app-level UI settings

'use strict';

const express = require('express');
const CacheManager = require('../cache/CacheManager');
const { parseIdleMinutes, MAX_IDLE_MINUTES } = require('../lib/idleTimeout');
const { wyzieSourcesOf, WYZIE_SOURCES } = require('../lib/subtitles');
const { normalizeSchedule, scheduleOf, nextOccurrence } = require('../lib/schedule');

const MAX_LIVE_BUFFER_S = 120;

// The background fetches' schedule as Settings shows it, with when each runs next.
function scheduleView(schedule, refresher, now = Date.now()) {
  const view = (s) => ({ ...s, next: s.enabled && s.time ? nextOccurrence(now, s.time) : null });
  const lists = view(schedule.lists);
  if (lists.next != null && refresher?.nextRefreshAt) lists.next = refresher.nextRefreshAt();
  return { lists, details: view(schedule.details), newEpisodes: view(schedule.newEpisodes), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}

// A saved key as Settings shows it: whether there is one, and its last characters.
const keyHint = (key) => (key ? `…${String(key).slice(-4)}` : '');
const STB_MODELS    = ['MAG200', 'MAG250', 'MAG254', 'MAG256', 'MAG270', 'MAG322', 'MAG352', 'CUSTOM'];
const STB_FIRMWARES = ['0.2.18-r14-pub-250', '0.2.18-r19-pub-250', 'Generic'];

const DEFAULTS = {
  epg_enabled: true,
  vod_enabled: true,
  stbemu_profile_name: '',
  stbemu_stb_model: 'MAG250',
  stbemu_custom_firmware: '',
  stbemu_firmware: '0.2.18-r14-pub-250',
};

/** The recording settings, saved or their defaults (also read by routes/recordings.js). */
function recordingSettings(saved = {}) {
  return {
    max_streams:           saved.max_streams ?? 1,
    record_pad_before_min: saved.record_pad_before_min ?? 2,
    record_pad_after_min:  saved.record_pad_after_min ?? 5,
  };
}

module.exports = function settingsModule(config, appState = null, access = null) {
  const router = express.Router();
  const cache = new CacheManager(config.dataDir);

  router.get('/', (_req, res) => {
    const saved = cache.load() || {};
    res.json({
      epg_enabled:             saved.epg_enabled !== undefined ? saved.epg_enabled : DEFAULTS.epg_enabled,
      vod_enabled:             saved.vod_enabled !== undefined ? saved.vod_enabled : DEFAULTS.vod_enabled,
      stbemu_profile_name:     saved.stbemu_profile_name     ?? DEFAULTS.stbemu_profile_name,
      stbemu_stb_model:        saved.stbemu_stb_model        ?? DEFAULTS.stbemu_stb_model,
      stbemu_custom_firmware:  saved.stbemu_custom_firmware  ?? DEFAULTS.stbemu_custom_firmware,
      stbemu_firmware:         saved.stbemu_firmware         ?? DEFAULTS.stbemu_firmware,
      download_dir:            saved.download_dir            || config.downloadDir,
      // Effective value (saved, else IDLE_TIMEOUT_MINUTES). 0 = never.
      idle_timeout_minutes:    appState ? Math.round(appState.idleTimeoutMs / 60000) : null,
      idle_timeout_default:    appState?.idleTimeoutDefaultMinutes ?? null,
      // Built-in HTTPS port (HTTPS_PORT), so the Setup page can offer an
      // https:// Stremio link while the UI itself is open over HTTP. Not with
      // the self-signed certificate, which Stremio refuses.
      https_port:              (config.httpsCert && config.httpsPort) || null,
      // Live delay buffer, seconds (0 = off): saved, else LIVE_BUFFER_SECONDS.
      live_buffer_seconds:     saved.live_buffer_seconds ?? config.liveBufferSeconds ?? 0,
      live_buffer_default:     config.liveBufferSeconds ?? 0,
      // Recordings (routes/recordings.js): streams the provider allows at once, and the padding.
      ...recordingSettings(saved),
      // VOD Home's TMDB key (vod/home/Tmdb.js): never sent back — only its
      // last characters, so Settings can show one is saved.
      tmdb_key_hint:           keyHint(saved.tmdb_api_key),
      // When the lists and the title details are fetched (lib/schedule.js).
      schedule:                scheduleView(scheduleOf(saved), appState?.vodRefresher),
      // Online subtitles (lib/subtitles.js). Keys and the password are never
      // sent back — only whether one is saved, and a key's last characters.
      subtitle_provider:       saved.subtitle_provider === 'opensubtitles' ? 'opensubtitles' : 'wyzie',
      wyzie_key_hint:          keyHint(saved.wyzie_api_key),
      // Wyzie's sources to search (charlie unless others are picked), and all it has.
      wyzie_sources:           wyzieSourcesOf(saved.wyzie_sources),
      wyzie_sources_available: WYZIE_SOURCES,
      opensubtitles_key_hint:  keyHint(saved.opensubtitles_api_key),
      opensubtitles_username:  saved.opensubtitles_username ?? '',
      opensubtitles_password_set: !!saved.opensubtitles_password,
      subtitle_languages:      saved.subtitle_languages     ?? 'en',
      // With ACCESS_KEY set: the token the Setup page puts in the links it
      // shows (playback only — see lib/access.js). Only full access reads this.
      access_enabled:          !!access?.enabled,
      access_share_token:      access?.shareToken ?? null,
    });
  });

  router.post('/', (req, res) => {
    if (req.body?.tmdb_api_key !== undefined
      && (!req.viewerNamed || !appState?.viewers?.isAdmin(req.viewer?.id))) {
      return res.status(403).json({ error: 'Only the admin can change the TMDB key.' });
    }
    if (req.body?.schedule !== undefined && (!req.viewerNamed || !appState?.viewers?.isAdmin(req.viewer?.id))) {
      return res.status(403).json({ error: 'Only the admin can change the schedule.' });
    }
    const existing = cache.load() || {};
    const { epg_enabled, vod_enabled, stbemu_profile_name, stbemu_stb_model, stbemu_custom_firmware, stbemu_firmware, download_dir, idle_timeout_minutes, live_buffer_seconds } = req.body;
    if (epg_enabled !== undefined)            existing.epg_enabled            = !!epg_enabled;
    if (vod_enabled !== undefined)            existing.vod_enabled            = !!vod_enabled;
    if (stbemu_profile_name !== undefined)    existing.stbemu_profile_name    = String(stbemu_profile_name).trim();
    if (stbemu_stb_model !== undefined && STB_MODELS.includes(stbemu_stb_model))
                                              existing.stbemu_stb_model       = stbemu_stb_model;
    if (stbemu_custom_firmware !== undefined) existing.stbemu_custom_firmware = String(stbemu_custom_firmware).trim();
    if (stbemu_firmware !== undefined && STB_FIRMWARES.includes(stbemu_firmware))
                                              existing.stbemu_firmware        = stbemu_firmware;
    if (download_dir !== undefined) {
      const dir = String(download_dir).trim();
      if (!dir) return res.status(400).json({ error: 'download_dir cannot be empty' });
      existing.download_dir = dir;
    }
    let idleMinutes = null;
    if (idle_timeout_minutes !== undefined) {
      idleMinutes = parseIdleMinutes(idle_timeout_minutes, null);
      if (idleMinutes === null) {
        return res.status(400).json({ error: `idle_timeout_minutes must be a whole number from 0 (never) to ${MAX_IDLE_MINUTES}` });
      }
      existing.idle_timeout_minutes = idleMinutes;
    }
    if (live_buffer_seconds !== undefined) {
      const n = Number(live_buffer_seconds);
      if (!Number.isInteger(n) || n < 0 || n > MAX_LIVE_BUFFER_S) {
        return res.status(400).json({ error: `live_buffer_seconds must be a whole number from 0 (off) to ${MAX_LIVE_BUFFER_S}` });
      }
      existing.live_buffer_seconds = n;
    }
    // Recordings: the provider's stream limit (1–10), and the minutes added before and after a booked programme (0–60).
    for (const [k, lo, hi] of [['max_streams', 1, 10], ['record_pad_before_min', 0, 60], ['record_pad_after_min', 0, 60]]) {
      if (req.body[k] === undefined) continue;
      const n = Number(req.body[k]);
      if (!Number.isInteger(n) || n < lo || n > hi) return res.status(400).json({ error: `${k} must be a whole number from ${lo} to ${hi}` });
      existing[k] = n;
    }
    // Keys (subtitles' and TMDB's) and the password: a blank keeps the saved
    // one (they're never sent back); null removes it.
    const b = req.body;
    if (b.subtitle_provider !== undefined) existing.subtitle_provider = b.subtitle_provider === 'opensubtitles' ? 'opensubtitles' : 'wyzie';
    for (const k of ['wyzie_api_key', 'opensubtitles_api_key', 'opensubtitles_password', 'tmdb_api_key']) {
      if (b[k] === null) delete existing[k];
      else if (typeof b[k] === 'string' && b[k].trim() !== '') existing[k] = k.endsWith('password') ? b[k] : b[k].trim();
    }
    if (b.opensubtitles_username !== undefined) existing.opensubtitles_username = String(b.opensubtitles_username).trim();
    if (b.wyzie_sources !== undefined) existing.wyzie_sources = wyzieSourcesOf(b.wyzie_sources);
    if (b.subtitle_languages !== undefined) {
      const langs = String(b.subtitle_languages).toLowerCase().split(/[\s,]+/).filter(Boolean);
      if (langs.some((l) => !/^[a-z]{2,3}(?:-[a-z]{2})?$/.test(l))) {
        return res.status(400).json({ error: 'subtitle_languages: language codes such as "en, es, pt-br"' });
      }
      existing.subtitle_languages = langs.join(',');
    }
    if (b.schedule !== undefined) {
      try {
        existing.schedule = normalizeSchedule(b.schedule, scheduleOf(existing));
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (!cache.save(existing)) return res.status(500).json({ error: 'Could not save settings.' });
    if (b.schedule !== undefined) {
      appState?.vodRefresher?.setSchedule(existing.schedule.lists);
      appState?.vodMeta?.setSchedule(existing.schedule.details);
      appState?.newEpisodes?.setSchedule(existing.schedule.newEpisodes);
    }
    if (idleMinutes !== null) appState?.setIdleTimeoutMinutes(idleMinutes);
    res.json({ success: true, epg_enabled: existing.epg_enabled });
  });

  return router;
};
module.exports.recordingSettings = recordingSettings;
