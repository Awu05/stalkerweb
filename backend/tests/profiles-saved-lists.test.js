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
