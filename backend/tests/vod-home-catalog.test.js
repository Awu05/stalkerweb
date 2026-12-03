import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { VodListStore } = require('../vod/VodListStore.js')
const { catalogIndex, visibleCatalog, visibleTo, searchCatalog } = require('../vod/home/catalog.js')
const { buildRow } = require('../vod/home/rows.js')
const VodManager = require('../stalker/VodManager.js')

let dir, store
const t = (id, name, extra = {}) => ({ id, name, year: '2020', genres: [], rating: 0, episodes: [], isSeries: false, screenshotUri: `/p/${id}.png`, ...extra })
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vodhome-'))
  store = new VodListStore(dir, 'http://tv.example.com/c/', 'AA')
  store.setBasePath('http://tv.example.com/stalker_portal/')
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('catalogIndex', () => {
  it('dedupes across categories, a real category before the portal\'s All', () => {
    store.save('vod', '*', [t('1', 'Heat'), t('2', 'Up')], 1, 'All')
    store.save('vod', '5', [t('1', 'Heat')], 1, 'ACTION')
    store.save('vod', '6', [t('1', 'Heat')], 1, 'CRIME')
    const c = catalogIndex(store).entries
    expect(c.map((e) => e.key)).toEqual(['vod:1', 'vod:2'])
    expect(c[0]).toMatchObject({ categoryTitle: 'ACTION', categoryKey: 'vod:5', kind: 'movie' })
    expect(c[0].screenshotUrl).toBe('/api/logos/render?url=' + encodeURIComponent('http://tv.example.com/p/1.png'))
  })

  it('kind is series for the series section, an is_series title, or one with episodes', () => {
    store.save('series', '9', [t('1', 'Show')], 1, 'SHOWS')
    store.save('vod', '5', [t('2', 'Hidden show', { isSeries: true }), t('3', 'Episodic', { episodes: [1, 2] }), t('4', 'Film')], 1, 'MIXED')
    expect(catalogIndex(store).entries.map((e) => [e.key, e.kind])).toEqual([['series:1', 'series'], ['vod:2', 'series'], ['vod:3', 'series'], ['vod:4', 'movie']])
  })

  it('is rebuilt when a list is saved again, and reused otherwise', () => {
    store.save('vod', '5', [t('1', 'Heat')], 1, 'ACTION')
    const a = catalogIndex(store).entries
    expect(catalogIndex(store).entries).toBe(a)
    store.save('vod', '5', [t('1', 'Heat'), t('2', 'Up')], 2)
    expect(catalogIndex(store).entries.length).toBe(2)
  })

  it('excludes removed categories after the portal lists its current categories', async () => {
    store.save('vod', '1', [t('old', 'Removed')], 1, 'OLD')
    store.save('vod', '2', [t('current', 'Current')], 1, 'CURRENT')
    store.save('series', '3', [t('show', 'Show')], 1, 'SHOWS')
    expect(catalogIndex(store).entries.map(e => e.id)).toEqual(['old', 'current', 'show'])

    const vod = new VodManager({ _stalkerCall: async () => ({ js: [{ id: '2', title: 'CURRENT' }] }) }, { store })
    await vod.getCategories('vod')
    store.rememberCategories('vod', [])
    const reopened = new VodListStore(dir, 'http://tv.example.com/c/', 'AA')
    for (const source of [store, reopened]) {
      expect(catalogIndex(source).entries.map(e => e.id)).toEqual(['current', 'show'])
    }
  })
})

describe('visibleTo', () => {
  it('withholds uncategorized legacy lists and catch-all entries when filters are set', () => {
    store.save('vod', '*', [t('1', 'All-only title')], 1)
    store.save('vod', '7', [t('2', 'Legacy title')], 1)
    store.save('vod', '8', [t('3', 'Visible title')], 1, 'ACTION')
    const filters = { hiddenLanguages: new Set(['FR']) }
    expect(visibleTo(catalogIndex(store).entries, filters).map(e => e.id)).toEqual(['3'])
    store.rememberCategories('vod', [{ id: '7', title: 'DRAMA' }, { id: '8', title: 'ACTION' }])
    expect(visibleTo(catalogIndex(store).entries, filters).map(e => e.id)).toEqual(['2', '3'])
  })

  it('leaves out hidden categories, hidden languages and adult titles', () => {
    store.save('vod', '5', [t('1', 'Heat')], 1, 'ACTION')
    store.save('vod', '6', [t('2', 'Amour')], 1, 'FRENCH MOVIES')
    store.save('vod', '7', [t('3', 'X')], 1, 'XXX ADULT')
    const c = catalogIndex(store).entries
    expect(visibleTo(c, { hiddenCategories: new Set(['FRENCH MOVIES']) }).map((e) => e.id)).toEqual(['1'])
    expect(visibleTo(c, { showAdult: true }).map((e) => e.id)).toEqual(['1', '2', '3'])
  })

  it('uses a visible real category when a title also belongs to a hidden one', () => {
    store.save('vod', '5', [t('1', 'Heat'), t('2', 'Hidden')], 1, 'ACTION')
    store.save('vod', '6', [t('1', 'Heat')], 1, 'CRIME')
    store.save('vod', '*', [t('1', 'Heat'), t('2', 'Hidden')], 1, 'All')
    const ctx = visibleCatalog(store, { hiddenCategories: new Set(['ACTION']), hiddenLanguages: new Set(), showAdult: false })
    expect(searchCatalog(ctx.entries, 'He').map(e => e.categoryId)).toEqual(['6'])
    const watch = { list: [{ id: '1', item: { name: 'Heat' } }, { id: '2', item: { name: 'Hidden' } }] }
    expect(buildRow('mylist', { ...ctx, watch }).map(e => [e.id, e.categoryId])).toEqual([['1', '6']])
  })
})

describe('searchCatalog', () => {
  it('ranks prefix matches before other matches and counts unique titles toward the limit', () => {
    store.save('vod', '5', [
      t('1', 'The Example'),
      t('2', 'Example Again'),
      t('3', 'Example Again (2020)'),
      t('4', 'Example Today'),
    ], 1, 'MOVIES')
    const { entries } = catalogIndex(store)
    expect(searchCatalog(entries, 'example', 2).map(e => e.id)).toEqual(['2', '4'])
  })

  it('finds without accents or case, names starting with the query first', () => {
    store.save('vod', '5', [t('1', 'Le fabuleux destin d\'Amélie'), t('2', 'Amélie'), t('3', 'Heat')], 1, 'MOVIES')
    expect(searchCatalog(catalogIndex(store).entries, 'AMELIE').map((e) => e.id)).toEqual(['2', '1'])
    expect(searchCatalog(catalogIndex(store).entries, 'zzz')).toEqual([])
  })
})
