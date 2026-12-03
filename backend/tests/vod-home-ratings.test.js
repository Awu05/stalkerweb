import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { applyTmdbRatings } = require('../vod/home/ratings.js')

const E = (id, name, o = {}) => ({ key: `vod:${id}`, id, kind: 'movie', name, year: '2000', rating: 9.9, ...o })
const T = (title, year, rating) => ({ title, originalTitle: title, year, rating })

describe('applyTmdbRatings', () => {
  it('replaces the portal rating with TMDB, and zeroes titles TMDB does not list', () => {
    const entries = [E('1', 'EN - Heat [MULTI]', { year: '1995' }), E('2', 'Unlisted')]
    applyTmdbRatings(entries, { popularMovies: [T('Heat', 1995, 7.9)] })
    expect(entries.map((e) => e.rating)).toEqual([7.9, 0])
  })

  it('matches by kind and a year within one', () => {
    const entries = [E('1', 'Dark', { kind: 'series', year: '2017' }), E('2', 'Dark', { year: '2017' }), E('3', 'Dark', { kind: 'series', year: '2005' })]
    applyTmdbRatings(entries, { popularSeries: [T('Dark', 2018, 8.4)] })
    expect(entries.map((e) => e.rating)).toEqual([8.4, 0, 0])
  })

  it('covers alternates and puts the portal rating back without lists', () => {
    const entry = E('1', 'Heat', { year: '1995', rating: 6, alternates: [E('1', 'Heat', { year: '1995', rating: 5 })] })
    const entries = [entry]
    applyTmdbRatings(entries, { topRatedMovies: [T('Heat', 1995, 8)] })
    expect([entry.rating, entry.alternates[0].rating]).toEqual([8, 8])
    applyTmdbRatings(entries, null, { strict: false })
    expect([entry.rating, entry.alternates[0].rating]).toEqual([6, 5])
  })

  it('only uses portal scores with an empty cache when strict mode is disabled', () => {
    const entries = [E('1', 'Heat')]
    applyTmdbRatings(entries, null, { strict: false })
    expect(entries[0].rating).toBe(9.9)
    applyTmdbRatings(entries, null)
    expect(entries[0].rating).toBe(0)
    applyTmdbRatings(entries, null, { strict: false })
    expect(entries[0].rating).toBe(9.9)
  })
})

describe('applyTmdbRatings with AniList', () => {
  const anime = (id, name, o = {}) => ({ key: `series:${id}`, id, kind: 'series', name, year: '2023', rating: 9.9, genres: ['Anime'], ...o })
  const live = (id, name, o = {}) => ({ key: `series:${id}`, id, kind: 'series', name, year: '2023', rating: 9.9, genres: ['Drama'], ...o })

  it("for an anime AniList's rating wins and TMDB's fills in; any other title is TMDB's", () => {
    const entries = [anime('1', 'Frieren'), anime('2', 'Tmdb Only Anime'), live('3', 'Death Note')]
    applyTmdbRatings(entries, {
      popularSeries: [{ title: 'Frieren', year: 2023, rating: 8.9 }, { title: 'Tmdb Only Anime', year: 2023, rating: 6.1 }, { title: 'Death Note', year: 2023, rating: 5.5 }],
      anilistSeries: [{ title: 'Frieren', year: 2023, rating: 9.1 }, { title: 'Death Note', year: 2023, rating: 8.7 }],
    })
    expect(entries.map((e) => e.rating)).toEqual([9.1, 6.1, 5.5])
  })

  it('a title only AniList lists is still rated by it, whatever it is filed under', () => {
    const entries = [live('1', 'Odd Filing')]
    applyTmdbRatings(entries, { anilistSeries: [{ title: 'Odd Filing', year: 2023, rating: 7.7 }] })
    expect(entries[0].rating).toBe(7.7)
  })

  it('without a TMDB key (not strict) titles AniList does not rate keep the portal rating', () => {
    const entries = [anime('1', 'Frieren'), live('2', 'Sitcom')]
    applyTmdbRatings(entries, { anilistSeries: [{ title: 'Frieren', year: 2023, rating: 9.1 }] }, { strict: false })
    expect(entries.map((e) => e.rating)).toEqual([9.1, 9.9])
  })
})
