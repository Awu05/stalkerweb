import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { redact, unmappedGenres, portalDump } = require('../stalker/portalDump');

describe('portal dump', () => {
  it('redacts secrets at any depth and keeps the rest', () => {
    const out = redact({ name: 'x', parent_password: '0000', nested: [{ token: 'abc', ok: 1 }], mac: 'AA', empty_token: '' });
    expect(out).toEqual({ name: 'x', parent_password: '[redacted]', nested: [{ token: '[redacted]', ok: 1 }], mac: '[redacted]', empty_token: '' });
  });

  it('finds channels whose genre the portal does not list', () => {
    const channels = [{ genreId: '1' }, { genreId: '9' }, { genreId: '9' }, { genreId: '' }];
    expect(unmappedGenres(channels, [{ id: '1' }])).toEqual([{ genreId: '9', channels: 2 }]);
  });

  it('keeps going when a call fails and reports it', async () => {
    const client = { _stalkerCall: async (p) => { if (p.action === 'get_modules') throw new Error('nope'); return { js: { ok: p.action } }; } };
    const out = await portalDump({
      sessionManager: { client, getProfile: () => ({ id: 1 }) },
      channelManager: { getChannels: () => [], getGroups: () => [] },
    });
    expect(out.calls.get_modules).toEqual({ error: 'nope' });
    expect(out.calls.itv_genres).toEqual({ ok: 'get_genres' });
    expect(out.summary.channels).toBe(0);
  });
});

describe('portal dump, nothing redacted', () => {
  it('keeps secrets only when asked to', async () => {
    const client = { _stalkerCall: async () => ({ js: { parent_password: '0000' } }) };
    const deps = { sessionManager: { client, getProfile: () => ({ token: 't' }) }, channelManager: { getChannels: () => [], getGroups: () => [] } };
    const safe = await portalDump(deps);
    const full = await portalDump(deps, { redacted: false });
    expect(safe.profile.token).toBe('[redacted]');
    expect(full.profile.token).toBe('t');
    expect(full.calls.get_modules.parent_password).toBe('0000');
    expect(full.redacted).toBe(false);
  });
});
