'use strict';

// /api/vod/home — VOD Home's rows, its search and the TMDB status
// (vod/home/rows.js, catalog.js). Everything comes from the saved catalogue and
// the viewer's watch data on disk, so Home reads nothing from the portal and
// never wakes it; that is also why there is no session guard. One request lists
// the rows and one per row returns its items, so a slow row can't hold up Home.

const express = require('express');
const log = require('../logger');
const { refuseIfGone } = require('./viewers');
const { catalogOf, visibleTo, searchCatalog } = require('../vod/home/catalog');
const { ROWS, rowOrderOf, rowsAvailable, buildRow, toItem } = require('../vod/home/rows');

const TAG = 'vodHome';
const TMDB_CHECK_MS = 10 * 60 * 1000;   // how long a TMDB status answer is kept
const TMDB_ROWS = new Set(['trendingMovies', 'trendingSeries', 'trendingAnime', 'recommendedAnime']);
const TMDB_READY = { ready: true };      // rowsAvailable only asks whether TMDB is usable
const emptyWatch = () => ({ progress: [], history: [], watched: [], watchedEpisodes: [], list: [] });

module.exports = function vodHomeRoutes(appState, { watchStore, tmdb = null, newEpisodes = null }) {
  const router = express.Router();
  const titles = new Map(ROWS.map((row) => [row.id, row.title]));

  // The Tmdb client keeps its key private; its last four characters are enough
  // to notice a key changed in Settings and not answer with the old key's status.
  const keyHint = () => String(tmdb?._keyValue?.() ?? '').slice(-4);

  // The picture every row starts from: the saved catalogue and the filters this
  // request carries, the viewer's watch data on this portal, the New Episodes
  // check, and TMDB's lists when the requested row uses them. Never the portal.
  function contextFor(req, { tmdbLists = null } = {}) {
    const store = appState.vodManager?.store ?? appState.vodRefresher?.lastStore ?? null;
    const portal = appState.client?.getBasePath?.() || store?.basePath() || '';
    const all = catalogOf(store);
    const entries = visibleTo(all, {
      hiddenCategories: appState.getHiddenVodCategories?.() ?? new Set(),
      hiddenLanguages: appState.getHiddenLanguages?.() ?? new Set(),
      showAdult: appState.getShowAdult?.() === true,
    });
    const watch = watchStore ? watchStore.get(req.viewer.id, portal) : emptyWatch();
    return {
      entries,
      // Everything the catalogue knows, hidden or not: a watch-data item whose
      // title is known but hidden is dropped by the rows (their visibleIds).
      byId: new Map(all.map((entry) => [entry.id, entry])),
      visibleIds: new Set(entries.map((entry) => entry.id)),
      watch,
      tmdbLists,
      newEpisodes: newEpisodes && store ? newEpisodes.newFor(watch, store) : [],
    };
  }

  // One answer for anything that went wrong while building: the apps show it
  // under this row and keep the rest of Home.
  function failed(res, e) {
    log.error(TAG, e.message);
    res.status(500).json({ error: "Couldn't build this row." });
  }

  router.use(refuseIfGone);

  // GET /api/vod/home — { rows: [{ id, title }] } in the viewer's own order,
  // rows switched off left out. Only whether a TMDB key is set matters here:
  // fetching its lists first would make Home wait for TMDB before drawing.
  router.get('/', (req, res) => {
    try {
      const available = rowsAvailable({ tmdbLists: tmdb?.configured() ? TMDB_READY : null });
      const rows = rowOrderOf(req.viewer?.homeRows)
        .filter((row) => row.on && available.has(row.id))
        .map((row) => ({ id: row.id, title: titles.get(row.id) }));
      res.json({ rows });
    } catch (e) {
      failed(res, e);
    }
  });

  // GET /api/vod/home/rows/:id — one row's items (at most 40). An unknown id is
  // a 404: the apps ask only for rows Home listed, so this is a newer app asking
  // for a row this server does not have yet.
  router.get('/rows/:id', async (req, res) => {
    try {
      const id = req.params.id;
      if (!titles.has(id)) return res.status(404).json({ error: 'No such row.' });
      // Only the rows that use TMDB wait for its lists; the rest answer from disk.
      const tmdbLists = TMDB_ROWS.has(id) && tmdb?.configured() ? await tmdb.lists() : null;
      const ctx = contextFor(req, { tmdbLists });
      res.json({ id, title: titles.get(id), items: buildRow(id, ctx) });
    } catch (e) {
      failed(res, e);
    }
  });

  // GET /api/vod/home/search?q= — names in the viewer's visible catalogue, those
  // starting with the query first. One character matches too much to be useful.
  router.get('/search', (req, res) => {
    try {
      const q = String(req.query.q ?? '').trim();
      if (q.length < 2) return res.json({ items: [] });
      const ctx = contextFor(req);
      res.json({ items: searchCatalog(ctx.entries, q, 100).map((entry) => toItem(entry)) });
    } catch (e) {
      failed(res, e);
    }
  });

  // GET /api/vod/home/tmdb — { configured, ok, error? }, for Settings. TMDB is
  // asked at most every ten minutes (per key), so opening Settings repeatedly
  // doesn't spend the key's rate limit.
  let checked = null;   // { hint, at, answer }
  router.get('/tmdb', async (_req, res) => {
    try {
      if (!tmdb?.configured()) return res.json({ configured: false, ok: false });
      const hint = keyHint();
      const now = Date.now();
      if (checked && checked.hint === hint && now - checked.at < TMDB_CHECK_MS) {
        return res.json({ configured: true, ...checked.answer });
      }
      const answer = await tmdb.check();
      checked = { hint, at: now, answer };
      res.json({ configured: true, ...answer });
    } catch (e) {
      failed(res, e);
    }
  });

  return router;
};
