import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
const require = createRequire(import.meta.url);
const { portalDump } = require('../stalker/portalDump');
const SessionManager = require('../stalker/SessionManager');
const authModule = require('../routes/auth');

const rawProfile = { status: 0, model: 'Example STB', token: 'fixture-token', msg: 'Private text' };
const account = [{ label: 'Password', value: 'fixture-password' }];

async function sessionWith(_stalkerCall = vi.fn(async (params) => {
  if (params.action === 'get_modules') throw new Error('Unexpected response: fixture-secret');
  if (params.action === 'get_main_info') return { js: account };
  if (params.action === 'get_genres') return { js: [{ id: '9', title: 'Fresh genre' }] };
  return { js: {} };
})) {
  const session = new SessionManager({ _stalkerCall, stbGetProfile: async () => ({ js: rawProfile }) });
  await session._getProfile();
  session.authenticated = true;
  return session;
}

const channelManager = { getCompleteChannels: () => [{ genreId: '9' }, { genreId: '8' }, { genreId: '8' }] };

describe('portal dump', () => {
  it('excludes all raw portal text from shareable dumps and keeps the raw profile in full dumps', async () => {
    const sessionManager = await sessionWith();
    const safe = await portalDump({ sessionManager, channelManager });
    const full = await portalDump({ sessionManager, channelManager }, { redacted: false });

    expect(safe.profile).toEqual({ store_auth_data_on_stb: false, status: 0, watchdog_timeout: 120, timeslot: 90 });
    expect(safe.calls.get_modules).toEqual({ error: 'Portal request failed.' });
    expect(safe.calls.account_main).toEqual({ ok: true });
    expect(JSON.stringify(safe)).not.toMatch(/fixture-|Private text/);
    expect(full).toMatchObject({ redacted: false, profile: rawProfile, calls: { account_main: account } });
    expect(full.summary).toEqual({ channels: 3, genres: 1, channelsInUnlistedGenres: [{ genreId: '8', channels: 2 }] });
    expect(safe.summary.channelsInUnlistedGenres).toEqual([{ channels: 2 }]);
  });

  it('leaves the comparison unavailable when either list is unavailable', async () => {
    const withoutGenres = await sessionWith(async () => ({ js: null }));
    const withoutChannels = await portalDump({ sessionManager: await sessionWith() });
    const withoutGenreData = await portalDump({ sessionManager: withoutGenres, channelManager });
    expect(withoutChannels.summary).toEqual({ channels: null, genres: 1, channelsInUnlistedGenres: null, channelsPerGenre: null });
    expect(withoutGenreData.summary).toEqual({ channels: 3, genres: null, channelsInUnlistedGenres: null, channelsPerGenre: null });
  });
});

describe('shareable dump detail', () => {
  const secretsEverywhere = {
    status: 0, stb_type: 'Pi+', tariff_plan_id: '5', allowed_stb_types: ['mag250'], hd: '1',
    login: 'fixture-login', password: 'fixture-hash', parent_password: '1234', mac: 'AA:BB', ip: '1.2.3.4',
    fname: 'Fixture Person', phone: '555', storages: { s: { nfs_home_path: 's3://KEY:SECRET@host' } },
  };
  async function dumpOf(calls) {
    const session = new SessionManager({ _stalkerCall: vi.fn(async (p) => ({ js: calls[p.action] ?? {} })), stbGetProfile: async () => ({ js: secretsEverywhere }) });
    await session._getProfile();
    session.authenticated = true;
    return portalDump({ sessionManager: session, channelManager }, {});
  }

  it('keeps plan, device and catalogue facts but none of the account identity', async () => {
    const safe = await dumpOf({
      get_modules: { all_modules: ['tv', 'vclub'], disabled_modules: ['records'], launcher_profile_url: 'http://host/secret' },
      get_main_info: { tariff_plan: 'Custom', end_date: '12.21.2026', fname: 'Fixture Person', mac: 'AA:BB', phone: '555' },
      get_genres: [{ id: '*', title: 'All' }, { id: '9', title: 'Fresh genre', number: '60', censored: 0, extra: 'fixture-secret' }],
      get_categories: [{ id: '1', title: 'Movies', censored: 0, alias: 'fixture-alias' }],
    });
    expect(safe.profile).toMatchObject({ stb_type: 'Pi+', tariff_plan_id: '5', allowed_stb_types: ['mag250'], hd: '1' });
    expect(safe.calls.get_modules).toEqual({ ok: true, all_modules: ['tv', 'vclub'], disabled_modules: ['records'] });
    expect(safe.calls.account_main).toEqual({ ok: true, tariff_plan: 'Custom', end_date: '12.21.2026' });
    expect(safe.calls.itv_genres.categories[1]).toEqual({ id: '9', title: 'Fresh genre', number: '60', censored: 0 });
    expect(safe.calls.vod_categories.categories).toEqual([{ id: '1', title: 'Movies', censored: 0 }]);
    expect(safe.summary.channelsPerGenre).toEqual([{ id: '9', title: 'Fresh genre', channels: 1 }]);
    expect(JSON.stringify(safe)).not.toMatch(/fixture-|Fixture Person|AA:BB|1\.2\.3\.4|555|1234|s3:|secret|extra|alias/);
  });
});

describe('portal dump route', () => {
  let dir, server, base, state;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-dump-'));
    state = { sessionManager: await sessionWith(), channelManager };
    const app = express();
    app.use('/auth', authModule(state, { dataDir: dir }).authRoutes);
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    base = 'http://127.0.0.1:' + server.address().port + '/auth';
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('rejects stale and missing session IDs and marks all responses no-store', async () => {
    const status = await fetch(base + '/status').then(r => r.json());
    const stale = await fetch(base + '/portal-dump?session=old&redact=0');
    const missing = await fetch(base + '/portal-dump');
    expect(stale.status).toBe(409);
    expect(missing.status).toBe(409);
    expect(stale.headers.get('cache-control')).toBe('no-store');
    expect(state.sessionManager.client._stalkerCall).not.toHaveBeenCalled();

    const current = await fetch(base + '/portal-dump?session=' + status.sessionId + '&redact=0');
    expect(current.status).toBe(200);
    expect(current.headers.get('cache-control')).toBe('no-store');
    expect(await current.json()).toMatchObject({ redacted: false, profile: rawProfile });
  });

  it('cancels in-flight work when the portal session is replaced', async () => {
    const old = state.sessionManager;
    let started;
    const callStarted = new Promise(resolve => { started = resolve; });
    let portalSignal;
    old.client._stalkerCall.mockImplementation((_params, _handshake, { signal, timeout }) => {
      portalSignal = signal;
      started(timeout);
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    const request = fetch(base + '/portal-dump?session=' + old.sessionId);
    expect(await callStarted).toBe(2500);
    old.destroy();
    state.sessionManager = await sessionWith();
    expect((await request).status).toBe(409);
    expect(portalSignal.aborted).toBe(true);
    expect(old.client._stalkerCall).toHaveBeenCalledTimes(1);
  });

  it('stops portal reads when the browser cancels the request', async () => {
    let started, aborted;
    const callStarted = new Promise(resolve => { started = resolve; });
    const callAborted = new Promise(resolve => { aborted = resolve; });
    const session = state.sessionManager;
    session.client._stalkerCall.mockImplementation((_params, _handshake, { signal }) => {
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
        aborted();
        reject(signal.reason);
      }, { once: true }));
    });
    const controller = new globalThis.AbortController();
    const request = fetch(base + '/portal-dump?session=' + session.sessionId, { signal: controller.signal });
    await callStarted;
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    await callAborted;
    expect(session.client._stalkerCall).toHaveBeenCalledTimes(1);
  });
});

describe('service packages', () => {
  const pkg = (id, optional, subscribed) => ({ id, package_id: id, name: `Pkg ${id}`, type: 'tv', optional, subscribed, description: 'private' });
  it('reads every page and shares only the package labels', async () => {
    const pages = { 1: [pkg('1', false, true), pkg('2', true, false)], 2: [pkg('3', true, false)] };
    const call = vi.fn(async (p) => (p.action === 'get_user_packages'
      ? { js: { total_items: 3, max_page_items: 2, data: pages[p.p || 1] } } : { js: {} }));
    const session = new SessionManager({ _stalkerCall: call, stbGetProfile: async () => ({ js: rawProfile }) });
    await session._getProfile();
    session.authenticated = true;
    const full = await portalDump({ sessionManager: session }, { redacted: false });
    const safe = await portalDump({ sessionManager: session });
    expect(full.calls.service_packages.data.map((r) => r.id)).toEqual(['1', '2', '3']);
    expect(safe.calls.service_packages).toEqual({ ok: true, items: 3, packages: [
      { package_id: '1', name: 'Pkg 1', type: 'tv', optional: false, subscribed: true },
      { package_id: '2', name: 'Pkg 2', type: 'tv', optional: true, subscribed: false },
      { package_id: '3', name: 'Pkg 3', type: 'tv', optional: true, subscribed: false },
    ] });
  });
});
