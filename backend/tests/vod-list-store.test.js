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

describe('VodListStore counts by category', () => {
  it('counts one category, without reading it', () => {
    const store = new VodListStore(dir, PORTAL, MAC)
    store.save('vod', '2', [{ id: '1' }, { id: '2' }])
    expect(new VodListStore(dir, PORTAL, MAC).countOf('vod', '2')).toBe(2)
    expect(new VodListStore(dir, PORTAL, MAC).countOf('vod', '9')).toBe(0)
  })
})
