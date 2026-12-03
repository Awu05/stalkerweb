'use strict';

// A read-only snapshot of what the portal tells the connected device: its
// profile, modules, account info and category lists, plus a check of channels
// whose genre isn't in the portal's genre list. For comparing what different
// device fingerprints are shown. Secrets are redacted.

const REDACT_KEY = /pass(word)?|token|secret|signature|api[_-]?key|hash|serial|device_id|^mac$|^login$|^sn$/i;

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, REDACT_KEY.test(k) && v !== '' && v != null ? '[redacted]' : redact(v)]));
  }
  return value;
}

// The calls a real box makes at start-up, beyond what the app already reads.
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

// Channels whose genre id has no entry in the genre list: they can be watched
// but have no category to switch on or off.
function unmappedGenres(channels, groups) {
  const known = new Set(groups.map((g) => String(g.id)));
  const counts = new Map();
  for (const c of channels) {
    const id = String(c.genreId ?? '');
    if (id && !known.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return [...counts].map(([genreId, channels]) => ({ genreId, channels }));
}

async function portalDump({ sessionManager, channelManager }, { redacted = true } = {}) {
  const client = sessionManager.client;
  const calls = {};
  for (const [name, params] of CALLS) {
    try {
      const body = await client._stalkerCall(params);
      calls[name] = body?.js ?? body;
    } catch (e) {
      calls[name] = { error: e.message };
    }
  }
  const channels = channelManager?.getChannels() ?? [];
  const groups = channelManager?.getGroups() ?? [];
  const dump = {
    takenAt: new Date().toISOString(),
    summary: {
      channels: channels.length,
      genres: groups.length,
      channelsInUnlistedGenres: unmappedGenres(channels, groups),
    },
    redacted,
    profile: sessionManager.getProfile(),
    calls,
  };
  return redacted ? redact(dump) : dump;
}

module.exports = { portalDump, redact, unmappedGenres };
