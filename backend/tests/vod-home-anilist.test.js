import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { Anilist, plainText } = require('../vod/home/Anilist.js')

let dir, calls, clock, fail
const media = (id, english, o = {}) => ({
  id, title: { romaji: `${english} (romaji)`, english, native: '日本語' }, synonyms: ['Syn'], format: 'TV',
  seasonYear: 2023, startDate: { year: 2023 }, averageScore: 87, ...o,
})
function fakeFetch(url, init) {
  const { query, variables } = JSON.parse(init.body)
  calls.push({ query, variables })
  if (fail) return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
  if (query.includes('pageInfo')) {
    const sort = variables.sort[0]
    const items = sort === 'TRENDING_DESC' ? [media(1, 'Frieren'), media(2, 'Your Name', { format: 'MOVIE' })] : [media(1, 'Frieren'), media(3, 'Popular One')]
    return Promise.resolve({ ok: true, json: async () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: items } } }) })
  }
  const full = {
    ...media(9, 'Angeline', { averageScore: 66 }),
    description: 'A <i>retired</i> hero.<br>Then &quot;this&quot;.', status: 'FINISHED', episodes: 13, duration: 24, genres: ['Fantasy'],
    coverImage: { extraLarge: 'https://img/c.jpg' }, bannerImage: 'https://img/b.jpg', trailer: { site: 'youtube', id: 'abc' },
    characters: { edges: [{ node: { name: { full: 'Angeline' } }, voiceActors: [{ name: { full: 'Saori Hayami' }, image: { large: 'https://img/v.jpg' } }] }, { node: { name: { full: 'No VA' } }, voiceActors: [] }] },
    recommendations: { nodes: [{ mediaRecommendation: media(5, 'Similar Show') }] },
  }
  if (query.includes('search:')) return Promise.resolve({ ok: true, json: async () => ({ data: { Page: { media: [media(8, 'Angeline', { format: 'MOVIE' }), full] } } }) })
  return Promise.resolve({ ok: true, json: async () => ({ data: { Media: full } }) })
}
const make = () => new Anilist({ file: path.join(dir, 'anilist.json'), fetch: fakeFetch, now: () => clock })
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anilist-')); calls = []; clock = 10 * 24 * 60 * 60 * 1000; fail = false })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe('Anilist feeds', () => {
  it('lists trending then popular anime, split by movie/series, each once, with scores out of 10', async () => {
    const l = await make().lists()
    expect(l.anilistSeries.map((i) => i.title)).toEqual(['Frieren', 'Popular One'])
    expect(l.anilistMovies.map((i) => i.title)).toEqual(['Your Name'])
    expect(l.anilistSeries[0]).toMatchObject({ anilistId: 1, rating: 8.7, year: 2023, originalTitle: 'Frieren (romaji)' })
    expect(l.anilistSeries[0].altTitles).toContain('日本語')
    expect(l.anilistTrendingSeries.map((i) => i.title)).toEqual(['Frieren'])
    expect(l.anilistPopularSeries.map((i) => i.title)).toEqual(['Frieren', 'Popular One'])
    expect(l.anilistTrendingMovies.map((i) => i.title)).toEqual(['Your Name'])
  })

  it('reads once a day, keeps the saved feeds when it fails, and remembers every title for ratings', async () => {
    const t = make()
    await t.lists()
    const n = calls.length
    await t.lists()
    expect(calls).toHaveLength(n)
    clock += 2 * 24 * 60 * 60 * 1000
    fail = true
    const again = make()
    expect((await again.lists()).anilistSeries).toHaveLength(2)
    expect(again.ratingLists().anilistSeries.map((i) => i.title)).toEqual(['Frieren', 'Popular One'])
  })
})

describe('Anilist details', () => {
  it('finds an anime by name and year in one call, maps it, and never searches again', async () => {
    const t = make()
    const d = await t.details({ kind: 'series', name: 'Angeline', year: 2023 })
    expect(d).toMatchObject({
      source: 'anilist', title: 'Angeline', rating: 6.6, status: 'Ended', episodes: 13, runtime: 24, genres: ['Fantasy'],
      overview: 'A retired hero.\nThen "this".', posterUrl: 'https://img/c.jpg', backdropUrl: 'https://img/b.jpg',
      trailer: { site: 'YouTube', key: 'abc' },
      cast: [{ name: 'Saori Hayami', character: 'Angeline (voice)', photoUrl: 'https://img/v.jpg' }],
    })
    expect(d.similar.map((s) => s.title)).toEqual(['Similar Show'])
    expect(calls).toHaveLength(1)
    clock += 100 * 24 * 60 * 60 * 1000
    expect(await make().details({ kind: 'series', name: 'Angeline', year: 2023 })).toEqual(d)   // from disk, whatever its age
    expect(calls).toHaveLength(2)                                               // no search: only the read behind the old copy
    expect(calls[1].query).not.toContain('search:')
  })

  it('keeps separate matches for a movie and series with the same name and year', async () => {
    const title = { name: 'Angeline', year: 2023 }
    const t = make()
    expect(await t.details({ ...title, kind: 'series' })).toMatchObject({ anilistId: 9, kind: 'series' })
    expect(await t.details({ ...title, kind: 'movie' })).toMatchObject({ anilistId: 8, kind: 'movie' })
    expect(await make().details({ ...title, kind: 'series' })).toMatchObject({ anilistId: 9, kind: 'series' })
    expect(await make().details({ ...title, kind: 'movie' })).toMatchObject({ anilistId: 8, kind: 'movie' })
    expect(calls).toHaveLength(2)
  })

  it('has nothing when no result matches the name (and does not ask again at once)', async () => {
    const t = make()
    const title = { kind: 'series', name: 'Nobody Heard Of It', year: 2023 }
    expect(await t.details(title)).toBeNull()
    expect(await t.details(title)).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('strips AniList markup from a description', () => {
    expect(plainText('One<br><br><br>Two &amp; <b>three</b>')).toBe('One\n\nTwo & three')
  })

  it('matches a name with a subtitle the portal lacks, only with the years close', () => {
    const a = make()
    const media = [{ id: 1, format: 'TV', seasonYear: 2021, title: { english: 'Fate: Stay Night', romaji: 'Fate/stay night' }, synonyms: [] }]
    expect(a._pick(media, 'series', 'Fate', 2021)?.id).toBe(1)
    expect(a._pick(media, 'series', 'Fate', 2015)).toBeNull()
    expect(a._pick(media, 'series', 'Fate', null)).toBeNull()
  })
})
