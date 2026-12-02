import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import ChannelManager from '../stalker/ChannelManager.js'

const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')

const HOUR = 60 * 60 * 1000
let dir, store, calls

// A portal with these channels over pages of 2 (page 2 can fail); get_all_channels gives nothing,
// so every page is read.
function portal(names, { failPage = null, genres = [{ id: '1', title: 'news' }] } = {}) {
  calls = 0
  const rows = names.map((name, i) => ({ id: String(100 + i), name, number: i + 1, tv_genre_id: '1', cmd: `ffrt http://localhost/ch/${100 + i}` }))
  return {
    getBasePath: () => 'http://tv.example.com/stalker_portal/',
    itvGetGenres: async () => { calls++; return { js: genres } },
    itvGetAllChannels: async () => { calls++; return { js: { data: [] } } },
    itvGetOrderedList: async (_genre, p) => {
      calls++
      if (p === failPage) throw new Error('portal timeout')
      return { js: { total_items: rows.length, max_page_items: 2, data: rows.slice((p - 1) * 2, p * 2) } }
    },
  }
}
const names = (list) => list.map((c) => c.name)
const settle = () => new Promise((r) => setTimeout(r, 30))
const saved = (list) => list.map((name, i) => ({ uniqueId: String(100 + i), name, genreId: '1' }))

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chsaved-'))
  store = new VodListStore(dir, 'http://tv.example.com/c/', '00:1A:79:00:00:01')
})
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

// The channel list answers at once on connect or wake; a reload is built on
// the side and swapped in only when complete.
describe('ChannelManager with a saved list', () => {
  it('serves a saved channel list at once', async () => {
    store.save('live', 'channels', saved(['BBC One', 'CNN']), Date.now())
    store.save('live', 'groups', [{ id: '1', name: 'News' }], Date.now())
    const cm = new ChannelManager(portal(['X']), null, { store })
    expect(names(await cm.loadChannels())).toEqual(['BBC One', 'CNN'])
    expect(calls).toBe(0)
    expect(cm.getGroups()).toEqual([{ id: '1', name: 'News' }])
    expect(cm.getProgress().loading).toBe(false)
    expect(cm.getChannel?.('101')?.name ?? cm.getChannels().find((c) => c.uniqueId === '101').name).toBe('CNN')
  })

  it('a complete load is saved', async () => {
    const cm = new ChannelManager(portal(['A', 'B', 'C']), null, { store })
    await cm.loadChannels()
    expect(names(store.get('live', 'channels').items)).toEqual(['A', 'B', 'C'])
    expect(store.get('live', 'groups').items.map((g) => g.name)).toEqual(['News'])
  })

  it('a stale saved list is swapped for a complete reload', async () => {
    const now = Date.now()
    store.save('live', 'channels', saved(['Old']), now - 25 * HOUR)
    const cm = new ChannelManager(portal(['A', 'B', 'C']), null, { store, now: () => now })
    expect(names(await cm.loadChannels())).toEqual(['Old'])
    await settle()
    expect(names(cm.getChannels())).toEqual(['A', 'B', 'C'])
    expect(names(store.get('live', 'channels').items)).toEqual(['A', 'B', 'C'])
  })

  it('a reload with a failed page keeps the saved list', async () => {
    store.save('live', 'channels', saved(['Old']), Date.now())
    const cm = new ChannelManager(portal(['A', 'B', 'C'], { failPage: 2 }), null, { store, retryBackoffMs: 0 })
    await cm.loadChannels()
    await cm.refreshChannels()
    expect(names(cm.getChannels())).toEqual(['Old'])
    expect(names(store.get('live', 'channels').items)).toEqual(['Old'])
  })

  it('an empty reload keeps the saved list', async () => {
    store.save('live', 'channels', saved(['Old']), Date.now())
    const cm = new ChannelManager(portal([]), null, { store })
    await cm.loadChannels()
    await cm.refreshChannels()
    expect(names(cm.getChannels())).toEqual(['Old'])
  })

  it('during a reload the old channels stay listed', async () => {
    store.save('live', 'channels', saved(['Old']), Date.now())
    let release
    const slow = portal(['A', 'B', 'C'])
    const ordered = slow.itvGetOrderedList
    slow.itvGetOrderedList = async (g, p) => { await new Promise((r) => { release = r }); return ordered(g, p) }
    const cm = new ChannelManager(slow, null, { store })
    await cm.loadChannels()
    const reload = cm.refreshChannels()
    await settle()
    expect(names(cm.getChannels())).toEqual(['Old'])
    expect(cm.getProgress().loading).toBe(false)
    release(); await settle(); release(); await settle()
    await reload
    expect(names(cm.getChannels())).toEqual(['A', 'B', 'C'])
  })

  it('reports channel reloads to the tracker', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    store.save('live', 'channels', saved(['Old']), Date.now())
    const failing = new ChannelManager(portal(['A', 'B', 'C'], { failPage: 2 }), null, { store, tracker, retryBackoffMs: 0 })
    await failing.loadChannels()
    await failing.refreshChannels()
    expect(tracker.snapshot().lastError).toMatchObject({ key: 'live' })
    const good = new ChannelManager(portal(['A']), null, { store, tracker })
    const reload = good.refreshChannels()
    expect(tracker.isRunning('live')).toBe(true)
    await reload
    expect(tracker.snapshot()).toEqual({ running: [], lastError: null })
  })

  it('progress says when the list is being read again', async () => {
    store.save('live', 'channels', saved(['Old']), Date.now())
    let release
    const slow = portal(['A'])
    const ordered = slow.itvGetOrderedList
    slow.itvGetOrderedList = async (g, p) => { await new Promise((r) => { release = r }); return ordered(g, p) }
    const cm = new ChannelManager(slow, null, { store })
    await cm.loadChannels()
    const reload = cm.refreshChannels()
    await settle()
    expect(cm.getProgress().refreshing).toBe(true)
    release()
    await reload
    expect(cm.getProgress().refreshing).toBe(false)
  })

  it('one reload at a time', async () => {
    const cm = new ChannelManager(portal(['A']), null, { store })
    const [a, b] = [cm.refreshChannels(), cm.refreshChannels()]
    expect(a).toBe(b)
    await a
  })
})

describe('ChannelManager refresh during the first load (review)', () => {
  it('a refresh while the first load runs joins it instead of loading twice', async () => {
    const cm = new ChannelManager(portal(['A', 'B', 'C']), null, { store })
    const first = cm.loadChannels()
    const again = cm.refreshChannels()
    await Promise.all([first, again])
    expect(calls).toBe(4)   // genres, get_all_channels, pages 1 and 2 — once
  })
})

describe('ChannelManager failures carry the portal\'s reason (review)', () => {
  it('a part-way reload names why its pages failed, so a rate limit is recognised', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    store.save('live', 'channels', saved(['Old']), Date.now())
    const p = portal(['A', 'B', 'C'])
    const ordered = p.itvGetOrderedList
    p.itvGetOrderedList = async (g, n) => { if (n === 2) throw new Error('Portal rate-limited this request (HTTP 429).'); return ordered(g, n) }
    const cm = new ChannelManager(p, null, { store, tracker, retryBackoffMs: 0 })
    await cm.loadChannels()
    await cm.refreshChannels()
    expect(tracker.failure('live').message).toMatch(/some pages failed: .*429/)
    expect(tracker.rateLimited('live')).toBe(true)
  })

  it('a complete first load clears an earlier failure of the channel list', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    tracker.failed('live', 'HTTP 429')
    const cm = new ChannelManager(portal(['A', 'B', 'C']), null, { store, tracker })
    await cm.loadChannels()
    expect(tracker.failures()).toEqual([])
  })
})
