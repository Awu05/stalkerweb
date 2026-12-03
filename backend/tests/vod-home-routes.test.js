import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import ViewersManager from '../viewers/ViewersManager.js'
import { createViewerContext } from '../lib/viewerContext.js'
import { installViewerFilters } from '../lib/viewerFilters.js'
import WatchStore from '../viewers/WatchStore.js'
import VodManager from '../stalker/VodManager.js'
import { VodListStore } from '../vod/VodListStore.js'
import vodHomeRoutes from '../routes/vodHome.js'
import vodModule from '../routes/vod.js'
import logosModule from '../routes/logos.js'

describe('VOD Home routes', () => {
  let server, base, dir, viewers, watchStore, store, appState, tmdbChecked, getLogoPath, tmdb, anilist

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
    tmdb = {
      configured: () => false,
      lists: async () => null,
      check: async () => { tmdbChecked++; return { ok: false, error: 'No TMDB key set.' } },
    }

    anilist = { lists: async () => null, ratingLists: () => null }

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
    app.use('/api/vod/home', vodHomeRoutes(appState, { watchStore, tmdb, anilist }))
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
    expect(ids).toContain('trendingAnime')   // AniList needs no key
    expect(ids).not.toContain('trendingKdrama')
    expect(ids).not.toContain('recentlyWatched')
    expect(ids).toHaveLength(7)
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

  it('details: none without a TMDB key, else one call and similar titles from the catalogue', async () => {
    expect((await call('GET', '/api/vod/home/details/movie/1')).body).toEqual({ configured: false, details: null, similar: [] })
    expect((await call('GET', '/api/vod/home/details/book/1')).status).toBe(400)
    const calls = []
    Object.assign(tmdb, {
      configured: () => true,
      ratingLists: () => null,
      details: async (q) => { calls.push(q); return { tmdbId: 9, kind: 'movie', title: 'Heat', rating: 7.9, cast: [], similar: [{ title: 'Up', originalTitle: 'Up', year: 2009 }, { title: 'Heat', originalTitle: 'Heat', year: 1995 }, { title: 'Nope', originalTitle: 'Nope', year: 2001 }] } },
    })
    try {
      const r = await call('GET', '/api/vod/home/details/movie/1')
      expect(calls).toEqual([{ kind: 'movie', name: 'Heat', year: 1995, tmdbId: null }])
      expect(r.body.details).toMatchObject({ tmdbId: 9, rating: 7.9 })
      expect(r.body.details.similar).toBeUndefined()
      expect(r.body.similar.map((i) => i.id)).toEqual(['2'])
      expect((await call('GET', '/api/vod/home/details/movie/zzz')).status).toBe(404)
    } finally {
      Object.assign(tmdb, { configured: () => false })
      delete tmdb.details
    }
  })

  it('details: an anime TMDB does not have comes from AniList, with no TMDB key needed', async () => {
    store.save('vod', '7', [
      { id: 'an1', name: 'Frieren', year: '2023', rating: 3, isSeries: false, episodes: [], genres: ['Anime'], screenshotUri: '/p/a1.png' },
      { id: 'an2', name: 'Sequel Anime', year: '2024', rating: 3, isSeries: false, episodes: [], genres: ['Anime'], screenshotUri: '/p/a2.png' },
    ], 1, 'ANIME')
    const asked = []
    anilist.details = async (q) => { asked.push(q); return { source: 'anilist', title: 'Frieren', rating: 9.1, cast: [], similar: [{ title: 'Sequel Anime', originalTitle: '', year: 2024 }] } }
    try {
      // Heat is no anime and there is no TMDB key: nothing to ask.
      expect((await call('GET', '/api/vod/home/details/movie/1')).body.details).toBeNull()
      expect(asked).toEqual([])
      const r = await call('GET', '/api/vod/home/details/movie/an1')
      expect(asked).toEqual([{ kind: 'movie', name: 'Frieren', year: 2023 }])
      expect(r.body.details).toMatchObject({ source: 'anilist', rating: 9.1 })
      expect(r.body.similar.map((i) => i.id)).toEqual(['an2'])
    } finally {
      delete anilist.details
    }
  })

  it('details: with both sources, an anime goes to AniList first and to TMDB only when AniList has nothing', async () => {
    store.save('vod', '7', [
      { id: 'an1', name: 'Frieren', year: '2023', rating: 3, isSeries: false, episodes: [], genres: ['Anime'], screenshotUri: '/p/a1.png' },
    ], 1, 'ANIME')
    const asked = []
    Object.assign(tmdb, { configured: () => true, ratingLists: () => null, details: async () => { asked.push('tmdb'); return { tmdbId: 1, title: 'Frieren', rating: 8.8, cast: [], similar: [] } } })
    let aniAnswer = { source: 'anilist', title: 'Frieren', rating: 9.1, cast: [], similar: [] }
    anilist.details = async () => { asked.push('anilist'); return aniAnswer }
    try {
      expect((await call('GET', '/api/vod/home/details/movie/an1')).body.details).toMatchObject({ source: 'anilist', rating: 9.1 })
      expect(asked).toEqual(['anilist'])
      aniAnswer = null
      asked.length = 0
      expect((await call('GET', '/api/vod/home/details/movie/an1')).body.details).toMatchObject({ tmdbId: 1 })
      expect(asked).toEqual(['anilist', 'tmdb'])
      // A title that isn't an anime never asks AniList.
      asked.length = 0
      await call('GET', '/api/vod/home/details/movie/1')
      expect(asked).toEqual(['tmdb'])
    } finally {
      Object.assign(tmdb, { configured: () => false })
      delete tmdb.details
      delete tmdb.ratingLists
      delete anilist.details
    }
  })

  it('tmdb status', async () => {
    const r = await call('GET', '/api/vod/home/tmdb')
    expect(r.body).toEqual({ configured: false, ok: false })
    expect(tmdbChecked).toBe(0)
  })

  it('serves matches past the preview and preserves viewer filters on every page', async () => {
    const titles = Array.from({ length: 43 }, (_, i) => ({ id: `page-${i}`, name: `Paged Title ${i}`, rating: 9 }))
    store.save('vod', '7', titles, 1, 'PAGED')
    try {
      const row = '/api/vod/home/rows/topRated'
      const { body: preview } = await call('GET', row)
      const { body: first } = await call('GET', `${row}?page=1`)
      const { body: second } = await call('GET', `${row}?page=2&cursor=${first.cursor}`)
      expect(first.items).toEqual(preview.items)
      expect(first.nextPage).toBe(2)
      expect(second.items.slice(0, 3).map((item) => item.id)).toEqual(['page-40', 'page-41', 'page-42'])
      expect(second.nextPage).toBeNull()

      store.save('vod', '7', titles.slice(1), 2)
      const { body: refreshed } = await call('GET', `${row}?page=2&cursor=${first.cursor}`)
      expect(refreshed).toMatchObject({ restarted: true, nextPage: 2 })
      expect(refreshed.items[0].id).toBe('page-1')
      expect(refreshed.items.at(-1).id).toBe('page-40')
      const { body: lastPage } = await call('GET', `${row}?page=2&cursor=${refreshed.cursor}`)
      expect(lastPage).toMatchObject({ restarted: false, nextPage: null })
      expect(lastPage.items[0].id).toBe('page-41')

      const viewer = viewers.create({ name: 'Paged Filter' })
      viewers.setFilters(viewer.id, { disabledVodCategories: ['PAGED'] })
      expect((await call('GET', `${row}?page=2`, null, viewer.id)).body.items).toEqual([])
      expect((await call('GET', `${row}?page=0`)).status).toBe(400)
    } finally {
      store.save('vod', '7', [])
    }
  })

  it('applies catalog visibility to both saved and completed titles without removing bookmarks', async () => {
    const viewer = viewers.create({ name: 'Saved Filters' })
    const saved = '/api/vod/watch/list'
    await call('PUT', saved, { id: '1', name: 'Heat' }, viewer.id)
    await call('PUT', saved, { id: '4', name: 'Cartoon Special' }, viewer.id)
    const watch = () => call('GET', '/api/vod/watch', null, viewer.id)
    viewers.setFilters(viewer.id, { disabledVodCategories: ['KIDS'] })
    expect((await watch()).body.list.map((item) => item.id)).toEqual(['1'])
    const action = await call('PUT', `${saved}/4/completed`, { completed: true }, viewer.id)
    expect(action.body.list.map((item) => item.id)).toEqual(['1'])
    viewers.setFilters(viewer.id, { disabledVodCategories: [] })
    const visible = (await watch()).body.list
    expect(visible.find((item) => item.id === '4').completedAt).toEqual(expect.any(Number))
  })

  it('serves a synthetic season for an inline episode listing', async () => {
    const priorManager = appState.vodManager
    store.save('series', '5', [{ id: '8', name: 'Inline Show', isSeries: true, episodes: ['5', '2', 2, null] }], 1, 'SERIES')
    const request = vi.fn(async () => ({ js: { data: [] } }))
    appState.vodManager = new VodManager({ _stalkerCall: request }, { store })
    appState.sessionManager = { isAuthenticated: () => true }
    try {
      const { body } = await call('GET', '/api/vod/seasons/8')
      expect(body.seasons).toMatchObject([{ id: 'inline', seasonNumber: '1' }])
      const { body: listing } = await call('GET', '/api/vod/episodes/8/inline')
      expect(listing.episodes.map(({ episodeId, seriesNumber }) => [episodeId, seriesNumber])).toEqual([['2', '2'], ['5', '5']])
      expect(request).toHaveBeenCalledTimes(1)
    } finally {
      appState.vodManager = priorManager
      delete appState.sessionManager
      store.save('series', '5', [])
    }
  })
})
