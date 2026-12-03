'use strict';

// Matching the portal's names to TMDB's titles for VOD Home.
//
// Portals decorate names ("EN - The Office (US) [MULTI] 4K") while TMDB uses
// clean ones, and the same name can belong to two different titles (a remake),
// so a match needs a normalized name and, when both sides know it, a year
// within one. TMDB lists are small but the catalogue can hold 20,000 titles,
// so the catalogue is indexed by normalized name once per call instead of
// normalizing every title for every TMDB item.

const { stripAccents } = require('../../lib/text');

const LEADING_TAG = /^\s*(?:\|[A-Za-z]{2,3}\||\[[A-Za-z]{2,3}\]|[A-Z]{2,3}\s*[-:|])\s*/;
const BRACKETED_TAG = /\[[^\]]*\]/g;
const TRAILING_YEAR = /\(\s*\d{4}\s*\)\s*$/;
// Portal names often end in a pile of quality/language tags, so this one is
// applied repeatedly until nothing is left to peel ("… MULTI 4K").
const TRAILING_TAG = /(?:\s|-)+(?:4K|UHD|FHD|HD|SD|HEVC|H265|MULTI|MULTISUB|SUB|DUB|VOSTFR)\s*$/i;

const YEAR_IN_NAME = /\(\s*(\d{4})\s*\)\s*$/;
const fold = (name) => stripAccents(name).toLowerCase();
const identities = new WeakMap();

/**
 * A portal title reduced to what TMDB's title can also be reduced to: no
 * language tag, bracket tag, year or quality tag, accents folded, lowercase,
 * punctuation turned into single spaces ("Fast & Furious" -> "fast and furious").
 */
function normalizeTitle(name) {
  let s = String(name ?? '');
  // Step 1: a leading language/region tag ("|FR| ", "[EN] ", "EN - ", "FR: ").
  s = s.replace(LEADING_TAG, '');
  // Step 2: tags anywhere ("The Office (US) [MULTI]").
  s = s.replace(BRACKETED_TAG, '');
  // Step 3: a year at the end is not part of the name (yearOf reads it).
  s = s.replace(TRAILING_YEAR, '');
  // Step 4: quality/language tags at the end, in any combination.
  let previous;
  do {
    previous = s;
    s = s.replace(TRAILING_TAG, '');
  } while (s !== previous);
  // Step 5: fold, then make "&" a word and every other punctuation run a space.
  return fold(s)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The year a catalogue entry says it is, or null when it doesn't say. Portals
 * use the year field or append "(1995)" to the name, sometimes neither.
 */
function yearOf(entry) {
  const fromField = parseInt(entry?.year, 10);
  if (fromField >= 1900 && fromField <= 2100) return fromField;
  const found = YEAR_IN_NAME.exec(String(entry?.name ?? ''));
  if (!found) return null;
  const fromName = Number(found[1]);
  return fromName >= 1900 && fromName <= 2100 ? fromName : null;
}

function titleIdentity(entry) {
  const cached = identities.get(entry);
  if (cached !== undefined) return cached;
  const year = yearOf(entry);
  const name = fold(entry.name).replace(TRAILING_YEAR, (suffix) =>
    Number(YEAR_IN_NAME.exec(suffix)?.[1]) === year ? '' : suffix,
  ).trim().replace(/\s+/g, ' ');
  const key = name && entry.kind ? JSON.stringify([entry.kind, name, year]) : entry.key;
  identities.set(entry, key);
  return key;
}

function uniqueTitles(entries, limit, excluded = []) {
  const seen = new Set(excluded);
  const result = [];
  for (const entry of entries) {
    if (result.length >= limit) break;
    const key = titleIdentity(entry);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    result.push(entry);
  }
  return result;
}

/**
 * The catalogue entries for TMDB's items, in TMDB's order.
 *
 * Each TMDB item takes the first entry of the requested kind whose normalized
 * name equals its title or original title, provided the years are within one
 * when both are known. An entry is returned at most once so one portal title
 * cannot appear twice in a row because TMDB listed it twice.
 */
function matchToCatalog(tmdbItems, entries, kind) {
  const byName = new Map();   // normalized name -> entries, in catalogue order
  const order = new Map();    // entry -> its catalogue position
  for (const entry of entries) {
    if (entry.kind !== kind) continue;
    order.set(entry, order.size);
    const name = normalizeTitle(entry.name);
    // An empty name (or a missing original title) must not match everything.
    if (!name) continue;
    const list = byName.get(name);
    if (list) list.push(entry);
    else byName.set(name, [entry]);
  }

  const used = new Set();
  const matched = [];
  for (const item of tmdbItems) {
    const names = new Set([normalizeTitle(item.title), normalizeTitle(item.originalTitle)]);
    const year = Number.isFinite(item.year) ? item.year : null;
    let best = null;
    for (const name of names) {
      if (!name) continue;
      for (const entry of byName.get(name) ?? []) {
        if (used.has(entry)) continue;
        const entryYear = yearOf(entry);
        if (year !== null && entryYear !== null && Math.abs(year - entryYear) > 1) continue;
        // Keep the earliest catalogue entry, whether the name came from the
        // title or the original title.
        if (!best || order.get(entry) < order.get(best)) best = entry;
      }
    }
    if (!best) continue;
    used.add(best);
    matched.push(best);
  }
  return matched;
}

module.exports = { fold, normalizeTitle, yearOf, titleIdentity, uniqueTitles, matchToCatalog };
