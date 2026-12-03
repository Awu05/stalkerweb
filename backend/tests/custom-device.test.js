import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import http from 'node:http';
const require = createRequire(import.meta.url);
const { StalkerClient } = require('../stalker/StalkerClient');
const { createIdentity } = require('../stalker/identity');
const { describeDevice, DEVICE_PROFILE } = require('../stalker/deviceProfile');

// A portal that answers get_profile and says what it was sent.
async function seenBy(identity) {
  let seen;
  const server = http.createServer((req, res) => {
    seen = { url: new URL(req.url, 'http://x'), headers: req.rawHeaders };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ js: { id: 1 } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const client = new StalkerClient();
  client.setIdentity(createIdentity({ mac: 'AA:BB:CC:00:00:01', serial_number: 'SN1', ...identity }));
  client.endpoint = `http://127.0.0.1:${server.address().port}/load.php`;
  client.referer = 'http://x/c/';
  await client.stbGetProfile().catch(() => {});
  await new Promise((r) => server.close(r));
  const header = (name) => {
    const i = seen.headers.findIndex((h, n) => n % 2 === 0 && h.toLowerCase() === name.toLowerCase());
    return i < 0 ? undefined : seen.headers[i + 1];
  };
  return { q: seen.url.searchParams, header };
}

describe('custom device blanks', () => {
  it('without a custom device, a blank field is the MAG250 default', async () => {
    const { q, header } = await seenBy({ stb_type: 'Pi+', hw_version: '' });
    expect(q.get('stb_type')).toBe('Pi+');
    expect(q.get('hw_version')).toBe('1.7-BD-00');
    expect(q.get('image_version')).toBe('216');
    expect(header('X-User-Agent')).toBe('Model: MAG250; Link: WiFi');
    expect(q.get('prehash')).toHaveLength(40);
  });

  it('with a custom device, a blank field is sent blank — params and headers', async () => {
    const { q, header } = await seenBy({ custom_device: true, stb_type: 'Pi+', stb_ver: '1.00.51' });
    expect(q.get('stb_type')).toBe('Pi+');
    expect(q.get('ver')).toBe('1.00.51');
    for (const k of ['hw_version', 'image_version', 'hw_version_2', 'prehash']) {
      expect(q.has(k)).toBe(true);
      expect(q.get(k)).toBe('');
    }
    expect(JSON.parse(q.get('metrics')).random).toBe('');
    expect(header('X-User-Agent')).toBe('');
    expect(header('User-Agent')).toBe('');
  });

  it('a custom device with everything filled sends exactly that', async () => {
    const { q, header } = await seenBy({ custom_device: true, user_agent: 'UA', x_user_agent: 'XUA', stb_type: 'T', stb_ver: 'V', hw_version: 'H', image_version: 'I', hw_version_2: 'H2', prehash: 'P', metrics_random: 'R' });
    expect([q.get('stb_type'), q.get('ver'), q.get('hw_version'), q.get('image_version'), q.get('hw_version_2'), q.get('prehash')]).toEqual(['T', 'V', 'H', 'I', 'H2', 'P']);
    expect(header('User-Agent')).toBe('UA');
    expect(header('X-User-Agent')).toBe('XUA');
  });

  it('the Device Profile card shows a custom device as it is sent, blanks blank', () => {
    const d = describeDevice({ custom_device: true, stb_type: 'Pi+', hw_version: '', stb_ver: '' });
    expect(d).toMatchObject({ stb_type: 'Pi+', hw_version: '', image_version: '', user_agent: '', x_user_agent: '' });
    expect(d.portal_version).toBeNull();
    expect(describeDevice({ custom_device: false, hw_version: '' }).hw_version).toBe(DEVICE_PROFILE.hw_version);
  });
});
