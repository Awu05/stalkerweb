'use strict';

// Matching the portal's names to TMDB's titles for VOD Home.
//
// Portals decorate names ("EN - The Office (US) [MULTI] 4K") while TMDB uses
// clean ones, and the same name can belong to two different titles (a remake),
// so a match needs a normalized name and, when both sides know it, a year
// within one. The cached catalogue view is indexed once for all TMDB lists.

const { stripAccents } = require('../../lib/text');

const LEADING_TAG = /^\s*(?:\|[A-Za-z]{2,3}\||\[[A-Za-z]{2,3}\]|[A-Z]{2,3}\s*[-:|])\s*/;
const BRACKETED_TAG = /\[[^\]]*\]/g;
const TRAILING_TAG = /(?:\s|-)+(?:4K|UHD|FHD|HD|SD|HEVC|H265|MULTI|MULTISUB|SUB|DUB|VOSTFR)\s*$/i;
// A release tag in brackets at the end of a name: "Josephine (PREDVD)", "Heat (1080p)".
const PAREN_TAG = /\s*\(\s*(?:PRE-?DVD|CAM|HDCAM|TS|HDTS|TC|SCR|DVDSCR|WEB|WEB-?RIP|WEB-?DL|HDRIP|DVDRIP|BLU-?RAY|BDRIP|BRRIP|HDTV|\d{3,4}p|x26[45]|HEVC|HDR|REMUX|4K|UHD|FHD|HD|SD|MULTI|SUB|DUB|VOSTFR|EXTENDED|UNRATED|THEATRICAL|IMAX)\s*\)\s*$/i;
const YEAR_IN_NAME = /\(\s*(\d{4})\s*\)\s*$/;
const fold = (name) => stripAccents(name).toLowerCase();
const identities = new WeakMap();
const nameIndexes = new WeakMap();

function stripTrailingTags(name) {
  let s = name;
  let previous;
  do {
    previous = s;
    s = s.replace(TRAILING_TAG, '').replace(PAREN_TAG, '');
  } while (s !== previous);
  return s;
}

/** The name as TMDB / AniList would spell it, for searching: no portal tags, brackets or "(2026)", punctuation kept. */
function cleanTitle(name) {
  const decorated = String(name ?? '').replace(LEADING_TAG, '').replace(BRACKETED_TAG, '');
  return stripTrailingTags(stripTrailingTags(decorated).replace(YEAR_IN_NAME, '')).replace(/\s+/g, ' ').trim();
}

/**
 * A name reduced to letters and digits only, for deciding two spellings are the
 * same title whatever the punctuation or spacing ("A Dog's Perfect Christmas",
 * "A Dogs Perfect Christmas", "Spider-Man", "Spiderman"). Both sides are
 * cleaned the same way, TMDB's and AniList's names as well as the portal's.
 */
function compactTitle(name) {
  // Roman numerals count as the digits they stand for ("Deathgasm II" is "Deathgasm 2"); I, V and X stay letters.
  return normalizeTitle(name).split(' ').map((word) => ROMAN_TO_DIGIT[word] ?? word).join('');
}

const ROMAN_TO_DIGIT = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8', ix: '9' };
const DIGIT_TO_ROMAN = { 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII', 9: 'IX' };

/**
 * The title spelled the other way round, for searching: "Deathgasm 2: Goremageddon" ->
 * ["Deathgasm II: Goremageddon"] and back. A search matches whole words, so one spelling never
 * finds the other. [] when there is no numeral to swap.
 */
function numeralSpellings(title) {
  const swapped = String(title ?? '').replace(/\b(?:II|III|IV|VI|VII|VIII|IX|[2-9])\b/gi, (word) => (/^\d$/.test(word) ? DIGIT_TO_ROMAN[word] : ROMAN_TO_DIGIT[word.toLowerCase()]));
  return swapped !== title ? [swapped] : [];
}

/**
 * The name before a subtitle, compacted, or '' when it has none: "How to Talk Australians: The Movie"
 * -> "howtotalkaustralians". Only a colon or a spaced dash starts a subtitle, so "Scream 2" is not "Scream".
 */
function baseTitle(name) {
  const m = String(name ?? '').match(/^(.+?)(?::|\s[-–—]\s)/);
  return m ? compactTitle(m[1]) : '';
}

function normalizeTitle(name) {
  const s = cleanTitle(name);
  // Explicit kana and kanji ranges also work on Solo's Node build without ICU.
  // Apostrophes go without leaving a gap, so "Betty's" and "Bettys" are the same name.
  return fold(s)
    .replace(/['`´ʹʻʼʽ‘’‛′‵]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u3005\u3041-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3400-\u4dbf\u4e00-\u9fff]+/g, ' ')
    .trim();
}

/**
 * The year a catalogue entry says it is, or null when it doesn't say. Portals
 * use the year field or append "(1995)" to the name, sometimes neither.
 */
function yearOf(entry) {
  const fromField = parseInt(entry?.year, 10);
  if (fromField >= 1900 && fromField <= 2100) return fromField;
  const found = YEAR_IN_NAME.exec(stripTrailingTags(String(entry?.name ?? '').replace(BRACKETED_TAG, '')));
  if (!found) return null;
  const fromName = Number(found[1]);
  return fromName >= 1900 && fromName <= 2100 ? fromName : null;
}

function titleIdentity(entry) {
  const cached = identities.get(entry);
  if (cached !== undefined) return cached;
  const year = yearOf(entry);
  const name = fold(entry.name).replace(YEAR_IN_NAME, (suffix, yearInName) =>
    Number(yearInName) === year ? '' : suffix,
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

function catalogNames(entries) {
  const cached = nameIndexes.get(entries);
  if (cached) return cached;
  const byName = new Map();
  for (const [order, entry] of entries.entries()) {
    const name = normalizeTitle(entry.name);
    if (!name) continue;
    const key = `${entry.kind}:${name}`;
    const matches = byName.get(key);
    if (matches) matches.push({ entry, order });
    else byName.set(key, [{ entry, order }]);
  }
  nameIndexes.set(entries, byName);
  return byName;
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
  if (!tmdbItems.length) return [];
  const byName = catalogNames(entries);

  const used = new Set();
  const matched = [];
  for (const item of tmdbItems) {
    const names = new Set([item.title, item.originalTitle, ...(item.altTitles ?? [])].map(normalizeTitle));
    const year = Number.isFinite(item.year) ? item.year : null;
    let best = null;
    for (const name of names) {
      if (!name) continue;
      for (const candidate of byName.get(`${kind}:${name}`) ?? []) {
        const { entry, order } = candidate;
        if (used.has(entry)) continue;
        const entryYear = yearOf(entry);
        if (year !== null && entryYear !== null && Math.abs(year - entryYear) > 1) continue;
        if (!best || order < best.order) best = candidate;
      }
    }
    if (!best) continue;
    used.add(best.entry);
    matched.push(best.entry);
  }
  return matched;
}

module.exports = { fold, cleanTitle, compactTitle, baseTitle, numeralSpellings, normalizeTitle, yearOf, titleIdentity, uniqueTitles, matchToCatalog };
