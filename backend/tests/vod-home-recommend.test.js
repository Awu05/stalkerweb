import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { tasteOf, recommend, isAnime, seenIds } = require('../vod/home/recommend.js')

const E = (id, cat, extra = {}) => ({ key: `series:${id}`, id, kind: 'series', name: id, year: '2015', genres: ['Drama'], director: '', actors: '', rating: 7, categoryKey: `series:${cat}`, categoryTitle: cat, ...extra })
const watch = (o = {}) => ({ progress: [], history: [], watched: [], watchedEpisodes: [], list: [], ...o })
const byId = (entries) => new Map(entries.map((e) => [e.id, e]))

describe('recommend', () => {
  it('prefers the categories the viewer watches from', () => {
    const entries = [E('a', 'ENGLISH TV SHOWS'), E('b', 'ENGLISH TV SHOWS'), E('fr', 'FRENCH TV SHOWS'), E('en', 'ENGLISH TV SHOWS')]
    const w = watch({ watched: ['a', 'b'] })
    expect(recommend(entries, w, tasteOf(w, byId(entries))).map((e) => e.id)).toEqual(['en', 'fr'])
  })

  it('leaves out what the viewer finished, is watching, watched, or saved', () => {
    const entries = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => E(id, 'SHOWS'))
    const w = watch({ watched: ['a'], progress: [{ key: 'b:1:2' }], history: [{ id: 'c' }], list: [{ id: 'd', item: { id: 'd' } }] })
    expect(seenIds(w)).toEqual(new Set(['a', 'b', 'c', 'd']))
    expect(recommend(entries, w, tasteOf(w, byId(entries))).map((e) => e.id).sort()).toEqual(['e', 'f'])
  })

  it('with too little taste, the best rated first', () => {
    const entries = [E('x', 'S', { rating: 6 }), E('y', 'S', { rating: 9 }), E('z', 'S', { rating: 8 })]
    expect(recommend(entries, watch(), tasteOf(watch(), byId(entries))).map((e) => e.id)).toEqual(['y', 'z', 'x'])
  })

  it('only narrows the candidates, and limit caps them', () => {
    const entries = Array.from({ length: 60 }, (_, i) => E(String(i), 'S'))
    expect(recommend(entries, watch(), tasteOf(watch(), byId(entries)), { limit: 40 }).length).toBe(40)
    expect(recommend(entries, watch(), tasteOf(watch(), byId(entries)), { only: (e) => e.id === '7' }).map((e) => e.id)).toEqual(['7'])
  })
})

describe('isAnime', () => {
  it('by TMDB, by category or genre name — never for Animation alone', () => {
    expect(isAnime(E('f', 'ENGLISH TV SHOWS', { genres: ['Animation', 'Comedy'] }))).toBe(false)
    expect(isAnime(E('n', 'ANIME MOVIES/SERIES (PG)'))).toBe(true)
    expect(isAnime(E('g', 'SHOWS', { genres: ['Anime'] }))).toBe(true)
    expect(isAnime(E('t', 'SHOWS'), new Set(['series:t']))).toBe(true)
  })
})
