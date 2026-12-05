'use strict';

// New Episodes for VOD Home: once a day, the shows any viewer
// follows are read from the portal one at a time, and each show's newest
// episode is remembered. A show whose newest episode advanced is "new" for the
// viewers who follow it and haven't reached that episode yet.
//
// The check is paced like any portal read (vod/VodRefresher): one show at a
// time, a short gap between shows, and the portal's rate limit (HTTP 429)
// pauses the pass — a second one ends it. Only a completed pass is marked
// checked, so a throttled or interrupted one is tried again at the next check
// instead of disappearing for a day. A set time can wake the server.
//
// Instead of counting every episode, each show is tracked by its newest
// { season, episode }: that is what "grew" means, and reading it costs the
// seasons list plus the last season's episodes only.

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('../../lib/jsonFile');
const { catalogIndex } = require('./catalog');
const { titleIdOf, watchKind } = require('./recommend');
const { titleKeyOf, listKind } = require('../../lib/vodTitle');
const { lastOccurrence } = require('../../lib/schedule');
const log = require('../../logger');

const TAG = 'NewEpisodes';
const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_FOR_MS = 14 * DAY_MS;   // how long a show stays in New Episodes after it grows
const CHECK_EVERY_MS = 10 * 60 * 1000;
const RATE_LIMIT_PAUSE_MS = 60 * 1000;
const GAP_MS = 1500;   // between two shows, so the portal isn't hit back to back
const MAX_SHOWS = 30;
const RATE_LIMIT = /\b429\b|rate.?limit/i;

function numberOf(value) {
  const text = String(value ?? '').trim();
  const number = Number(text);
  return text && Number.isFinite(number) ? number : null;
}

// episodes.json as last written:
// { checkedAt, shows: { '<entry.key>': { season, episode, episodeKey, changedAt } } }.
// A missing or unreadable file is a connection never checked.
function readEpisodes(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      checkedAt: Number.isFinite(d?.checkedAt) ? d.checkedAt : null,
      shows: d?.shows && typeof d.shows === 'object' ? d.shows : {},
    };
  } catch {
    return { checkedAt: null, shows: {} };
  }
}

class NewEpisodes {
  constructor({
    appState, watchStore, now = Date.now,
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
    rateLimitPauseMs = RATE_LIMIT_PAUSE_MS, checkEveryMs = CHECK_EVERY_MS, gapMs = GAP_MS,
  }) {
    this.appState = appState;
    this.watchStore = watchStore;
    this.now = now;
    this.wait = wait;
    this.rateLimitPauseMs = rateLimitPauseMs;   // the portal said "too many requests" (HTTP 429)
    this.checkEveryMs = checkEveryMs;
    this.gapMs = gapMs;
    this.pass = null;   // the pass under way, so two checks never read the portal at once
    this.timer = null;
    this.schedule = { enabled: true, time: null };   // lib/schedule.js: a set time of day, or null: whenever a day has passed
    this.retryAt = 0;
  }

  /** Settings → Connection: { enabled, time }. */
  setSchedule(schedule) {
    const next = { enabled: schedule.enabled !== false, time: schedule.time ?? null };
    if (next.enabled === this.schedule.enabled && next.time === this.schedule.time) return;
    this.schedule = next;
    this.retryAt = 0;
  }

  start() {
    this.stop();
    this.timer = setInterval(() => {
      this.check().catch((e) => log.warn(TAG, `check failed: ${e.message}`));
    }, this.checkEveryMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * A pass when connected and this connection's last complete one is a day old — or, with a set
   * time of day, once that time has come round since (waking an asleep server for it: that is
   * what scheduling it is for). Not at all when switched off.
   */
  check() {
    if (this.pass) return this.pass;
    const schedule = this.schedule;
    if (!schedule.enabled) return Promise.resolve();
    const timed = schedule.time;
    let vm = this.appState.vodManager;
    const up = () => !!vm && !this.appState.asleep && !!vm.store;
    // Without a set time the server is never woken for this: no ensureSession.
    if (!timed && !up()) return Promise.resolve();
    if (timed && this.retryAt && this.now() < this.retryAt) return Promise.resolve();
    const store = vm?.store ?? this.appState.sleepingVodStore;
    if (!store?.dir) return Promise.resolve();
    let file = path.join(store.dir, 'episodes.json');
    let previous = readEpisodes(file);
    const due = (checkedAt) => {
      if (checkedAt == null) return true;
      const now = this.now();
      return timed ? checkedAt < lastOccurrence(now, timed) : now - checkedAt >= DAY_MS;
    };
    if (!due(previous.checkedAt)) return Promise.resolve();
    let entries = this.showsToCheck(store);
    if (!entries.length) return Promise.resolve();
    this.pass = (async () => {
      if (!up()) {
        try {
          await this.appState.ensureSession?.();
        } catch (e) {
          this.retryAt = this.now() + 60 * 60 * 1000;
          log.warn(TAG, `scheduled check: could not reach the portal: ${e.message}`);
          return;
        }
        vm = this.appState.vodManager;
        if (!up() || this.schedule !== schedule) return;
        if (vm.store !== store) {
          file = path.join(vm.store.dir, 'episodes.json');
          previous = readEpisodes(file);
          if (!due(previous.checkedAt)) return;
          entries = this.showsToCheck(vm.store);
          if (!entries.length) return;
        }
      }
      await this._pass(vm, file, previous, entries);
    })().finally(() => { this.pass = null; });
    return this.pass;
  }

  async _pass(vm, file, previous, entries) {
    // Shows not read this time keep what was known about them: a temporary
    // error must not forget a change the viewers haven't seen yet.
    const shows = { ...previous.shows };
    let paused = false;
    let complete = true;
    const connected = () => this.appState.vodManager === vm && !this.appState.asleep;

    for (let i = 0; i < entries.length; i++) {
      if (!connected()) return;
      if (i > 0 && this.gapMs > 0) {
        await this.wait(this.gapMs);
        if (!connected()) return;
      }
      const entry = entries[i];
      let newest;
      try {
        newest = await this._newestEpisode(vm, entry, connected);
      } catch (e) {
        if (!connected()) return;
        if (RATE_LIMIT.test(e.message)) {
          if (paused) {
            log.warn(TAG, 'the portal keeps rate-limiting — the check stops and runs again at the next check');
            complete = false;
            break;
          }
          paused = true;
          log.warn(TAG, `the portal is rate-limiting — pausing ${Math.round(this.rateLimitPauseMs / 1000)} s`);
          await this.wait(this.rateLimitPauseMs);
          if (!connected()) return;
          i--;
          continue;
        }
        log.warn(TAG, `${entry.key}: ${e.message} — skipped`);
        continue;
      }
      if (!connected()) return;
      if (!newest) continue;
      const old = shows[entry.key];
      if (!old) {
        shows[entry.key] = { ...newest, changedAt: null };   // first sight only records
      } else if (newest.season > old.season || (newest.season === old.season && newest.episode > old.episode)) {
        shows[entry.key] = { ...newest, changedAt: this.now() };
      } else if (newest.episodeKey && newest.episodeKey !== old.episodeKey
        && newest.season === old.season && newest.episode === old.episode) {
        shows[entry.key] = { ...old, episodeKey: newest.episodeKey };
      }
    }

    try {
      writeJsonAtomic(file, { checkedAt: complete ? this.now() : previous.checkedAt, shows });
      log.info(TAG, `checked ${entries.length} shows`);
    } catch (e) {
      log.warn(TAG, `couldn't save the check: ${e.message}`);
    }
  }

  /**
   * The shows any viewer follows, newest first, at most 30: series played in
   * their history and series on My List, looked up in the catalogue by id so
   * a title no longer saved is skipped.
   */
  showsToCheck(store) {
    const portal = this.appState.client?.getBasePath?.() || store.basePath();
    const candidates = [];
    for (const { bucket } of this.watchStore.allBuckets(portal)) {
      for (const h of bucket?.history ?? []) {
        if (watchKind(h.key) !== 'series') continue;
        candidates.push({ id: titleIdOf(h.key), at: Number(h.updatedAt) || 0 });
      }
      for (const l of bucket?.list ?? []) {
        if (listKind(l.item) !== 'series') continue;
        candidates.push({ id: String(l.id), at: Number(l.addedAt) || 0 });
      }
    }
    if (!candidates.length) return [];
    candidates.sort((a, b) => b.at - a.at);

    const { byTitle } = catalogIndex(store);
    const seen = new Set();
    const out = [];
    for (const c of candidates) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const entry = byTitle.get(titleKeyOf('series', c.id));
      if (!entry) continue;
      out.push(entry);
      if (out.length === MAX_SHOWS) break;
    }
    return out;
  }

  // The newest episode of a show, { season, episode }, from the title's own
  // list when the portal keeps one there (no read), else from its seasons and
  // the last season's episodes (two reads).
  async _newestEpisode(vm, entry, connected) {
    if (entry.episodes.length > 0) {
      const numbers = entry.episodes.map(numberOf).filter((number) => number !== null);
      return { season: 1, episode: numbers.length ? Math.max(...numbers) : entry.episodes.length };
    }
    const seasons = await vm.getSeasons(entry.id);
    if (!connected() || !Array.isArray(seasons) || !seasons.length) return null;
    const numbered = seasons.map((season, index) => ({
      id: season.id,
      number: numberOf(season.seasonNumber) ?? numberOf(/\d+/.exec(season.name ?? '')?.[0]) ?? index + 1,
    }));
    const last = numbered.reduce((a, b) => b.number >= a.number ? b : a);
    const episodes = await vm.getEpisodes(entry.id, last.id);
    if (!Array.isArray(episodes) || !episodes.length) return null;
    let latest = episodes.at(-1);
    let episodeNumber = null;
    for (const episode of episodes) {
      const number = numberOf(episode.seriesNumber);
      if (number === null || (episodeNumber !== null && number <= episodeNumber)) continue;
      latest = episode;
      episodeNumber = number;
    }
    const episodeKey = last.id && latest.episodeId ? `${entry.id}:${last.id}:${latest.episodeId}` : null;
    return { season: last.number, episode: episodeNumber ?? episodes.length, episodeKey };
  }

  /**
   * The shows with an episode new in the last 14 days that this viewer follows
   * (in their history or on My List) and hasn't reached yet, newest first.
   */
  newFor(watch, store, now = this.now()) {
    const { shows } = readEpisodes(path.join(store.dir, 'episodes.json'));
    const { byKey } = catalogIndex(store);
    const history = watch?.history ?? [];
    const list = watch?.list ?? [];
    const watched = new Set(watch?.watchedEpisodes ?? []);
    const out = [];

    for (const [key, show] of Object.entries(shows)) {
      if (show?.changedAt == null || now - show.changedAt > NEW_FOR_MS) continue;
      const entry = byKey.get(key);
      if (!entry) continue;
      if (show.episodeKey && watched.has(show.episodeKey)) continue;

      const seen = history.find((h) => watchKind(h.key) === 'series' && titleIdOf(h.key) === entry.id);
      const followed = seen || list.some((l) => String(l.id) === entry.id && listKind(l.item) === 'series');
      if (!followed) continue;

      // The player's params say which episode the viewer played last: at or
      // past the newest means there is nothing new for them.
      if (seen) {
        const params = new URLSearchParams(seen.params ?? '');
        const season = numberOf(params.get('season'));
        const episode = numberOf(params.get('series'));
        if (season !== null && episode !== null
          && (season > show.season || (season === show.season && episode >= show.episode))) continue;
      }

      out.push({ entry, line: `S${show.season} · E${show.episode} new`, changedAt: show.changedAt });
    }
    out.sort((a, b) => b.changedAt - a.changedAt);
    return out;
  }
}

module.exports = { NewEpisodes };
