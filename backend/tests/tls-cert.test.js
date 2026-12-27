import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { X509Certificate } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const express = require('express')
const { loadOrCreateTlsOptions } = require('../lib/tlsCert')
const { createAccess } = require('../lib/access')

const DAY = 86400e3
let dataDir
beforeEach(() => { dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-tls-')) })
afterEach(() => { vi.useRealTimers(); fs.rmSync(dataDir, { recursive: true, force: true }) })
const load = (hosts = []) => loadOrCreateTlsOptions({ dataDir, hosts }).cert

describe('the self-signed certificate', () => {
  it('names this machine and the wanted hosts, and is kept', () => {
    const hosts = ['TV.lan', '192.168.1.50', 'fd00::5']
    const cert = load(hosts)
    const x = new X509Certificate(cert)
    expect(x.verify(x.publicKey)).toBe(true)
    expect(x.checkHost('localhost')).toBeTruthy()
    expect(x.checkHost('tv.lan')).toBeTruthy()
    expect(x.checkIP('192.168.1.50')).toBeTruthy()
    expect(x.checkIP('fd00::5')).toBeTruthy()
    expect((Date.parse(x.validTo) - Date.parse(x.validFrom)) / DAY).toBeLessThanOrEqual(825)
    expect(load(hosts)).toBe(cert)
    expect(load()).toBe(cert)
  })

  it('is replaced for a new host, before it expires, and when damaged', () => {
    const first = load()
    const second = load(['tv.lan'])
    expect(second).not.toBe(first)
    const expiry = Date.parse(new X509Certificate(second).validTo)
    vi.useFakeTimers({ toFake: ['Date'], now: expiry - 31 * DAY })
    expect(load()).toBe(second)
    vi.setSystemTime(expiry - 29 * DAY)
    const third = load()
    expect(third).not.toBe(second)
    fs.writeFileSync(path.join(dataDir, 'tls', 'self-signed', 'key.pem'), 'broken')
    expect(load()).not.toBe(third)
  })

  it('gives way to the files given, and says which are missing', () => {
    const { cert, key } = loadOrCreateTlsOptions({ dataDir })
    const certFile = path.join(dataDir, 'own.crt')
    const keyFile = path.join(dataDir, 'own.key')
    fs.writeFileSync(certFile, cert)
    fs.writeFileSync(keyFile, key)
    expect(loadOrCreateTlsOptions({ dataDir, certFile, keyFile })).toEqual({ cert, key })
    expect(() => loadOrCreateTlsOptions({ dataDir, certFile })).toThrow(/both HTTPS_CERT and HTTPS_KEY/)
    expect(() => loadOrCreateTlsOptions({ dataDir, certFile, keyFile: `${keyFile}x` })).toThrow(/Could not read/)
  })
})

it('signing in over HTTPS leaves the HTTP address its own cookie', async () => {
  const KEY = 'a-long-enough-access-key'
  const app = express()
  app.use(express.json())
  app.use('/api/access', createAccess({ key: KEY }).routes())
  const tls = loadOrCreateTlsOptions({ dataDir })
  const servers = [http.createServer(app), https.createServer(tls, app)]
  await Promise.all(servers.map((s) => new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))))
  const ask = (i, method, route, { body, cookie } = {}) => new Promise((resolve, reject) => {
    const req = [http, https][i].request({
      host: '127.0.0.1', port: servers[i].address().port, path: `/api/access/${route}`, method, ca: tls.cert, agent: false,
      headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
    }, (res) => {
      let text = ''
      res.on('data', (d) => { text += d })
      res.on('end', () => resolve({ json: JSON.parse(text), cookie: res.headers['set-cookie']?.[0], cookies: res.headers['set-cookie'] }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
  try {
    const [plain, secure] = await Promise.all([0, 1].map((i) => ask(i, 'POST', 'login', { body: { key: KEY } })))
    expect(secure.cookie).toMatch(/; Secure/)
    const pair = (c) => c.split(';')[0]
    const name = (c) => c.split('=')[0]
    expect(name(secure.cookie)).not.toBe(name(plain.cookie))
    expect((await ask(1, 'GET', 'status', { cookie: pair(secure.cookie) })).json.authenticated).toBe(true)
    expect((await ask(0, 'GET', 'status', { cookie: pair(plain.cookie) })).json.authenticated).toBe(true)
    expect(name((await ask(1, 'POST', 'logout')).cookie)).toBe(name(secure.cookie))

    // One left from when both shared a name is removed, over HTTPS only.
    const left = { body: { key: KEY }, cookie: pair(plain.cookie) }
    const removed = expect.stringMatching(/^sw_session=;.*Max-Age=0/)
    expect((await ask(1, 'POST', 'login', left)).cookies).toEqual([removed, expect.stringMatching(/^sw_session_tls=./)])
    expect((await ask(1, 'POST', 'logout', left)).cookies).toContainEqual(removed)
    expect((await ask(0, 'POST', 'login', left)).cookies).toEqual([expect.stringMatching(/^sw_session=./)])
  } finally {
    for (const s of servers) s.close()
  }
})
