'use strict';

// The saved catalogue and its filtered views, cached until metadata changes.

const { visibleVodCategories, isAllCategory } = require('../../lib/vodCategoryFilter');
const { isAdult } = require('../../lib/exportFilter');
const { screenshotUrlFor } = require('../../stalker/VodManager');
const { fold, titleIdentity, uniqueTitles } = require('./titleMatch');

const cache = new WeakMap();
const emptyCatalog = { entries: [], byKey: new Map(), byTitle: new Map(), views: new Map() };
const titleKeyOf = (kind, id) => kind + ':' + id;

const ALL_IDS = new Set(['movies:all', 'series:all']);   // the "All" StalkerWeb adds to a tab (routes/vod.js)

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
    country: item.country ?? '',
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
 * Keep alternate real categories for viewer filters. Only use "All" for
 * titles missing from the real categories.
 */
/** The catalogue index if it is already built and current, else null: never builds it (building reads every saved list). */
function peekCatalogIndex(store) {
  const cached = store ? cache.get(store) : null;
  return cached && cached.meta === store._meta() ? cached : null;
}

function catalogIndex(store) {
  if (!store) return emptyCatalog;
  const meta = store._meta();
  const cached = cache.get(store);
  if (cached?.meta === meta) return cached;

  const categories = store.savedCategories();
  const basePath = store.basePath();
  const entries = [];
  const byKey = new Map();
  const add = (category, all) => {
    const items = store.get(category.type, category.categoryId)?.items ?? [];
    for (const item of items) {
      const key = `${category.type}:${item.id}`;
      const primary = byKey.get(key);
      if (primary && (all || primary.categoryId === category.categoryId)) continue;
      const entry = entryOf(item, category.type, category, basePath);
      if (primary) {
        (primary.alternates ??= []).push(entry);
      } else {
        byKey.set(key, entry);
        entries.push(entry);
      }
    }
  };
  for (const c of categories) if (!isAll(c)) add(c, false);
  for (const c of categories) if (isAll(c)) add(c, true);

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
  function keep(e) {
    if (!shown.has(e.categoryKey)) shown.set(e.categoryKey, categoryShown(e, filters));
    if (!shown.get(e.categoryKey)) return false;
    return showAdult || (!isAdult(e.categoryTitle) && !isAdult(e.name));
  }
  const visible = [];
  for (const entry of entries) {
    const preferred = keep(entry) ? entry : entry.alternates?.find(keep);
    if (preferred) visible.push(preferred);
  }
  return visible;
}

/**
 * Titles whose name contains the query, those whose name starts with it
 * first, each group in catalogue order. Names are folded so case and accents
 * don't matter; at most `limit` are returned.
 */
function searchCatalog(entries, q, limit = 100) {
  const needle = fold(q);
  const starts = new Map();
  const contains = new Map();
  for (const e of entries) {
    if (e.searchName.startsWith(needle)) {
      const key = titleIdentity(e);
      if (!starts.has(key)) starts.set(key, e);
      if (starts.size === limit) break;
    } else if (contains.size < limit && e.searchName.includes(needle)) {
      const key = titleIdentity(e);
      if (!contains.has(key)) contains.set(key, e);
    }
  }
  return uniqueTitles([...starts.values(), ...contains.values()], limit);
}

function visibleCatalog(store, filters) {
  const index = catalogIndex(store);
  const key = JSON.stringify([filters.showAdult, [...filters.hiddenCategories].sort(), [...filters.hiddenLanguages].sort()]);
  if (!index.views.has(key)) {
    if (index.views.size >= 8) index.views.delete(index.views.keys().next().value);
    const entries = visibleTo(index.entries, filters);
    const visibleByKey = new Map(entries.map((entry) => [entry.key, entry]));
    const byTitle = new Map(index.byTitle);
    const seen = new Set();
    for (const entry of entries) {
      const titleKey = titleKeyOf(entry.kind, entry.id);
      if (seen.has(titleKey)) continue;
      seen.add(titleKey);
      byTitle.set(titleKey, entry);
    }
    index.views.set(key, { entries, visibleByKey, byTitle });
  }
  return index.views.get(key);
}

function viewerCatalog(appState, store) {
  const showAdult = appState.getShowAdult?.() === true;
  return {
    ...visibleCatalog(store, {
      hiddenCategories: appState.getHiddenVodCategories?.() ?? new Set(),
      hiddenLanguages: appState.getHiddenLanguages?.() ?? new Set(),
      showAdult,
    }),
    showAdult,
  };
}

module.exports = { catalogIndex, peekCatalogIndex, visibleCatalog, viewerCatalog, visibleTo, searchCatalog, titleKeyOf };
