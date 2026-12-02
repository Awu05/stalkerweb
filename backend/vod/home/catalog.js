'use strict';

// The whole saved catalogue as one index, for VOD Home (routes/vodHome).
//
// Every row and Home search starts from this: all titles of every saved
// category, each once, with the poster URL already resolved so Home answers
// from disk while the portal is asleep. It is built on first use and kept
// until a list is saved again — a save replaces meta.counts, which is the
// cache's identity token, so a refresh from the portal shows up at once
// without re-reading tens of thousands of titles on every request.

const { visibleVodCategories, isAllCategory } = require('../../lib/vodCategoryFilter');
const { isAdult } = require('../../lib/exportFilter');
const { screenshotUrlFor } = require('../../stalker/VodManager');

const cache = new WeakMap();   // store → { counts, entries }

const ALL_IDS = new Set(['movies:all', 'series:all']);   // the "All" StalkerWeb adds to a tab (routes/vod.js)

// Lower case, accents off: "Amélie" and "AMELIE" must find each other, and a
// portal's mixed spellings should not split a search. Task 3 folds titles the
// same way before matching them to TMDB.
function fold(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const isAll = (c) => isAllCategory({ id: c.categoryId, title: c.title }) || ALL_IDS.has(c.categoryId);

function entryOf(item, type, category, basePath) {
  const kind = type === 'series' || item.isSeries || item.episodes?.length > 0 ? 'series' : 'movie';
  return {
    key: `${type}:${item.id}`,
    id: String(item.id),
    type,
    kind,
    name: item.name ?? '',
    year: item.year ?? '',
    genres: Array.isArray(item.genres) ? item.genres : [],
    director: item.director ?? '',
    actors: item.actors ?? '',
    rating: Number(item.rating) || 0,
    added: item.added ?? '',
    isHD: !!item.isHD,
    isSeries: kind === 'series',
    episodes: Array.isArray(item.episodes) ? item.episodes : [],
    durationMin: Number(item.durationMin) || 0,
    cmd: item.cmd ?? '',
    description: item.description ?? '',
    screenshotUrl: screenshotUrlFor(item.screenshotUri, basePath),
    categoryId: category.categoryId,
    categoryKey: `${type}:${category.categoryId}`,
    categoryTitle: category.title ?? null,
  };
}

/**
 * Every saved category's titles as one list, each title once.
 *
 * The portal's "All" categories are read after the real ones: a title that is
 * also in a real category keeps that category, so a hidden category really
 * hides it (titles that exist only in "All" carry "All" and are dropped with
 * it when the viewer hides anything — lib/vodCategoryFilter.js).
 */
function catalogOf(store) {
  if (!store) return [];
  const meta = store._meta();
  const cached = cache.get(store);
  if (cached && cached.counts === meta.counts) return cached.entries;

  const categories = store.savedCategories();
  const basePath = store.basePath();
  const entries = [];
  const seen = new Set();
  const add = (category) => {
    const items = store.get(category.type, category.categoryId)?.items ?? [];
    for (const item of items) {
      const key = `${category.type}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push(entryOf(item, category.type, category, basePath));
    }
  };
  for (const c of categories) if (!isAll(c)) add(c);
  for (const c of categories) if (isAll(c)) add(c);

  cache.set(store, { counts: meta.counts, entries });
  return entries;
}

// No saved title means an older list, or the portal's "All": there is no
// category name to hide, so the title stays (the category-list rule).
const categoryShown = (e, hiddenCategories, hiddenLanguages) => e.categoryTitle === null
  || visibleVodCategories([{ id: e.categoryId, title: e.categoryTitle }], { hiddenCategories, hiddenLanguages }).length === 1;

/** The entries one viewer may see (Settings → hidden categories/languages, Show Adult). */
function visibleTo(entries, { hiddenCategories = new Set(), hiddenLanguages = new Set(), showAdult = false } = {}) {
  return entries.filter((e) => {
    if (!categoryShown(e, hiddenCategories, hiddenLanguages)) return false;
    return showAdult || (!isAdult(e.categoryTitle) && !isAdult(e.name));
  });
}

/**
 * Titles whose name contains the query, those whose name starts with it
 * first, each group in catalogue order. Names are folded so case and accents
 * don't matter; at most `limit` are returned.
 */
function searchCatalog(entries, q, limit = 100) {
  const needle = fold(q);
  const starts = [];
  const contains = [];
  for (const e of entries) {
    const name = fold(e.name);
    if (!name.includes(needle)) continue;
    (name.startsWith(needle) ? starts : contains).push(e);
  }
  return starts.concat(contains).slice(0, limit);
}

module.exports = { catalogOf, visibleTo, searchCatalog, fold };
