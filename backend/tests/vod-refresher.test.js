import { describe, it, expect, beforeEach } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { VodRefresher } = require('../vod/VodRefresher.js')

const HOUR = 60 * 60 * 1000
let clock, refreshed, appState, holds, failFor, store

// A connection whose Movies are categories 1 and 2 and Series category 10.
function connection() {
  return {
    getCategories: async (type) => (type === 'series' ? [{ id: '10', title: 'Reality' }] : [{ id: '1', title: 'Action' }, { id: '2', title: 'Drama' }]),
    refreshListing: async (type, id) => {
      refreshed.push(`${type}:${id}`)
      if (holds) await holds
      if (failFor === `${type}:${id}`) throw new Error('portal timeout')
      return { items: [], complete: true }
    },
    store,
  }
}

function makeStore() {
  let last = null
  return { lastFullRefreshAt: () => last, setLastFullRefreshAt: (t) => { last = t }, counts: () => ({ vod: 12340, series: 6921 }) }
}

beforeEach(() => {
  clock = 1_000_000_000_000
  refreshed = []
  holds = null
  failFor = null
  store = makeStore()
  appState = { asleep: false, wakes: 0, ensureSession: async () => { appState.wakes++; appState.asleep = false } }
  appState.vodManager = connection()
})

const refresher = () => new VodRefresher({ appState, now: () => clock })

// Every Movies and Series category read again each day while connected, or
// on Refresh now, one at a time; never two passes at once.
describe('VodRefresher', () => {
  it('runs when connected and a day has passed', async () => {
    const r = refresher()
    await r.tick()
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
    expect(r.status().lastRefreshAt).toBe(clock)
  })

  it('scheduled: runs once the set time has come round since the last pass, and not before', async () => {
    const r = refresher()
    r.setSchedule({ enabled: true, time: '03:00' })
    const at = (h) => new Date(2026, 5, 10, h, 0, 0).getTime()
    clock = at(10)
    store.setLastFullRefreshAt(at(2))      // last pass was before today's 03:00
    expect(r.status().nextAt).toBe(at(3))
    await r.tick()
    expect(refreshed.length).toBe(3)
    refreshed = []
    clock = at(12)
    expect(r.status().nextAt).toBe(new Date(2026, 5, 11, 3).getTime())
    await r.tick()                          // already ran since 03:00
    expect(refreshed).toEqual([])
    clock = new Date(2026, 5, 11, 3, 5, 0).getTime()   // the next 03:00 has passed
    await r.tick()
    expect(refreshed.length).toBe(3)
  })

  it('scheduled: wakes an asleep server for the pass', async () => {
    appState.asleep = true
    appState.vodManager = null
    appState.ensureSession = async () => { appState.wakes++; appState.asleep = false; appState.vodManager = connection() }
    const r = refresher()
    r.setSchedule({ enabled: true, time: '03:00' })
    clock = new Date(2026, 5, 10, 10, 0, 0).getTime()
    await r.tick()
    expect(appState.wakes).toBe(1)
    expect(refreshed.length).toBe(3)
  })

  it('disabled: never runs by itself', async () => {
    const r = refresher()
    store.setLastFullRefreshAt(clock - HOUR)
    r.setSchedule({ enabled: false, time: null })
    await r.tick()
    expect(refreshed).toEqual([])
    expect(r.status()).toMatchObject({ scheduleEnabled: false, nextAt: null })
  })

  it('does not run again within the day', async () => {
    const r = refresher()
    await r.tick()
    refreshed = []
    clock += HOUR
    await r.tick()
    expect(refreshed).toEqual([])
  })

  it('asleep: waits, then runs after the wake', async () => {
    appState.asleep = true
    const r = refresher()
    await r.tick()
    expect(refreshed).toEqual([])
    expect(appState.wakes).toBe(0)
    appState.asleep = false
    await r.tick()
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
  })

  it('not connected at all: nothing happens', async () => {
    appState.vodManager = null
    await refresher().tick()
    expect(refreshed).toEqual([])
  })

  it('refreshNow wakes an asleep server and refreshes', async () => {
    appState.asleep = true
    await refresher().refreshNow()
    expect(appState.wakes).toBe(1)
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
  })

  it('refreshNow while running does not start a second', async () => {
    let release
    holds = new Promise((r) => { release = r })
    const r = refresher()
    const first = r.refreshNow()
    const second = r.refreshNow()
    await new Promise((res) => setTimeout(res, 0))
    release()
    await Promise.all([first, second])
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
  })

  it('reports progress', async () => {
    let release
    holds = new Promise((r) => { release = r })
    const r = refresher()
    const pass = r.refreshNow()
    await new Promise((res) => setTimeout(res, 0))
    expect(r.status()).toMatchObject({ running: true, done: 0, total: 3 })
    release()
    await pass
    expect(r.status()).toEqual({ running: false, cancelling: false, done: 3, total: 3, lastRefreshAt: clock, scheduleEnabled: true, nextAt: clock + 24 * HOUR, saved: { movies: 12340, series: 6921, channels: 0 }, refreshing: { channels: false, categories: 0 }, lastError: null, failed: [], mode: 'refresh' })
  })

  // Review: asleep (the usual state) the card must still show what's saved.
  it('asleep, the status still shows the last connection\'s saved lists', async () => {
    const r = refresher()
    await r.refreshNow()
    appState.vodManager = null   // the idle timeout dropped the session
    appState.asleep = true
    expect(r.status()).toMatchObject({ lastRefreshAt: clock, saved: { movies: 12340, series: 6921 } })
  })

  it('a new connection does not inherit the last one\'s refresh time', async () => {
    const r = refresher()
    await r.refreshNow()
    store = makeStore()          // another portal: nothing refreshed yet
    appState.vodManager = connection()
    expect(r.status().lastRefreshAt).toBeNull()
  })

  it('a pass refreshes the channels first', async () => {
    appState.channelManager = { refreshChannels: async () => { refreshed.push('live') } }
    const r = refresher()
    await r.refreshNow()
    expect(refreshed).toEqual(['live', 'vod:1', 'vod:2', 'series:10'])
    expect(r.status()).toMatchObject({ done: 4, total: 4 })
  })

  it('counts saved channels for the card', async () => {
    store.counts = () => ({ vod: 12340, series: 6921, live: 3210 })
    expect(refresher().status().saved).toEqual({ movies: 12340, series: 6921, channels: 3210 })
  })

  it('says what is being read again, and the last failure by name', () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    appState.listRefresh = new RefreshTracker({ now: () => clock })
    appState.vodManager.categoryTitle = (key) => ({ 'series:10': 'Reality' })[key] ?? null
    appState.listRefresh.start('live')
    appState.listRefresh.start('vod:1')
    appState.listRefresh.start('series:10')
    appState.listRefresh.failed('series:10', 'portal timeout')
    const s = refresher().status()
    expect(s.refreshing).toEqual({ channels: true, categories: 1 })
    expect(s.lastError).toEqual({ at: clock, what: 'Series → Reality', message: 'portal timeout' })
  })

  it('names a failed channel list, and an unknown category by its id', () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    appState.listRefresh = new RefreshTracker({ now: () => clock })
    appState.listRefresh.failed('live', 'some pages failed')
    expect(refresher().status().lastError.what).toBe('Channels')
    appState.listRefresh.failed('vod:77', 'x')
    expect(refresher().status().lastError.what).toBe('Movies → category 77')
  })

  it('a category that fails is skipped', async () => {
    failFor = 'vod:2'
    const r = refresher()
    await r.refreshNow()
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
    expect(r.status().running).toBe(false)
  })
})

describe('VodRefresher passes (review)', () => {
  it('a pass where everything failed is not counted, and is tried again after an hour', async () => {
    appState.vodManager.refreshListing = async (type, id) => { refreshed.push(`${type}:${id}`); throw new Error('portal down') }
    const r = refresher()
    await r.tick()
    expect(r.status().lastRefreshAt).toBeNull()
    refreshed = []
    clock += 30 * 60 * 1000
    await r.tick()
    expect(refreshed).toEqual([])
    clock += 31 * 60 * 1000
    await r.tick()
    expect(refreshed.length).toBe(3)
  })

  it('keeps the session up while a pass runs', async () => {
    let touches = 0
    appState.touchActivity = () => { touches++ }
    await refresher().refreshNow()
    expect(touches).toBeGreaterThanOrEqual(3)
  })
})

// Minor review points: a portal keeping its shows in the movie section (no
// series section) — the card counts and names them as series.
describe('VodRefresher on a portal without a series section', () => {
  it('counts and names the show categories as series', async () => {
    const counts = { 'vod:1': 100, 'vod:2': 40 }
    store.countOf = (type, id) => counts[`${type}:${id}`] ?? 0
    store.counts = () => ({ vod: 140, series: 0, live: 7 })
    appState.vodManager.getCategories = async (type) => {
      if (type === 'series') throw new Error('no series section')
      return [{ id: '1', title: 'Action' }, { id: '2', title: 'TV SHOWS' }]
    }
    appState.vodManager.categoryTitle = (key) => ({ 'vod:1': 'Action', 'vod:2': 'TV SHOWS' })[key] ?? null
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    appState.listRefresh = new RefreshTracker({ now: () => clock })
    const r = refresher()
    await r.tick()
    appState.listRefresh.failed('vod:2', 'portal timeout')
    expect(r.status().saved).toEqual({ movies: 100, series: 40, channels: 7 })
    expect(r.status().lastError.what).toBe('Series → TV SHOWS')
  })
})

describe('VodRefresher retry failed, and the portal\'s rate limit', () => {
  const tracked = () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    appState.listRefresh = new RefreshTracker({ now: () => clock })
    // refreshListing reports to the tracker as the real VodManager does
    const plain = appState.vodManager.refreshListing
    appState.vodManager.refreshListing = async (type, id) => {
      try { await plain(type, id); appState.listRefresh.done(`${type}:${id}`) } catch (e) { appState.listRefresh.failed(`${type}:${id}`, e.message); throw e }
    }
  }

  it('retries only the lists that failed, and lists them for the card', async () => {
    tracked()
    appState.vodManager.categoryTitle = (key) => ({ 'series:10': 'Reality', 'vod:2': 'Drama' })[key] ?? null
    appState.listRefresh.failed('vod:2', 'HTTP 500')
    appState.listRefresh.failed('series:10', 'HTTP 500')
    const r = refresher()
    expect(r.status().failed).toEqual([{ what: 'Movies → Drama', message: 'HTTP 500' }, { what: 'Series → Reality', message: 'HTTP 500' }])
    await r.retryFailed()
    expect(refreshed).toEqual(['vod:2', 'series:10'])
    expect(r.status().failed).toEqual([])
    expect(r.status().lastRefreshAt).toBeNull()   // a retry isn't a full refresh
  })

  it('a throttled list is tried again after a pause; throttled twice, the rest of the pass slows down', async () => {
    tracked()
    const waits = []
    let throttle = { 'vod:1': 1, 'vod:2': 2 }   // vod:1 throttled once, vod:2 twice
    const plain = appState.vodManager.refreshListing
    appState.vodManager.refreshListing = async (type, id) => {
      const k = `${type}:${id}`
      if (throttle[k] > 0) { throttle[k]--; refreshed.push(k); appState.listRefresh.failed(k, 'Portal rate-limited this request (HTTP 429).'); return }
      return plain(type, id)
    }
    const r = new VodRefresher({ appState, now: () => clock, rateLimitPauseMs: 7, wait: async (ms) => { waits.push(ms) } })
    await r.refreshNow()
    expect(refreshed).toEqual(['vod:1', 'vod:1', 'vod:2', 'vod:2', 'series:10'])
    expect(waits).toEqual([7, 7, 7])   // a retry pause for each, then the slowed pace before series:10
    expect(r.status().failed.map((f) => f.what)).toEqual(['Movies → category 2'])
  })
})

describe('VodRefresher review fixes', () => {
  const tracked = () => {
    const { RefreshTracker } = require('../vod/RefreshTracker.js')
    appState.listRefresh = new RefreshTracker({ now: () => clock })
    const plain = appState.vodManager.refreshListing
    appState.vodManager.refreshListing = async (type, id) => {
      try { await plain(type, id); appState.listRefresh.done(`${type}:${id}`) } catch (e) { appState.listRefresh.failed(`${type}:${id}`, e.message); throw e }
    }
  }
  const throttleOnce = (key) => {
    const plain = appState.vodManager.refreshListing
    let left = 1
    appState.vodManager.refreshListing = async (type, id) => {
      if (`${type}:${id}` === key && left-- > 0) { refreshed.push(key); appState.listRefresh.failed(key, 'HTTP 429'); return }
      return plain(type, id)
    }
  }

  it('the connection changing during a rate-limit pause stops the pass there', async () => {
    tracked()
    throttleOnce('vod:1')
    const other = connection()
    const r = new VodRefresher({ appState, now: () => clock, rateLimitPauseMs: 5, wait: async () => { appState.vodManager = other } })
    await r.refreshNow()
    expect(refreshed).toEqual(['vod:1'])   // not read again through the old connection
    expect(store.lastFullRefreshAt()).toBeNull()
  })

  it('a pause counts as use in slices, so the idle timeout doesn\'t drop the session', async () => {
    tracked()
    throttleOnce('vod:1')
    let touches = 0
    appState.touchActivity = () => { touches++ }
    const waits = []
    const r = new VodRefresher({ appState, now: () => clock, rateLimitPauseMs: 60_000, wait: async (ms) => { waits.push(ms) } })
    await r.refreshNow()
    expect(waits).toEqual([15_000, 15_000, 15_000, 15_000])
    expect(touches).toBe(4 + 3)   // each slice, and each of the 3 lists
  })

  it('a throttled list that reads fine on the second try is never announced', async () => {
    tracked()
    throttleOnce('vod:2')
    const during = []   // what the toast's poll sees while the pass pauses
    const r = new VodRefresher({ appState, now: () => clock, rateLimitPauseMs: 1, wait: async () => { during.push(appState.listRefresh.snapshot().lastError) } })
    await r.refreshNow()
    expect(during).toEqual([null])
    expect(appState.listRefresh.snapshot().lastError).toBeNull()
    expect(r.status().failed).toEqual([])
  })

  it('a failure of a category no longer the portal\'s is dropped by a full pass and by a retry', async () => {
    tracked()
    appState.listRefresh.failed('vod:99', 'HTTP 429')
    await refresher().refreshNow()
    expect(appState.listRefresh.failures()).toEqual([])
    appState.listRefresh.failed('vod:98', 'HTTP 429')
    refreshed = []
    await refresher().retryFailed()
    expect(refreshed).toEqual([])
    expect(appState.listRefresh.failures()).toEqual([])
  })

  it('an older failure doesn\'t make a good read count as failed', async () => {
    tracked()
    appState.listRefresh.failed('live', 'HTTP 429')
    let reads = 0
    appState.channelManager = { refreshChannels: async () => { reads++ } }   // joins a load: the tracker untouched
    const waits = []
    const r = new VodRefresher({ appState, now: () => clock, rateLimitPauseMs: 5, wait: async (ms) => { waits.push(ms) } })
    await r.retryFailed()
    expect(reads).toBe(1)
    expect(waits).toEqual([])
  })

  it('Refresh now during a retry runs the full refresh after it', async () => {
    tracked()
    appState.listRefresh.failed('vod:2', 'HTTP 500')
    let release
    holds = new Promise((res) => { release = res })
    const r = refresher()
    const retry = r.retryFailed()
    await new Promise((res) => setTimeout(res, 0))
    const full = r.refreshNow()
    holds = null
    release()
    await retry
    await full
    expect(refreshed).toEqual(['vod:2', 'vod:1', 'vod:2', 'series:10'])
    expect(store.lastFullRefreshAt()).toBe(clock)
  })

  it('Retry failed with nothing failed doesn\'t wake the server', async () => {
    tracked()
    appState.asleep = true
    await refresher().retryFailed()
    expect(appState.wakes).toBe(0)
  })
})

describe('VodRefresher cancel', () => {
  it('stops after the list being read, keeps the ones read, and does not count as a refresh', async () => {
    let release
    holds = new Promise((r) => { release = r })
    const r = refresher()
    const pass = r.refreshNow()
    await new Promise((res) => setTimeout(res, 0))
    expect(refreshed).toEqual(['vod:1'])           // the first list is being read
    expect(r.cancel()).toBe(true)
    expect(r.status()).toMatchObject({ running: true, cancelling: true })
    release()
    await pass
    expect(refreshed).toEqual(['vod:1'])           // no later list was started
    expect(r.status()).toMatchObject({ running: false, cancelling: false, lastRefreshAt: null })
  })

  it('does nothing when no pass is running, and a stopped pass is not restarted at once', async () => {
    const r = refresher()
    expect(r.cancel()).toBe(false)
    let release
    holds = new Promise((res) => { release = res })
    const pass = r.refreshNow()
    await new Promise((res) => setTimeout(res, 0))
    r.cancel()
    release()
    await pass
    refreshed = []
    holds = null
    clock += 10 * 60 * 1000
    await r.tick()
    expect(refreshed).toEqual([])                  // left alone for an hour
    clock += HOUR
    await r.tick()
    expect(refreshed.length).toBeGreaterThan(0)
  })

  it('a refresh started after a cancel is not cancelled', async () => {
    let release
    holds = new Promise((res) => { release = res })
    const r = refresher()
    const first = r.refreshNow()
    await new Promise((res) => setTimeout(res, 0))
    r.cancel()
    release()
    await first
    holds = null
    refreshed = []
    await r.refreshNow()
    expect(refreshed).toEqual(['vod:1', 'vod:2', 'series:10'])
  })
})
