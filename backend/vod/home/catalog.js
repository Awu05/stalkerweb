'use strict';

// The saved catalogue and its filtered views, cached until metadata changes.

const { visibleVodCategories, isAllCategory } = require('../../lib/vodCategoryFilter');
const { isAdult } = require('../../lib/exportFilter');
const { screenshotUrlFor } = require('../../stalker/VodManager');

const cache = new WeakMap();
const emptyCatalog = { entries: [], byKey: new Map(), byTitle: new Map(), views: new Map() };
const titleKeyOf = (kind, id) => kind + ':' + id;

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
    searchName: fold(item.name),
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
function catalogIndex(store) {
  if (!store) return emptyCatalog;
  const meta = store._meta();
  const cached = cache.get(store);
  if (cached?.meta === meta) return cached;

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

  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const byTitle = new Map();
  for (const entry of entries) {
    const key = titleKeyOf(entry.kind, entry.id);
    if (!byTitle.has(key)) byTitle.set(key, entry);
  }
  const index = { meta, entries, byKey, byTitle, views: new Map() };
  cache.set(store, index);
  return index;
}

function categoryShown(entry, filters) {
  if (!filters.hiddenCategories.size && !filters.hiddenLanguages.size) return true;
  if (!entry.categoryTitle || isAll({ categoryId: entry.categoryId, title: entry.categoryTitle })) return false;
  return visibleVodCategories([{ id: entry.categoryId, title: entry.categoryTitle }], filters).length > 0;
}

/** The entries one viewer may see (Settings → hidden categories/languages, Show Adult). */
function visibleTo(entries, { hiddenCategories = new Set(), hiddenLanguages = new Set(), showAdult = false } = {}) {
  const filters = { hiddenCategories, hiddenLanguages };
  const shown = new Map();
  return entries.filter((e) => {
    if (!shown.has(e.categoryKey)) shown.set(e.categoryKey, categoryShown(e, filters));
    if (!shown.get(e.categoryKey)) return false;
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
    if (e.searchName.startsWith(needle)) {
      starts.push(e);
      if (starts.length === limit) break;
    } else if (contains.length < limit && e.searchName.includes(needle)) {
      contains.push(e);
    }
  }
  return starts.concat(contains).slice(0, limit);
}

function visibleCatalog(store, filters) {
  const index = catalogIndex(store);
  const key = JSON.stringify([filters.showAdult, [...filters.hiddenCategories].sort(), [...filters.hiddenLanguages].sort()]);
  if (!index.views.has(key)) {
    if (index.views.size >= 8) index.views.delete(index.views.keys().next().value);
    const entries = visibleTo(index.entries, filters);
    index.views.set(key, { entries, visibleKeys: new Set(entries.map((entry) => entry.key)) });
  }
  return { ...index.views.get(key), byTitle: index.byTitle };
}

module.exports = { catalogIndex, visibleCatalog, visibleTo, searchCatalog, fold, titleKeyOf };
