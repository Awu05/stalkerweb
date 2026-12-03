import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')

const PORTAL = 'http://tv.example.com/c/'
const MAC = '00:1A:79:00:00:01'
let dir

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vodlists-')) })
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

// Each VOD category's last complete title list, kept on disk per portal and
// MAC, so Movies and Series open at once after a restart.
describe('VodListStore', () => {
  it('saves a category and reads it back, across a new instance', () => {
    new VodListStore(dir, PORTAL, MAC).save('series', '10', [{ id: '1' }], 1000)
    expect(new VodListStore(dir, PORTAL, MAC).get('series', '10')).toEqual({ items: [{ id: '1' }], savedAt: 1000 })
  })

  it('keeps each portal and MAC apart', () => {
    new VodListStore(dir, PORTAL, MAC).save('series', '10', [{ id: '1' }], 1000)
    expect(new VodListStore(dir, 'http://other.example.com/c/', MAC).get('series', '10')).toBeNull()
    expect(new VodListStore(dir, PORTAL, '00:1A:79:00:00:02').get('series', '10')).toBeNull()
  })

  it('a damaged file is ignored', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('series', '10', [{ id: '1' }], 1000)
    const file = fs.readdirSync(store.dir).map((f) => path.join(store.dir, f)).find((f) => f.includes('series-10'))
    fs.writeFileSync(file, '{"items":[{"id":')   // cut short, as by a power loss mid-write
    expect(new VodListStore(dir, PORTAL, MAC).get('series', '10')).toBeNull()
  })

  it('counts titles per section', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('series', '10', [{ id: '1' }, { id: '2' }])
    store.save('series', '11', [{ id: '3' }])
    store.save('vod', '5', [{ id: '4' }, { id: '5' }, { id: '6' }])
    expect(new VodListStore(dir, PORTAL, MAC).counts()).toEqual({ vod: 3, series: 3, live: 0 })
  })

  // Review: the Settings card's counts mustn't parse every saved list (tens of MB) to answer.
  it('counts without reading the saved lists', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('series', '10', [{ id: '1' }, { id: '2' }])
    store.save('vod', '5', [{ id: '3' }])
    const fresh = new VodListStore(dir, PORTAL, MAC)
    const read = fs.readFileSync
    let lists = 0
    fs.readFileSync = (f, ...rest) => { if (!String(f).endsWith('meta.json')) lists++; return read(f, ...rest) }
    try {
      expect(fresh.counts()).toEqual({ vod: 1, series: 2, live: 0 })
    } finally {
      fs.readFileSync = read
    }
    expect(lists).toBe(0)
  })

  it('counts channels too', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('live', 'channels', [{ id: '1' }, { id: '2' }])
    store.save('live', 'groups', [{ id: 'g' }])
    store.save('vod', '5', [{ id: '3' }])
    expect(new VodListStore(dir, PORTAL, MAC).counts()).toEqual({ vod: 1, series: 0, live: 2 })
  })

  it('remembers the last full refresh', () => {
    expect(new VodListStore(dir, PORTAL, MAC).lastFullRefreshAt()).toBeNull()
    new VodListStore(dir, PORTAL, MAC).setLastFullRefreshAt(5)
    expect(new VodListStore(dir, PORTAL, MAC).lastFullRefreshAt()).toBe(5)
  })
})

describe('VodListStore clean-up', () => {
  it("a new read replaces the category's titles: updated ones change, ones the portal dropped are gone", () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('vod', '5', [{ id: '1', name: 'Heat', rating: 0 }, { id: '2', name: 'Up' }], 1000)
    store.save('vod', '5', [{ id: '3', name: 'New' }, { id: '1', name: 'Heat (1995)', rating: 8 }], 2000)
    const fresh = new VodListStore(dir, PORTAL, MAC)
    expect(fresh.get('vod', '5')).toEqual({ items: [{ id: '3', name: 'New' }, { id: '1', name: 'Heat (1995)', rating: 8 }], savedAt: 2000 })
    expect(fresh.countOf('vod', '5')).toBe(2)
  })

  it('a category the portal no longer lists is removed with its titles, count and name; the others stay', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('vod', '5', [{ id: '1' }], 1000, 'MOVIES')
    store.save('vod', '6', [{ id: '2' }, { id: '3' }], 1000, 'KIDS')
    store.save('series', '9', [{ id: '4' }], 1000, 'DRAMA')
    store.rememberCategories('vod', [{ id: '5', title: 'MOVIES' }])
    const fresh = new VodListStore(dir, PORTAL, MAC)
    expect(fresh.get('vod', '6')).toBeNull()
    expect(fs.readdirSync(store.dir).some((f) => f.includes('vod-6'))).toBe(false)
    expect(fresh.counts()).toEqual({ vod: 1, series: 1, live: 0 })
    const meta = JSON.parse(fs.readFileSync(path.join(store.dir, 'meta.json'), 'utf8'))
    expect(meta.titles).toEqual({ 'vod-5.json': 'MOVIES', 'series-9.json': 'DRAMA' })
    expect(fresh.savedCategories().map((c) => `${c.type}:${c.categoryId}`)).toEqual(['vod:5', 'series:9'])
    expect(fresh.get('vod', '5').items).toEqual([{ id: '1' }])
  })

  it('live lists and the portal "All" category are not mistaken for stale ones', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('live', 'channels', [{ id: 'c' }])
    store.save('vod', '*', [{ id: '1' }])
    store.rememberCategories('vod', [{ id: '*', title: 'All' }])
    expect(store.get('live', 'channels').items).toEqual([{ id: 'c' }])
    expect(store.get('vod', '*').items).toEqual([{ id: '1' }])
  })
})

describe('VodListStore counts by category', () => {
  it('counts one category, without reading it', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('vod', '2', [{ id: '1' }, { id: '2' }])
    expect(new VodListStore(dir, PORTAL, MAC).countOf('vod', '2')).toBe(2)
    expect(new VodListStore(dir, PORTAL, MAC).countOf('vod', '9')).toBe(0)
  })
})

describe('VodListStore for VOD Home', () => {
  it('lists the saved categories with their titles, live left out', () => {
    const s = new VodListStore(dir, PORTAL, MAC)
    s.save('vod', '5', [{ id: '1' }], 1, 'Action')
    s.save('series', 'a b', [{ id: '2' }], 1)
    s.save('live', 'channels', [{ uniqueId: '1' }], 1)
    s.save('vod', '5', [{ id: '1' }, { id: '3' }], 2)   // a later save without a title keeps it
    expect(new VodListStore(dir, PORTAL, MAC).savedCategories()).toEqual([
      { type: 'vod', categoryId: '5', title: 'Action' },
      { type: 'series', categoryId: 'a b', title: null },
    ])
  })

  it('remembers the portal base path', () => {
    new VodListStore(dir, PORTAL, MAC).setBasePath('http://tv.example.com/stalker_portal/')
    expect(new VodListStore(dir, PORTAL, MAC).basePath()).toBe('http://tv.example.com/stalker_portal/')
  })
})

describe('screenshotUrlFor', () => {
  const { screenshotUrlFor } = require('../stalker/VodManager.js')
  const render = (u) => '/api/logos/render?url=' + encodeURIComponent(u)
  it('resolves relative, root-relative and absolute posters, and none without a base', () => {
    const base = 'http://tv.example.com/stalker_portal/'
    expect(screenshotUrlFor('/stalker_portal/misc/1.png', base)).toBe(render('http://tv.example.com/stalker_portal/misc/1.png'))
    expect(screenshotUrlFor('misc/1.png', base)).toBe(render('http://tv.example.com/stalker_portal/misc/1.png'))
    expect(screenshotUrlFor('https://img.example.com/1.jpg', '')).toBe(render('https://img.example.com/1.jpg'))
    expect(screenshotUrlFor('misc/1.png', '')).toBeNull()
    expect(screenshotUrlFor(null, base)).toBeNull()
  })
})
