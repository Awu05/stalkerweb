'use strict';

const CALL_TIMEOUT_MS = 2_500;
const SAFE_PROFILE_FIELDS = ['store_auth_data_on_stb', 'status', 'watchdog_timeout', 'timeslot'];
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
];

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
  // Read serially so portal token rotations stay ordered within the dump.
  for (const [name, params] of CALLS) {
    if (signal?.aborted) {
      calls[name] = { error: 'Skipped after the dump ended.' };
      continue;
    }
    try {
      const body = await client._stalkerCall(params, false, { signal, timeout });
      const result = body?.js ?? body;
      if (name === 'itv_genres') genres = genreIds(body?.js);
      calls[name] = redacted
        ? { ok: true, ...(Array.isArray(result) ? { items: result.length } : {}) }
        : result;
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
    },
    redacted,
    profile: redacted ? safeProfile(sessionManager.getProfile()) : sessionManager.rawProfile,
    calls,
  };
}

module.exports = { portalDump };
