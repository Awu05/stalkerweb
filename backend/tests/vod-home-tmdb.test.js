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
  if (url.includes('/search/tv')) return Promise.resolve(page([{ id: 5, name: 'Other' }, { id: 77, name: 'Dark', original_name: 'Dark' }]))
  if (url.includes('/tv/77?')) return Promise.resolve({ ok: true, status: 200, json: async () => ({
    id: 77, name: 'Dark', overview: 'Time.', first_air_date: '2017-12-01', vote_average: 8.44, vote_count: 5000,
    genres: [{ name: 'Drama' }], episode_run_time: [55], number_of_seasons: 3, number_of_episodes: 26, status: 'Ended',
    poster_path: '/p.jpg', backdrop_path: '/b.jpg',
    content_ratings: { results: [{ iso_3166_1: 'DE', rating: '16' }, { iso_3166_1: 'US', rating: 'TV-MA' }] },
    videos: { results: [{ site: 'YouTube', key: 'tease', type: 'Teaser' }, { site: 'YouTube', key: 'trail', type: 'Trailer' }] },
    credits: { cast: [{ name: 'Louis Hofmann', character: 'Jonas', profile_path: '/l.jpg' }] },
    similar: { results: [{ id: 1, name: 'Ozark', first_air_date: '2017-07-21' }] },
  }) })
  if (url.includes('/movie/top_rated')) return Promise.resolve(page([
    { id: 1, title: 'Heat', release_date: '1995-12-15', vote_average: 7.94, vote_count: 900 },
    { id: 2, title: 'Unvoted', release_date: '2024-01-01', vote_average: 10, vote_count: 0 },
  ]))
  if (url.includes('/movie/popular')) {
    const number = Number(new URL(url).searchParams.get('page'))
    return Promise.resolve({ ok: true, json: async () => ({ total_pages: 2, results: [{ id: number, title: `Movie ${number}` }] }) })
  }
  return Promise.resolve(page([]))
}
const make = (key = 'abc1234') => new Tmdb({ file: path.join(dir, 'tmdb.json'), key: () => key, fetch: fakeFetch, now: () => clock })
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmdb-')); calls = []; clock = 1_000_000; fail = false })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

it.each([{ name: 'Dark' }, { tmdbId: 77 }])('preserves rate-limit status and delay for %o', async (lookup) => {
  const t = new Tmdb({
    file: path.join(dir, 'tmdb.json'),
    key: () => 'k',
    fetch: async () => ({ status: 429, headers: new Map([['retry-after', '30']]) }),
  })
  await expect(t.details({ kind: 'series', ...lookup })).rejects.toMatchObject({ status: 429, retryAfterMs: 30_000 })
})

describe('Tmdb ratings', () => {
  it('keeps the TMDB average (one decimal) once voted, and reads from the saved lists without asking', async () => {
    const t = make()
    expect(t.cachedLists()).toBeNull()
    const l = await t.lists(['topRatedMovies'])
    expect(l.topRatedMovies.map((i) => i.rating)).toEqual([7.9, undefined])
    const before = calls.length
    expect(Object.keys(t.cachedLists())).toEqual(['topRatedMovies'])
    expect(calls.length).toBe(before)
  })
})

describe('Tmdb keeps what it has read', () => {
  it('saved details are served at any age, read again behind, and updated — not dropped', async () => {
    await make().details({ kind: 'series', tmdbId: 77 })
    clock += 100 * 24 * 60 * 60 * 1000
    const t = make()
    const old = await t.details({ kind: 'series', tmdbId: 77 })
    expect(old.rating).toBe(8.4)
    expect(calls).toHaveLength(2)                        // the first read, and the one behind the saved copy
    await new Promise((r) => setTimeout(r, 10))
    expect((await make().details({ kind: 'series', tmdbId: 77 })).rating).toBe(8.4)
  })

  it('a title that drops off a list keeps its rating in ratingLists', async () => {
    const t = make()
    await t.lists(['topRatedMovies'])
    expect(t.ratingLists().knownMovies.map((x) => [x.title, x.rating])).toEqual([['Heat', 7.9]])
    clock += 2 * 24 * 60 * 60 * 1000
    fail = true                                          // the list can't be read again; what was learned stays
    const again = make()
    expect(again.ratingLists().knownMovies.map((x) => x.title)).toEqual(['Heat'])
    expect(make('').ratingLists()).toBeNull()
  })
})

describe('Tmdb details', () => {
  it('finds a title by name, takes everything in one details call, and keeps it', async () => {
    const t = make()
    const d = await t.details({ kind: 'series', name: 'EN - Dark [MULTI]', year: 2017 })
    expect(d).toMatchObject({
      tmdbId: 77, title: 'Dark', year: 2017, rating: 8.4, genres: ['Drama'], runtime: 55, seasons: 3, episodes: 26,
      certification: 'TV-MA', trailer: { site: 'YouTube', key: 'trail' },
      posterUrl: 'https://image.tmdb.org/t/p/w500/p.jpg', backdropUrl: 'https://image.tmdb.org/t/p/w1280/b.jpg',
      cast: [{ name: 'Louis Hofmann', character: 'Jonas', photoUrl: 'https://image.tmdb.org/t/p/w185/l.jpg' }],
    })
    expect(d.similar).toEqual([{ tmdbId: 1, title: 'Ozark', originalTitle: '', year: 2017 }])
    expect(calls.map((c) => new URL(c.url).pathname.replace('/3', ''))).toEqual(['/search/tv', '/tv/77'])
    expect(await make().details({ kind: 'series', tmdbId: 77 })).toEqual(d)
    expect(calls).toHaveLength(2)   // the saved copy answered: no second call
  })

  it('a name search is made once: the id is remembered, so reopening a title does not search', async () => {
    await make().details({ kind: 'series', name: 'Dark', year: 2017 })
    const searches = () => calls.filter((c) => c.url.includes('/search/')).length
    expect(searches()).toBe(1)
    await make().details({ kind: 'series', name: 'Dark', year: 2017 })
    expect(searches()).toBe(1)
  })

  it('searches by the clean name, and again without the year when that finds nothing', async () => {
    await make().details({ kind: 'series', name: 'EN - Dark (2017) [MULTI]', year: 2017 })
    const first = new URL(calls.find((c) => c.url.includes('/search/')).url)
    expect(first.searchParams.get('query')).toBe('Dark')
    expect(first.searchParams.get('first_air_date_year')).toBe('2017')
    calls.length = 0
    expect(await make().details({ kind: 'series', name: 'Nobody Heard Of It', year: 2020 })).toBeNull()
    const searches = calls.filter((c) => c.url.includes('/search/')).map((c) => new URL(c.url).searchParams.has('first_air_date_year'))
    expect(searches).toEqual([true, false])
  })

  it('tries the apostrophe spelling when the portal dropped it', async () => {
    const original = fakeFetch
    const asked = []
    const t = new Tmdb({
      file: path.join(dir, 'tmdb.json'), key: () => 'k', now: () => clock,
      fetch: (url, init) => {
        const q = new URL(url).searchParams.get('query')
        if (url.includes('/search/')) {
          asked.push(q)
          return Promise.resolve(page(q === "A Dog's Perfect Christmas" ? [{ id: 88, title: "A Dog's Perfect Christmas" }] : []))
        }
        return original(url, init)
      },
    })
    expect(await t._find('movie', 'A Dogs Perfect Christmas (2026)', 2026, 'k')).toBe(88)
    expect(asked).toEqual(['A Dogs Perfect Christmas', "A Dog's Perfect Christmas"])
  })

  it('fresh searches again even when an earlier search saved "no match"', async () => {
    expect(await make().details({ kind: 'series', name: 'Dark', year: 2017, tmdbId: null })).not.toBeNull()
    const t = make()
    t._idIndex.set(JSON.stringify(['series', 'ghost show', null]), null)
    expect(await t.details({ kind: 'series', name: 'Ghost Show' })).toBeNull()
    const before = calls.filter((c) => c.url.includes('/search/')).length
    await t.details({ kind: 'series', name: 'Ghost Show' })
    expect(calls.filter((c) => c.url.includes('/search/')).length).toBe(before)       // the saved miss answers
    await t.details({ kind: 'series', name: 'Ghost Show', fresh: true })
    expect(calls.filter((c) => c.url.includes('/search/')).length).toBeGreaterThan(before)   // fresh looks again
  })

  it('matches a TMDB name with a subtitle the portal lacks, only for a title released within a year', async () => {
    const find = (results) => {
      const t = new Tmdb({ file: path.join(dir, 'tmdb.json'), key: () => 'k', now: () => clock, fetch: () => Promise.resolve(page(results)) })
      return t._find('movie', 'How To Talk Australians', 2026, 'k')
    }
    expect(await find([{ id: 9, title: 'How to Talk Australians: The Movie', release_date: '2026-06-11' }])).toBe(9)
    expect(await find([{ id: 9, title: 'How to Talk Australians: The Movie', release_date: '2019-06-11' }])).toBeNull()
    // The exact name wins over a subtitle one.
    expect(await find([{ id: 9, title: 'How to Talk Australians: The Movie', release_date: '2026-06-11' }, { id: 4, title: 'How to Talk Australians', release_date: '2026-01-01' }])).toBe(4)
    // Without a year the portal's name must be the whole name.
    const t = new Tmdb({ file: path.join(dir, 'tmdb.json'), key: () => 'k', now: () => clock, fetch: () => Promise.resolve(page([{ id: 9, title: 'Star Wars: The Force Awakens', release_date: '2015-12-18' }])) })
    expect(await t._find('movie', 'Star Wars', null, 'k')).toBeNull()
  })

  it('tries the other way of writing a numeral when the first search finds nothing', async () => {
    const asked = []
    const t = new Tmdb({
      file: path.join(dir, 'tmdb.json'), key: () => 'k', now: () => clock,
      fetch: (url) => {
        const q = new URL(url).searchParams.get('query')
        asked.push(q)
        return Promise.resolve(page(q === 'Deathgasm II: Goremageddon' ? [{ id: 55, title: 'Deathgasm II: Goremageddon', release_date: '2025-09-29' }] : []))
      },
    })
    expect(await t._find('movie', 'Deathgasm 2: Goremageddon (2025)', 2025, 'k')).toBe(55)
    expect(asked).toEqual(['Deathgasm 2: Goremageddon', 'Deathgasm II: Goremageddon'])
  })

  it('has nothing without a key or a name match', async () => {
    expect(await make('').details({ kind: 'series', name: 'Dark' })).toBeNull()
    expect(await make().details({ kind: 'series', name: 'Nobody Heard Of It' })).toBeNull()
  })
})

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
    expect([...paths].sort()).toEqual(['/discover/movie', '/discover/tv', '/movie/popular', '/movie/top_rated', '/trending/movie/week', '/trending/tv/week', '/tv/popular', '/tv/top_rated'])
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
