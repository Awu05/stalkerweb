import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { Tmdb, TMDB_BASE } = require('../vod/home/Tmdb.js')

let dir, calls, clock, fail
const page = (results) => ({ ok: true, status: 200, json: async () => ({ results }) })
function fakeFetch(url, init) {
  calls.push({ url, init })
  if (fail) return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
  if (url.includes('/configuration')) return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
  if (url.includes('/trending/movie/')) return Promise.resolve(page([{ title: 'Heat', original_title: 'Heat', release_date: '1995-12-15' }]))
  if (url.includes('/trending/tv/')) return Promise.resolve(page([{ name: 'Dark', original_name: 'Dark', first_air_date: '2017-12-01' }]))
  if (url.includes('/movie/popular')) {
    const number = Number(new URL(url).searchParams.get('page'))
    return Promise.resolve({ ok: true, json: async () => ({ total_pages: 2, results: [{ id: number, title: `Movie ${number}` }] }) })
  }
  return Promise.resolve(page([]))
}
const make = (key = 'abc1234') => new Tmdb({ file: path.join(dir, 'tmdb.json'), key: () => key, fetch: fakeFetch, now: () => clock })
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmdb-')); calls = []; clock = 1_000_000; fail = false })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('Tmdb', () => {
  it('without a key asks nothing and has no lists', async () => {
    const t = make('')
    expect(t.configured()).toBe(false)
    expect(await t.lists()).toBeNull()
    expect(calls).toEqual([])
  })

  it('reads each feed and skips repeated entries', async () => {
    const l = await make().lists()
    expect(l.trendingMovies).toEqual([{ title: 'Heat', originalTitle: 'Heat', year: 1995 }])
    expect(l.trendingSeries[0]).toEqual({ title: 'Dark', originalTitle: 'Dark', year: 2017 })
    expect(l.animeMovies).toEqual([])
    expect(l.popularMovies.map((item) => item.title)).toEqual(['Movie 1', 'Movie 2'])
    expect(calls.filter((c) => c.url.includes('/movie/popular'))).toHaveLength(2)
    const paths = new Set(calls.map((c) => new URL(c.url).pathname.replace('/3', '')))
    expect([...paths].sort()).toEqual(['/discover/movie', '/discover/tv', '/movie/popular', '/trending/movie/week', '/trending/tv/week', '/tv/popular'])
    expect(calls.every((c) => c.url.startsWith(TMDB_BASE))).toBe(true)
  })

  it('a v3 key goes in the query, a v4 token in the Authorization header', async () => {
    await make('abc1234').lists()
    expect(calls[0].url).toContain('api_key=abc1234')
    calls = []
    await make('eyJhbGciOi.token').lists()
    expect(calls[0].url).not.toContain('api_key')
    expect(calls[0].init.headers.Authorization).toBe('Bearer eyJhbGciOi.token')
  })

  it('keeps the lists a day, on disk, then reads them again', async () => {
    await make().lists()
    const n = calls.length
    await make().lists()                    // a new instance: read from the file
    expect(calls.length).toBe(n)
    clock += 24 * 60 * 60 * 1000
    await make().lists()
    expect(calls.length).toBe(2 * n)
  })

  it('a failed refresh keeps the lists it had', async () => {
    await make().lists()
    clock += 25 * 60 * 60 * 1000
    fail = true
    expect((await make().lists()).trendingMovies[0].title).toBe('Heat')
  })

  it('serves and caches healthy feeds when another feed fails', async () => {
    let unavailable = true
    const tmdb = new Tmdb({
      file: path.join(dir, 'tmdb.json'), key: () => 'abc1234', now: () => clock,
      fetch: (url, init) => unavailable && url.includes('/movie/popular')
        ? Promise.resolve({ ok: false, status: 503 })
        : fakeFetch(url, init),
    })
    expect(await tmdb.lists(['trendingMovies', 'popularMovies'])).toMatchObject({ trendingMovies: [{ title: 'Heat' }] })
    unavailable = false
    expect(await tmdb.lists(['popularMovies'])).toBeNull()
    const previousCalls = calls.length
    expect((await make().lists(['trendingMovies'])).trendingMovies[0].title).toBe('Heat')
    expect(calls.length).toBe(previousCalls)
    clock += 60 * 60 * 1000
    expect((await tmdb.lists(['popularMovies'])).popularMovies).toHaveLength(2)
  })

  it('refreshes lists and status when a replacement key shares the first key suffix', async () => {
    let key = 'bad-1234'
    const tmdb = new Tmdb({ file: path.join(dir, 'tmdb.json'), key: () => key, fetch: fakeFetch, now: () => clock })
    fail = true
    expect(await tmdb.lists()).toBeNull()
    expect((await tmdb.check()).ok).toBe(false)
    key = 'good-1234'
    fail = false
    expect((await tmdb.lists()).trendingMovies[0].title).toBe('Heat')
    expect(await tmdb.check()).toEqual({ ok: true })
    key = 'third-1234'
    fail = true
    expect(await tmdb.lists()).toBeNull()
    expect((await tmdb.check()).ok).toBe(false)
  })

  it('check says whether TMDB accepts the key', async () => {
    expect(await make().check()).toEqual({ ok: true })
    fail = true
    expect((await make().check()).ok).toBe(false)
    expect((await make('').check()).error).toBe('No TMDB key set.')
  })
})
