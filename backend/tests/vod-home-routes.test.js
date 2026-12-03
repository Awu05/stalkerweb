import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import ViewersManager from '../viewers/ViewersManager.js'
import { createViewerContext } from '../lib/viewerContext.js'
import { installViewerFilters } from '../lib/viewerFilters.js'
import WatchStore from '../viewers/WatchStore.js'
import { VodListStore } from '../vod/VodListStore.js'
import vodHomeRoutes from '../routes/vodHome.js'
import vodModule from '../routes/vod.js'
import logosModule from '../routes/logos.js'

describe('VOD Home routes', () => {
  let server, base, dir, viewers, watchStore, store, appState, tmdbChecked, getLogoPath

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-vod-home-routes-'))
    viewers = new ViewersManager(dir)
    viewers.ensureInitialized({})
    const context = createViewerContext(viewers)

    watchStore = new WatchStore(dir)
    store = new VodListStore(path.join(dir, 'cache', 'vod'), 'http://tv.example.com/c/', 'AA')
    store.setBasePath('http://tv.example.com/stalker_portal/')
    store.save('vod', '5', [
      { id: '1', name: 'Heat', year: '1995', rating: 8.1, added: '2026-01-02 10:00:00', isSeries: false, episodes: [], genres: [], screenshotUri: '/p/1.png' },
      { id: '2', name: 'Up', year: '2009', rating: 8.2, added: '2026-03-01 00:00:00', isSeries: false, episodes: [], genres: [], screenshotUri: '/p/2.png' },
      { id: '3', name: 'Low Rated', year: '2020', rating: 5, added: '2026-02-01 00:00:00', isSeries: false, episodes: [], genres: [], screenshotUri: '/p/3.png' },
    ], 1, 'MOVIES')
    store.save('vod', '6', [
      { id: '4', name: 'Cartoon Special', year: '2024', rating: 6, added: '2026-04-01 00:00:00', isSeries: false, episodes: [], genres: [], screenshotUri: '/p/4.png' },
    ], 1, 'KIDS')

    // A TMDB key is not set in these tests: the three Trending rows are not offered.
    tmdbChecked = 0
    const tmdb = {
      configured: () => false,
      lists: async () => null,
      check: async () => { tmdbChecked++; return { ok: false, error: 'No TMDB key set.' } },
    }

    appState = {
      asleep: false,
      vodManager: { store },
      client: { getBasePath: () => 'http://tv.example.com/stalker_portal/' },
      vodRefresher: { lastStore: store },
      ensureSession: vi.fn(),
    }
    installViewerFilters(appState, { viewers, context })

    const app = express()
    app.use(express.json())
    app.use(context.middleware)
    app.use('/api/vod/home', vodHomeRoutes(appState, { watchStore, tmdb }))
    app.use('/api/vod', vodModule(appState, { downloadDir: dir }, { watchStore }))
    getLogoPath = vi.fn(async () => null)
    app.use('/api/logos', logosModule({ getLogoPath }, appState))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}`
  })
  afterAll(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  const call = async (method, p, body, viewer) => {
    const headers = { 'Content-Type': 'application/json', ...(viewer ? { 'X-Viewer': viewer } : {}) }
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }

  it('lists the viewer\'s rows in their order, off ones and TMDB rows without a key left out', async () => {
    const v = viewers.getDefault()
    viewers.setFilters(v.id, { homeRows: [{ id: 'topRated', on: true }, { id: 'continue', on: false }] })
    const r = await call('GET', '/api/vod/home', null, v.id)
    expect(r.status).toBe(200)
    expect(r.body.rows[0]).toEqual({ id: 'topRated', title: 'Top Rated' })
    const ids = r.body.rows.map((row) => row.id)
    expect(ids).not.toContain('continue')
    expect(ids).not.toContain('trendingMovies')
    expect(ids).not.toContain('trendingSeries')
    expect(ids).not.toContain('trendingAnime')
    expect(ids).not.toContain('recentlyWatched')
    expect(ids).toHaveLength(6)
  })

  it('a row\'s items', async () => {
    const r = await call('GET', '/api/vod/home/rows/topRated', null, viewers.getDefault().id)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ id: 'topRated', title: 'Top Rated' })
    expect(r.body.items.map((item) => item.id)).toEqual(['2', '1'])
  })

  it('an unknown row is a 404', async () => {
    const r = await call('GET', '/api/vod/home/rows/nope')
    expect(r.status).toBe(404)
    expect(r.body).toEqual({ error: 'No such row.' })
  })

  it('home answers while asleep', async () => {
    const vodManager = appState.vodManager
    const client = appState.client
    const viewer = viewers.getDefault().id
    await call('PUT', '/api/vod/watch/list', { id: '1', name: 'Heat' }, viewer)
    appState.vodManager = null
    appState.client = null
    appState.asleep = true
    appState.sleepingVodStore = store
    try {
      const r = await call('GET', '/api/vod/home/rows/recentlyAdded', null, viewers.getDefault().id)
      expect(r.status).toBe(200)
      expect(r.body.items.length).toBe(4)
      for (const item of r.body.items) expect(item.screenshotUrl).toMatch(/^\/api\/logos\/render\?url=/)
      const shelf = await call('GET', '/api/vod/home/rows/mylist', null, viewer)
      expect(shelf.body.items.map(item => item.name)).toEqual(['Heat'])
      const full = await call('GET', '/api/vod/watch', null, viewer)
      expect(full.body.list.map(entry => entry.item.name)).toEqual(['Heat'])
      await call('PUT', '/api/vod/watch/list/1/completed', { completed: true }, viewer)
      expect(watchStore.get(viewer, store.basePath()).list[0].completedAt).toEqual(expect.any(Number))
      const poster = await fetch(base + r.body.items[0].screenshotUrl)
      expect(poster.status).toBe(404)
      expect(poster.headers.get('cache-control')).toBe('no-store')
      expect(getLogoPath).toHaveBeenCalledWith(expect.any(String), {}, { cacheOnly: true })
      expect(appState.ensureSession).not.toHaveBeenCalled()
    } finally {
      appState.vodManager = vodManager
      appState.client = client
      appState.asleep = false
    }
  })

  it('search respects the viewer\'s filters', async () => {
    const v = viewers.create({ name: 'Filtered' })
    viewers.setFilters(v.id, { disabledVodCategories: ['KIDS'] })
    expect((await call('GET', '/api/vod/home/search?q=cartoon', null, v.id)).body.items).toEqual([])
    const shown = await call('GET', '/api/vod/home/search?q=heat', null, v.id)
    expect(shown.body.items.map((item) => item.name)).toEqual(['Heat'])
    expect((await call('GET', '/api/vod/home/search?q=h', null, v.id)).body.items).toEqual([])
  })

  it('tmdb status', async () => {
    const r = await call('GET', '/api/vod/home/tmdb')
    expect(r.body).toEqual({ configured: false, ok: false })
    expect(tmdbChecked).toBe(0)
  })
})
