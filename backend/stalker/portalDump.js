'use strict';

const CALL_TIMEOUT_MS = 2_500;
const SAFE_PROFILE_FIELDS = ['store_auth_data_on_stb', 'status', 'watchdog_timeout', 'timeslot'];

// What a shareable dump keeps from the portal's text — named fields only, never a
// pass-through, so a field the portal adds later (or a secret in one) stays out.
// Plan, device and catalogue facts: nothing that identifies the account or a person.
const SHARE_PROFILE_FIELDS = ['stb_type', 'hw_version', 'image_version', 'version', 'tariff_plan_id',
  'enable_tariff_plans', 'strict_stb_type_check', 'allowed_stb_types', 'hd', 'locale', 'default_timezone',
  'expire_billing_date', 'blocked', 'verified', 'tester'];
const SHARE_ACCOUNT_FIELDS = ['tariff_plan', 'end_date'];
const SHARE_MODULE_FIELDS = ['all_modules', 'switchable_modules', 'disabled_modules', 'restricted_modules'];
const SHARE_CATEGORY_FIELDS = ['id', 'title', 'number', 'censored'];
// A package's public label: name, kind, whether it's on, and its portal id.
const SHARE_PACKAGE_FIELDS = ['package_id', 'services_package_id', 'name', 'type', 'optional', 'subscribed'];

const plainFields = (obj, keys) => Object.fromEntries(keys
  .filter((k) => ['string', 'number', 'boolean'].includes(typeof obj?.[k])
    || (Array.isArray(obj?.[k]) && obj[k].every((v) => typeof v === 'string')))
  .map((k) => [k, obj[k]]));

// Category lists are the portal's public labels: id, title, order, adult flag.
const rowsOf = (result) => (Array.isArray(result) ? result : result && typeof result === 'object' ? Object.values(result) : [])
  .filter((row) => row && typeof row === 'object');

function shareableCategories(result) {
  const rows = rowsOf(result);
  return rows.length ? rows.map((row) => plainFields(row, SHARE_CATEGORY_FIELDS)) : null;
}

// Each call's shareable view; a call with no named fields to share is just "ok".
function shareableCall(name, result) {
  if (name === 'get_modules') return { ok: true, ...plainFields(result, SHARE_MODULE_FIELDS) };
  if (name === 'account_main') return { ok: true, ...plainFields(result, SHARE_ACCOUNT_FIELDS) };
  if (name === 'itv_genres' || name === 'vod_categories') {
    const items = shareableCategories(result);
    return items ? { ok: true, items: items.length, categories: items } : { ok: true };
  }
  if (name === 'service_packages') {
    const rows = rowsOf(Array.isArray(result?.data) ? result.data : result);
    return rows.length ? { ok: true, items: rows.length, packages: rows.map((row) => plainFields(row, SHARE_PACKAGE_FIELDS)) } : { ok: true };
  }
  return { ok: true, ...(Array.isArray(result) ? { items: result.length } : {}) };
}

function shareableProfile(raw, fallback) {
  return { ...safeProfile(fallback), ...plainFields(raw, SHARE_PROFILE_FIELDS) };
}

// How many channels each genre holds, by the portal's own genre list.
function channelsPerGenre(channels, genreRows) {
  if (!channels || !Array.isArray(genreRows)) return null;
  const counts = new Map();
  for (const c of channels) counts.set(String(c.genreId ?? ''), (counts.get(String(c.genreId ?? '')) || 0) + 1);
  return genreRows
    .filter((g) => g?.id !== '*')
    .map((g) => ({ id: String(g.id), title: typeof g.title === 'string' ? g.title : '', channels: counts.get(String(g.id)) || 0 }));
}
const CALLS = [
  ['get_modules',      { type: 'stb', action: 'get_modules' }],
  ['get_settings',     { type: 'stb', action: 'get_settings' }],
  ['get_localization', { type: 'stb', action: 'get_localization' }],
  ['account_main',     { type: 'account_info', action: 'get_main_info' }],
  ['account_terms',    { type: 'account_info', action: 'get_terms_info' }],
  ['main_menu',        { type: 'stb', action: 'get_main_menu' }],
  ['itv_genres',       { type: 'itv', action: 'get_genres' }],
  ['vod_categories',   { type: 'vod', action: 'get_categories' }],
  ['series_categories', { type: 'series', action: 'get_categories' }],
  // The STB's Account > Service management list (packages a user can subscribe to).
  ['service_packages', { type: 'account_info', action: 'get_user_packages' }],
];

function packageId(row) {
  const id = row?.package_id ?? row?.services_package_id ?? row?.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : '';
}

async function allPackages(client, params, first, { signal, timeout, strict = false }) {
  if (!Array.isArray(first?.data)) return first;
  const rows = [...first.data];
  const seen = new Set(rows.map(packageId).filter(Boolean));
  const total = Number(first.total_items) || rows.length;
  for (let page = 2; rows.length < total && page <= 20 && !signal?.aborted; page++) {
    let more;
    try {
      const body = await client._stalkerCall({ ...params, p: page }, false, { signal, timeout });
      more = (body?.js ?? body)?.data;
    } catch (e) { if (strict) throw e; break; }
    if (!Array.isArray(more) || !more.length) break;
    const before = rows.length;
    for (const row of more) {
      const id = packageId(row);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      rows.push(row);
    }
    if (rows.length === before) break;
  }
  if (strict && rows.length < total) throw new Error('The portal returned an incomplete package list.');
  return { ...first, data: rows };
}

function genreIds(value) {
  if (!value || typeof value !== 'object') return null;
  const rows = Object.values(value);
  if (rows.some((row) => !['string', 'number'].includes(typeof row?.id) || !String(row.id).trim())) return null;
  return new Set(rows.map((row) => String(row.id)));
}

function unmappedGenres(channels, known) {
  const counts = new Map();
  for (const c of channels) {
    const id = String(c.genreId ?? '');
    if (id && !known.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return [...counts].map(([genreId, channels]) => ({ genreId, channels }));
}

function safeProfile(profile) {
  if (!profile) return null;
  return Object.fromEntries(SAFE_PROFILE_FIELDS
    .map((key) => [key, profile[key]])
    .filter(([, value]) => typeof value === 'boolean' || Number.isFinite(value)));
}

async function portalDump({ sessionManager, channelManager }, { redacted = true, signal } = {}) {
  const client = sessionManager.client;
  const timeout = Math.min(client.timeout || CALL_TIMEOUT_MS, CALL_TIMEOUT_MS);
  const calls = {};
  let genres = null;
  let genreRows = null;
  // Read serially so portal token rotations stay ordered within the dump.
  for (const [name, params] of CALLS) {
    if (signal?.aborted) {
      calls[name] = { error: 'Skipped after the dump ended.' };
      continue;
    }
    try {
      const body = await client._stalkerCall(params, false, { signal, timeout });
      let result = body?.js ?? body;
      if (name === 'service_packages') result = await allPackages(client, params, result, { signal, timeout });
      if (name === 'itv_genres') { genres = genreIds(body?.js); genreRows = genres ? rowsOf(result) : null; }
      calls[name] = redacted ? shareableCall(name, result) : result;
    } catch (error) {
      const timedOut = signal?.aborted || ['ECONNABORTED', 'ETIMEDOUT'].includes(error.code);
      calls[name] = { error: timedOut ? 'Portal request timed out or was cancelled.' : 'Portal request failed.' };
    }
  }

  const channels = channelManager?.getCompleteChannels();
  const unlisted = channels && genres ? unmappedGenres(channels, genres) : null;
  return {
    takenAt: new Date().toISOString(),
    summary: {
      channels: channels?.length ?? null,
      genres: genres?.size ?? null,
      channelsInUnlistedGenres: redacted && unlisted ? unlisted.map(({ channels }) => ({ channels })) : unlisted,
      channelsPerGenre: redacted ? channelsPerGenre(channels, genreRows) : undefined,
    },
    redacted,
    profile: redacted ? shareableProfile(sessionManager.rawProfile, sessionManager.getProfile()) : sessionManager.rawProfile,
    calls,
  };
}

module.exports = { portalDump, allPackages, packageId };
