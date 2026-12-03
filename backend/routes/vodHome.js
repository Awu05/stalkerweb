'use strict';

// /api/vod/home — VOD Home's rows, its search and the TMDB status
// (vod/home/rows.js, catalog.js). Everything comes from the saved catalogue and
// the viewer's watch data on disk, so Home reads nothing from the portal and
// never wakes it; that is also why there is no session guard. One request lists
// the rows and one per row returns its items, so a slow row can't hold up Home.

const express = require('express');
const { createHash } = require('node:crypto');
const log = require('../logger');
const { refuseIfGone } = require('./viewers');
const { viewerCatalog, searchCatalog } = require('../vod/home/catalog');
const { vodStoreOf, watchPortalOf } = require('../lib/portalSession');
const { ROWS, ROW_PAGE_SIZE, rowOrderOf, rowsAvailable, buildRow, rankRow, toItem } = require('../vod/home/rows');

const TAG = 'vodHome';
const POPULAR_LISTS = ['popularMovies', 'popularSeries'];
const ANIME_LISTS = ['animeMovies', 'animeSeries'];
const ROW_LISTS = new Map([
  ['trendingMovies', ['trendingMovies']],
  ['trendingSeries', ['trendingSeries']],
  ['trendingAnime', ANIME_LISTS],
  ['recommended', POPULAR_LISTS],
  ['recommendedAnime', [...ANIME_LISTS, ...POPULAR_LISTS]],
]);
const TMDB_READY = { ready: true };      // rowsAvailable only asks whether TMDB is usable
const emptyWatch = () => ({ progress: [], history: [], watched: [], watchedEpisodes: [], list: [] });

function pageCursor(id, store, ranked, end) {
  const keys = ranked.slice(0, end).map((entry) => [entry.kind, entry.key, entry.id]);
  return createHash('sha256').update(JSON.stringify([id, store?.dir, keys])).digest('base64url');
}

module.exports = function vodHomeRoutes(appState, { watchStore, tmdb = null, newEpisodes = null }) {
  const router = express.Router();
  const titles = new Map(ROWS.map((row) => [row.id, row.title]));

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

  // Without a page, return the Home preview. See All requests numbered pages.
  router.get('/rows/:id', async (req, res) => {
    try {
      const id = req.params.id;
      if (!titles.has(id)) return res.status(404).json({ error: 'No such row.' });
      const hasPage = req.query.page !== undefined;
      const page = hasPage ? Number(req.query.page) : 1;
      if (!Number.isSafeInteger(page * ROW_PAGE_SIZE + 1) || !Number.isInteger(page) || page < 1
        || (hasPage && typeof req.query.page !== 'string')) {
        return res.status(400).json({ error: 'Invalid row page.' });
      }
      // Only the rows that use TMDB wait for its lists; the rest answer from disk.
      const lists = ROW_LISTS.get(id);
      const tmdbLists = lists ? await tmdb?.lists(lists) : null;
      const store = vodStoreOf(appState);
      const watch = watchStore?.get(req.viewer.id, watchPortalOf(appState)) ?? emptyWatch();
      const ctx = { ...viewerCatalog(appState, store), watch, tmdbLists, homeRows: req.viewer.homeRows };
      if (id === 'newEpisodes' && store && newEpisodes) ctx.newEpisodes = newEpisodes.newFor(watch, store);
      const title = titles.get(id);
      if (!hasPage) return res.json({ id, title, items: buildRow(id, ctx) });
      let offset = (page - 1) * ROW_PAGE_SIZE;
      const ranked = rankRow(id, ctx, offset + ROW_PAGE_SIZE + 1);
      const restarted = page > 1 && req.query.cursor !== undefined && req.query.cursor !== pageCursor(id, store, ranked, offset);
      if (restarted) offset = 0;
      const end = offset + ROW_PAGE_SIZE;
      const items = ranked.slice(offset, end).map((entry) => toItem(entry));
      const nextPage = ranked.length > end ? (restarted ? 2 : page + 1) : null;
      const cursor = nextPage ? pageCursor(id, store, ranked, end) : null;
      res.json({ id, title, items, nextPage, cursor, restarted });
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
      const { entries } = viewerCatalog(appState, vodStoreOf(appState));
      res.json({ items: searchCatalog(entries, q).map((entry) => toItem(entry)) });
    } catch (e) {
      failed(res, e);
    }
  });

  // GET /api/vod/home/tmdb — { configured, ok, error? }, for Settings. TMDB is
  // asked at most every ten minutes (per key), so opening Settings repeatedly
  // doesn't spend the key's rate limit.
  router.get('/tmdb', async (_req, res) => {
    try {
      if (!tmdb?.configured()) return res.json({ configured: false, ok: false });
      const answer = await tmdb.check();
      res.json(tmdb.configured() ? { configured: true, ...answer } : { configured: false, ok: false });
    } catch (e) {
      failed(res, e);
    }
  });

  return router;
};
