import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import settingsModule from '../routes/settings.js'
import ViewersManager from '../viewers/ViewersManager.js'
import { createViewerContext } from '../lib/viewerContext.js'

describe('subtitle settings', () => {
  let server, base, dir, admin, guest
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-sub-settings-'))
    const app = express()
    app.use(express.json())
    const viewers = new ViewersManager(dir)
    viewers.ensureInitialized({})
    admin = viewers.getDefault().id
    guest = viewers.create({ name: 'Guest' }).id
    app.use(createViewerContext(viewers).middleware)
    app.use('/api/settings', settingsModule({ dataDir: dir, downloadDir: dir }, { viewers }))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/settings`
  })
  afterAll(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  const post = (body, viewer) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(viewer ? { 'X-Viewer': viewer } : {}) }, body: JSON.stringify(body) })
  const get = async () => (await fetch(base)).json()

  it('never sends a saved key or password back — only that one is saved, and its last characters', async () => {
    await post({ subtitle_provider: 'wyzie', wyzie_api_key: ' wyz-secret-1234 ', opensubtitles_api_key: 'os-secret-abcd', opensubtitles_password: 'pw' })
    const s = await get()
    expect(s).toMatchObject({ subtitle_provider: 'wyzie', wyzie_key_hint: '…1234', opensubtitles_key_hint: '…abcd', opensubtitles_password_set: true })
    expect(JSON.stringify(s)).not.toMatch(/secret|"pw"/)
  })

  it('keeps a saved key when it is left blank, and removes it with null', async () => {
    await post({ wyzie_api_key: '' })
    expect((await get()).wyzie_key_hint).toBe('…1234')
    await post({ wyzie_api_key: null })
    expect((await get()).wyzie_key_hint).toBe('')
  })

  it('saves the TMDB key, never sends it back, and hints it', async () => {
    expect((await post({ tmdb_api_key: 'test' })).status).toBe(403)
    expect((await post({ tmdb_api_key: 'test' }, guest)).status).toBe(403)
    expect((await post({ tmdb_api_key: ' tmdb-secret-9876 ' }, admin)).status).toBe(200)
    const s = await get()
    expect(s.tmdb_key_hint).toBe('…9876')
    expect(JSON.stringify(s)).not.toMatch(/tmdb-secret/)
    await post({ tmdb_api_key: null }, admin)
    expect((await get()).tmdb_key_hint).toBe('')
  })
})

describe('Wyzie sources', () => {
  let server, base, dir
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-wyzie-sources-'))
    const app = express()
    app.use(express.json())
    app.use('/api/settings', settingsModule({ dataDir: dir, downloadDir: dir }))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/settings`
  })
  afterAll(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  it('searches charlie until others are picked, and keeps only the ones Wyzie has', async () => {
    expect((await (await fetch(base)).json()).wyzie_sources).toEqual(['charlie'])
    await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wyzie_sources: ['charlie', 'juliet', 'made-up'] }) })
    const s = await (await fetch(base)).json()
    expect(s.wyzie_sources).toEqual(['charlie', 'juliet'])
    expect(s.wyzie_sources_available.map((x) => x.id)).toContain('lima')
  })
})
