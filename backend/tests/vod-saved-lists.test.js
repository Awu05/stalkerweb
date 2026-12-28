import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import VodManager from '../stalker/VodManager.js'

const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')

const HOUR = 60 * 60 * 1000
let dir, store, calls

// A portal whose category has these pages (2 titles a page); a page given as
// an Error fails.
function portal(pages) {
  calls = []
  const total = Object.values(pages).reduce((n, p) => n + (Array.isArray(p) ? p.length : 2), 0)
  return {
    _stalkerCall: async (q) => {
      calls.push(q.p)
      const page = pages[q.p]
      if (page instanceof Error) throw page
      return { js: { total_items: total, max_page_items: 2, data: (page ?? []).map((id) => ({ id, name: id })) } }
    },
  }
}
const ids = (items) => items.map((i) => i.id)
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vodsaved-'))
  store = new VodListStore(dir, 'http://tv.example.com/c/', '00:1A:79:00:00:01')
})
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

// A category's saved list answers at once; past 24 h it's read again behind
// it, and only a complete read replaces it.
describe('VodManager with saved lists', () => {
  it('serves a saved list without asking the portal', async () => {
    store.save('series', '10', [{ id: 'a' }], Date.now())
    const vm = new VodManager(portal({ 1: ['x', 'y'] }), { pageGapMs: 0, store })
    expect(ids(await vm.getAllItems('series', '10'))).toEqual(['a'])
    expect(calls).toEqual([])
  })

  it('a saved list over 24 h is served, then replaced when the re-read completes', async () => {
    const now = Date.now()
    store.save('series', '10', [{ id: 'old' }], now - 25 * HOUR)
    const vm = new VodManager(portal({ 1: ['new'] }), { pageGapMs: 0, store, now: () => now })
    expect(ids(await vm.getAllItems('series', '10'))).toEqual(['old'])
    await settle()
    expect(ids(store.get('series', '10').items)).toEqual(['new'])
    expect(ids(await vm.getAllItems('series', '10'))).toEqual(['new'])
  })

  it('a re-read that fails part-way keeps the saved list', async () => {
    const now = Date.now()
    store.save('series', '10', [{ id: 'old' }], now - 25 * HOUR)
    const vm = new VodManager(portal({ 1: ['a', 'b'], 2: new Error('timeout') }), { pageGapMs: 0, store, now: () => now })
    await vm.getAllItems('series', '10')
    await settle()
    expect(ids(store.get('series', '10').items)).toEqual(['old'])
  })

  it('an incomplete read is not saved', async () => {
    const vm = new VodManager(portal({ 1: ['a', 'b'], 2: new Error('timeout') }), { pageGapMs: 0, store })
    await vm.getAllItems('series', '10')
    expect(store.get('series', '10')).toBeNull()
  })

  it('a complete read is saved', async () => {
    const vm = new VodManager(portal({ 1: ['a', 'b'], 2: ['c'] }), { pageGapMs: 0, store })
    await vm.getAllItems('series', '10')
    expect(ids(store.get('series', '10').items)).toEqual(['a', 'b', 'c'])
  })

  it('peekListing finds a saved list', () => {
    store.save('series', '10', [{ id: 'a' }], Date.now())
    const vm = new VodManager(portal({}), { pageGapMs: 0, store })
    expect(vm.peekListing('series', '10')).toEqual({ items: [{ id: 'a' }], complete: true })
  })

  it('refreshListing reads from the portal even when saved and fresh, once for two callers', async () => {
    store.save('series', '10', [{ id: 'old' }], Date.now())
    const vm = new VodManager(portal({ 1: ['new'] }), { pageGapMs: 0, store })
    const [a, b] = await Promise.all([vm.refreshListing('series', '10'), vm.refreshListing('series', '10')])
    expect(ids(a.items)).toEqual(['new'])
    expect(b).toBe(a)
    expect(calls).toEqual(['1'])
    expect(ids(store.get('series', '10').items)).toEqual(['new'])
  })

  // Review: opening "All" with old saved lists must not read the portal all at once.
  it('stale saved lists are read again one category at a time', async () => {
    const now = Date.now()
    for (const id of ['1', '2', '3']) store.save('series', id, [{ id: 'old' + id }], now - 25 * HOUR)
    let inFlight = 0
    let most = 0
    const client = {
      _stalkerCall: async (q) => {
        inFlight++
        most = Math.max(most, inFlight)
        await new Promise((r) => setTimeout(r, 5))
        inFlight--
        return { js: { total_items: 1, max_page_items: 2, data: [{ id: 'new' + q.category, name: 'x' }] } }
      },
    }
    const vm = new VodManager(client, { pageGapMs: 0, store, now: () => now })
    await Promise.all(['1', '2', '3'].map((id) => vm.getAllItems('series', id)))
    await vi.waitFor(() => {
      for (const id of ['1', '2', '3']) expect(ids(store.get('series', id).items)).toEqual(['new' + id])
    }, 3000)
    expect(most).toBe(1)
  })

  // Review: a portal hiccup ("0 titles") mustn't empty a category for a day.
  it('an empty read does not replace a saved list', async () => {
    const now = Date.now()
    store.save('series', '10', [{ id: 'old' }], now - 25 * HOUR)
    const vm = new VodManager(portal({}), { pageGapMs: 0, store, now: () => now })
    await vm.refreshListing('series', '10')
    expect(ids(store.get('series', '10').items)).toEqual(['old'])
  })

  it('reports re-reads to the tracker: a failed or empty one as failed, a good one as done', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    store.save('series', '10', [{ id: 'old' }], Date.now())
    const failing = new VodManager(portal({ 1: ['a', 'b'], 2: new Error('timeout') }), { pageGapMs: 0, store, tracker })
    await failing.refreshListing('series', '10')
    expect(tracker.snapshot().lastError).toMatchObject({ key: 'series:10' })
    const empty = new VodManager(portal({}), { pageGapMs: 0, store, tracker })
    await empty.refreshListing('series', '10')
    expect(tracker.snapshot().lastError).toMatchObject({ key: 'series:10' })
    const good = new VodManager(portal({ 1: ['new'] }), { pageGapMs: 0, store, tracker })
    const read = good.refreshListing('series', '10')
    expect(tracker.isRunning('series:10')).toBe(true)
    await read
    expect(tracker.snapshot()).toEqual({ running: [], lastError: null })
  })

  it('a thrown re-read is reported with its reason', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    const vm = new VodManager(portal({ 1: new Error('portal timeout') }), { pageGapMs: 0, store, tracker })
    await vm.refreshListing('series', '10').catch(() => {})
    expect(tracker.snapshot().lastError).toMatchObject({ key: 'series:10', message: 'portal timeout' })
  })

  it('knows its store', () => {
    expect(new VodManager(portal({}), { store }).store).toBe(store)
  })
})

// Review (deep): an old saved list says "Updating…" from the first answer, and
// a dropped connection's queued re-reads stop.
describe('VodManager background re-reads (review)', () => {
  it('a stale saved list counts as being read again as soon as it is served', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    const now = Date.now()
    store.save('vod', '5', [{ id: 'old' }], now - 25 * HOUR)
    const vm = new VodManager(portal({ 1: ['new'] }), { pageGapMs: 0, store, tracker, now: () => now })
    vm.peekListing('vod', '5')
    expect(tracker.isRunning('vod:5')).toBe(true)
    await settle()
    expect(tracker.isRunning('vod:5')).toBe(false)
  })

  it('after dispose, queued re-reads do not ask the portal, and are not left running', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    const now = Date.now()
    for (const id of ['1', '2']) store.save('vod', id, [{ id: 'old' }], now - 25 * HOUR)
    const vm = new VodManager(portal({ 1: ['new'] }), { pageGapMs: 0, store, tracker, now: () => now })
    vm.dispose()
    vm.peekListing('vod', '1')
    vm.peekListing('vod', '2')
    await settle()
    expect(calls).toEqual([])
    expect(tracker.snapshot()).toEqual({ running: [], lastError: null })
  })
})

describe('VodManager failure reasons (retry failed)', () => {
  it('a part-way read reports the portal\'s reason, so a rate limit is recognised', async () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    const tracker = new RefreshTracker()
    const vm = new VodManager(portal({ 1: ['a', 'b'], 2: new Error('Portal rate-limited this request (HTTP 429).') }), { pageGapMs: 0, store, tracker })
    await vm.refreshListing('series', '10')
    expect(tracker.snapshot().lastError.message).toBe('Portal rate-limited this request (HTTP 429).')
  })
})
