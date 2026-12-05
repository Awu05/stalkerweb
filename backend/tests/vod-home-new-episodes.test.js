import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')
const { NewEpisodes } = require('../vod/home/NewEpisodes.js')

const PORTAL = 'http://tv.example.com/stalker_portal/'
const DAY = 24 * 60 * 60 * 1000
let dir, store, clock, newest, seasonCalls, failures, waits, buckets, appState

// A show 's1' (and any others asked for) in the series section; the portal's
// newest episode of each show is newest[id] = { season, episode }.
function setUp(showIds = ['s1'], extra = {}) {
  store.save('series', '9', showIds.map((id) => ({ id, name: `Show ${id}`, isSeries: true, episodes: [], ...(extra[id] ?? {}) })), 1, 'SHOWS')
  appState = {
    asleep: false,
    client: { getBasePath: () => PORTAL },
    vodManager: {
      store,
      getSeasons: async (id) => {
        seasonCalls.push(id)
        if (failures > 0) { failures--; throw new Error('Portal rate-limited this request (HTTP 429).') }
        return [{ id: `${id}-s${newest[id].season}`, seasonNumber: String(newest[id].season) }]
      },
      getEpisodes: async (id) => Array.from({ length: newest[id].episode }, (_, i) => ({ episodeId: `e${i + 1}`, seriesNumber: String(i + 1) })),
    },
  }
}
const follow = (id, params = '', updatedAt = 1) => ({ id, key: `${id}:x:y`, title: id, params, finished: false, updatedAt })
const watchStore = { allBuckets: () => buckets.map((b, i) => ({ viewerId: `v${i}`, bucket: b })) }
const W = (o = {}) => ({ progress: [], history: [], watched: [], watchedEpisodes: [], list: [], ...o })
const checker = () => new NewEpisodes({ appState, watchStore, now: () => clock, wait: async (ms) => { waits.push(ms) }, rateLimitPauseMs: 60000, gapMs: 0 })
const saved = () => JSON.parse(fs.readFileSync(path.join(store.dir, 'episodes.json'), 'utf8'))

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newep-'))
  store = new VodListStore(dir, 'http://tv.example.com/c/', 'AA')
  clock = 10 * DAY; newest = { s1: { season: 1, episode: 3 } }; seasonCalls = []; failures = 0; waits = []
  buckets = [W({ history: [follow('s1')] })]
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('NewEpisodes', () => {
  it('the first check only records', async () => {
    setUp()
    const n = checker()
    await n.check()
    expect(saved().shows['series:s1']).toEqual({ season: 1, episode: 3, episodeKey: 's1:s1-s1:e3', changedAt: null })
    expect(n.newFor(buckets[0], store)).toEqual([])
  })

  it('scheduled: runs once the set time has come round since the last pass, and not before', async () => {
    setUp()
    const n = checker()
    n.setSchedule({ enabled: true, time: '03:00' })
    const at = (d, h, m = 0) => new Date(2026, 5, d, h, m, 0).getTime()
    clock = at(10, 10)
    await n.check()                      // first pass: nothing saved yet
    expect(seasonCalls).toEqual(['s1'])
    clock = at(10, 12)
    await n.check()                      // already ran since 03:00
    expect(seasonCalls).toEqual(['s1'])
    clock = at(11, 3, 5)                 // the next 03:00 has passed
    await n.check()
    expect(seasonCalls).toEqual(['s1', 's1'])
  })

  it('scheduled: wakes an asleep server for the pass; unscheduled never does', async () => {
    setUp()
    const manager = appState.vodManager
    let wakes = 0
    appState.asleep = true
    appState.vodManager = null
    appState.sleepingVodStore = store
    appState.ensureSession = async () => { wakes++; appState.asleep = false; appState.vodManager = manager }
    const n = checker()
    await n.check()                      // no set time: left asleep
    expect(wakes).toBe(0)
    n.setSchedule({ enabled: true, time: '03:00' })
    await n.check()
    expect(wakes).toBe(1)
    expect(seasonCalls).toEqual(['s1'])
  })

  it('disabled: never runs by itself', async () => {
    setUp()
    const n = checker()
    n.setSchedule({ enabled: false, time: null })
    await n.check()
    expect(seasonCalls).toEqual([])
  })

  it('leaves the portal asleep until someone follows a saved show', async () => {
    setUp()
    store.setBasePath(PORTAL)
    const manager = appState.vodManager
    let wakes = 0
    let checkedPortal
    const n = new NewEpisodes({
      appState,
      watchStore: { allBuckets: (portal) => { checkedPortal = portal; return portal === PORTAL ? watchStore.allBuckets() : [] } },
      now: () => clock,
    })
    Object.assign(appState, {
      asleep: true, client: null, vodManager: null, sleepingVodStore: store,
      ensureSession: async () => { wakes++; appState.asleep = false; appState.vodManager = manager },
    })
    n.setSchedule({ enabled: true, time: '03:00' })
    buckets = []
    await n.check()
    await n.check()
    expect(wakes).toBe(0)
    expect(checkedPortal).toBe(PORTAL)
    buckets = [W({ history: [follow('s1')] })]
    await n.check()
    expect(wakes).toBe(1)
    expect(seasonCalls).toEqual(['s1'])
  })

  it('an advanced newest episode is new for 14 days, then not', async () => {
    setUp()
    const n = checker()
    await n.check()
    clock += DAY + 1
    newest.s1 = { season: 1, episode: 4 }
    await n.check()
    const found = n.newFor(buckets[0], store)
    expect(found.map((f) => [f.entry.id, f.line, f.changedAt])).toEqual([['s1', 'S1 · E4 new', clock]])
    expect(n.newFor(buckets[0], store, clock + 15 * DAY)).toEqual([])
  })

  it('a viewer who watched the newest episode doesn\'t see it', async () => {
    setUp()
    const n = checker()
    await n.check()
    clock += DAY + 1
    newest.s1 = { season: 2, episode: 1 }
    await n.check()
    const seen = W({ history: [follow('s1', 'videoId=s1&seasonId=a&episodeId=b&season=2&series=1')] })
    expect(n.newFor(seen, store)).toEqual([])
    const behind = W({ history: [follow('s1', 'videoId=s1&seasonId=a&episodeId=b&season=1&series=3')] })
    expect(n.newFor(behind, store).length).toBe(1)
  })

  it('only shows the viewer follows', async () => {
    setUp()
    const n = checker()
    await n.check()
    clock += DAY + 1
    newest.s1 = { season: 1, episode: 4 }
    await n.check()
    expect(n.newFor(W(), store)).toEqual([])
  })

  it('honors an episode marked watched without playing it', async () => {
    setUp()
    const n = checker()
    await n.check()
    clock += DAY + 1
    newest.s1 = { season: 2, episode: 1 }
    await n.check()
    const list = [{ id: 's1', item: { isSeries: true } }]
    expect(n.newFor(W({ list, watchedEpisodes: ['s1:s1-s1:e1'] }), store)).toHaveLength(1)
    expect(n.newFor(W({ list, watchedEpisodes: ['s1:s1-s2:e1'] }), store)).toEqual([])
  })

  it('checks again once the saved catalogue has a followed show', async () => {
    setUp([])
    const n = checker()
    await n.check()
    expect(fs.existsSync(path.join(store.dir, 'episodes.json'))).toBe(false)
    store.save('series', '9', [{ id: 's1', name: 'Show s1' }], 2, 'SHOWS')
    clock += 10 * 60 * 1000
    await n.check()
    expect(seasonCalls).toEqual(['s1'])
    expect(saved().checkedAt).toBe(clock)
  })

  it('adds episode keys to legacy records without changing when the episode was new', async () => {
    setUp()
    const changedAt = clock - 2 * DAY
    fs.writeFileSync(path.join(store.dir, 'episodes.json'), JSON.stringify({
      checkedAt: changedAt, shows: { 'series:s1': { season: 1, episode: 3, changedAt } },
    }))
    await checker().check()
    expect(saved().shows['series:s1']).toEqual({ season: 1, episode: 3, episodeKey: 's1:s1-s1:e3', changedAt })
  })

  it('uses the title\'s own episode list when it has one', async () => {
    setUp(['s1'], { s1: { episodes: ['1', '2', '5'] } })
    await checker().check()
    expect(seasonCalls).toEqual([])
    expect(saved().shows['series:s1']).toMatchObject({ season: 1, episode: 5 })
  })

  it('a rate limit pauses once; a second one ends the pass, not marked checked', async () => {
    setUp(['s1', 's2'])
    newest.s2 = { season: 1, episode: 1 }
    buckets = [W({ history: [follow('s1', '', 2), follow('s2', '', 1)] })]
    failures = 2
    await checker().check()
    expect(waits).toEqual([60000])
    expect(fs.existsSync(path.join(store.dir, 'episodes.json')) ? saved().checkedAt ?? null : null).toBeNull()
  })

  it('retries the same show after its first rate limit', async () => {
    setUp()
    failures = 1
    await checker().check()
    expect(seasonCalls).toEqual(['s1', 's1'])
    expect(saved().shows['series:s1']).toMatchObject({ season: 1, episode: 3 })
  })

  it('finds the newest season from its name when the season number is blank', async () => {
    setUp()
    appState.vodManager.getSeasons = async () => [
      { id: 'three', name: 'Season 3', seasonNumber: '' },
      { id: 'four', name: 'Season 4', seasonNumber: '' },
    ]
    appState.vodManager.getEpisodes = async (_, season) => {
      expect(season).toBe('four')
      return [{ seriesNumber: '1' }]
    }
    await checker().check()
    expect(saved().shows['series:s1']).toMatchObject({ season: 4, episode: 1 })
  })

  it('asleep or not connected: no check', async () => {
    setUp()
    appState.asleep = true
    await checker().check()
    appState.asleep = false
    appState.vodManager = null
    await checker().check()
    expect(seasonCalls).toEqual([])
  })

  it('at most one pass a day', async () => {
    setUp()
    const n = checker()
    await n.check()
    clock += DAY - 1
    await n.check()
    expect(seasonCalls).toEqual(['s1'])
  })

  it('checks the newest 30 shows the viewers follow', async () => {
    const ids = Array.from({ length: 35 }, (_, i) => `s${i}`)
    setUp(ids)
    for (const id of ids) newest[id] = { season: 1, episode: 1 }
    buckets = [W({ history: ids.slice(0, 20).map((id, i) => follow(id, '', 100 + i)) }), W({ list: ids.slice(20).map((id, i) => ({ id, item: { id, isSeries: true }, addedAt: 200 + i, completedAt: null })) })]
    await checker().check()
    expect(seasonCalls.length).toBe(30)
    expect(seasonCalls).not.toContain('s0')   // the oldest followed shows are left out
  })
})
