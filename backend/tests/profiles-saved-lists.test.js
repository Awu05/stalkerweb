import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')
const ProfilesManager = require('../profiles/ProfilesManager.js')
const profilesModule = require('../routes/profiles.js')

// Deleting a connection deletes its saved lists — unless another saved
// connection has the same portal and MAC.
let dir, server, base, pm
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'profdel-'))
  pm = new ProfilesManager(dir)
  const app = express()
  app.use(express.json())
  app.use('/api/profiles', profilesModule(pm, { savedListsDir: path.join(dir, 'cache', 'vod') }))
  await new Promise((r) => { server = app.listen(0, r) })
  base = `http://127.0.0.1:${server.address().port}/api/profiles`
})
afterEach(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

const savedFor = (portal, mac) => {
  const s = new VodListStore(path.join(dir, 'cache', 'vod'), VodListStore.normalizePortal(portal), mac)
  s.save('live', 'channels', [{ uniqueId: '1' }])
  return s.dir
}

describe('DELETE /api/profiles/:id', () => {
  it('deletes the connection\'s saved lists', async () => {
    const p = pm.create({ portal: 'http://tv.example.com', mac: '00:1a:79:00:00:01' })
    const folder = savedFor('http://tv.example.com/c/', '00:1A:79:00:00:01')
    expect(fs.existsSync(folder)).toBe(true)
    await fetch(`${base}/${p.id}`, { method: 'DELETE' })
    expect(fs.existsSync(folder)).toBe(false)
  })

  it('keeps them while another connection has the same portal and MAC', async () => {
    const a = pm.create({ portal: 'http://tv.example.com/c/', mac: '00:1A:79:00:00:01', name: 'A' })
    pm.create({ portal: 'http://tv.example.com', mac: '00:1a:79:00:00:01', name: 'B' })
    const folder = savedFor('http://tv.example.com/c/', '00:1A:79:00:00:01')
    await fetch(`${base}/${a.id}`, { method: 'DELETE' })
    expect(fs.existsSync(folder)).toBe(true)
  })
})

describe('DELETE /api/profiles/:id — the connection in use (review)', () => {
  it('keeps the saved lists the server is reading', async () => {
    const folder = savedFor('http://tv.example.com/c/', '00:1A:79:00:00:01')
    const app = express()
    app.use(express.json())
    app.use('/api/profiles', profilesModule(pm, { savedListsDir: path.join(dir, 'cache', 'vod'), inUse: (f) => path.resolve(f) === path.resolve(folder) }))
    const s = await new Promise((r) => { const x = app.listen(0, () => r(x)) })
    const p = pm.create({ portal: 'http://tv.example.com', mac: '00:1a:79:00:00:01' })
    await fetch(`http://127.0.0.1:${s.address().port}/api/profiles/${p.id}`, { method: 'DELETE' })
    s.closeAllConnections(); s.close()
    expect(fs.existsSync(folder)).toBe(true)
  })
})

describe('DELETE /api/profiles/:id — tells the server which connection went', () => {
  it('calls onDeleted with the deleted profile', async () => {
    const seen = []
    const app = express()
    app.use(express.json())
    app.use('/api/profiles', profilesModule(pm, { onDeleted: (gone) => seen.push(gone.id) }))
    const s = await new Promise((r) => { const x = app.listen(0, () => r(x)) })
    const p = pm.create({ portal: 'http://other.example.com', mac: '00:1a:79:00:00:09' })
    await fetch(`http://127.0.0.1:${s.address().port}/api/profiles/${p.id}`, { method: 'DELETE' })
    s.closeAllConnections(); s.close()
    expect(seen).toEqual([p.id])
  })

  it('still deletes when the hook throws', async () => {
    const app = express()
    app.use(express.json())
    app.use('/api/profiles', profilesModule(pm, { onDeleted: () => { throw new Error('boom') } }))
    const s = await new Promise((r) => { const x = app.listen(0, () => r(x)) })
    const p = pm.create({ portal: 'http://third.example.com', mac: '00:1a:79:00:00:08' })
    const res = await fetch(`http://127.0.0.1:${s.address().port}/api/profiles/${p.id}`, { method: 'DELETE' })
    s.closeAllConnections(); s.close()
    expect(res.status).toBe(200)
    expect(pm.get(p.id)).toBeFalsy()
  })
})
