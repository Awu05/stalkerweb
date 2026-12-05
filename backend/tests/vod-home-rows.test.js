import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { ROWS, rowOrderOf, rowsAvailable, buildRow } = require('../vod/home/rows.js')

const E = (id, o = {}) => ({ key: `vod:${id}`, id, type: 'vod', kind: 'movie', isSeries: false, name: id, year: '2020', genres: [], director: '', actors: '', rating: 0, added: '', categoryKey: 'vod:1', categoryTitle: 'MOVIES', episodes: [], screenshotUrl: null, ...o })
const W = (o = {}) => ({ progress: [], history: [], watched: [], watchedEpisodes: [], list: [], ...o })
const ctx = (entries, o = {}) => ({ entries, watch: W(), tmdbLists: null, newEpisodes: [], ...o })

describe('row order', () => {
  it('defaults to every row on, in order', () => {
    expect(rowOrderOf(undefined)).toEqual(ROWS.map((r) => ({ id: r.id, on: true })))
    expect(ROWS.map((r) => r.title)).toEqual(['Continue Watching', 'My List', 'New Episodes', 'Recommended for You', 'Trending Movies', 'Trending Series', 'Recommended Anime', 'Trending Anime', 'Trending K-Drama', 'Trending Korean Variety & Reality', 'Top Rated', 'Recently Added'])
  })
  it('keeps a saved order, drops unknown and repeated ids, appends new rows on', () => {
    const o = rowOrderOf([{ id: 'topRated', on: false }, { id: 'recentlyWatched', on: true }, { id: 'continue', on: true }, { id: 'topRated', on: true }])
    expect(o.slice(0, 2)).toEqual([{ id: 'topRated', on: false }, { id: 'continue', on: true }])
    expect(o.length).toBe(ROWS.length)
    expect(o.some(row => row.id === 'recentlyWatched')).toBe(false)
    expect(o.slice(2).every((r) => r.on)).toBe(true)
  })
})

describe('rows', () => {
  it('rows from an empty catalogue', () => {
    const c = ctx([], { watch: W({ progress: [{ key: '9', title: 'Heat', params: 'videoId=9', position: 600, duration: 6000 }], list: [{ id: '8', item: { id: '8', name: 'Up' } }], history: [{ id: '9', key: '9', title: 'Heat', params: 'videoId=9', finished: false, position: 600, duration: 6000 }] }) })
    expect(buildRow('continue', c)[0]).toMatchObject({ name: 'Heat', params: 'videoId=9', progress: 0.1, line: '90 min left' })
    expect(buildRow('mylist', c)[0]).toMatchObject({ id: '8', name: 'Up', key: 'list:movie:8' })
    for (const id of ['recommended', 'topRated', 'recentlyAdded', 'newEpisodes']) expect(buildRow(id, c)).toEqual([])
  })

  it('an episode in Continue Watching says which', () => {
    const c = ctx([], { watch: W({ progress: [{ key: 's:1:2', title: 'Dark', params: 'videoId=s&seasonId=1&episodeId=2&season=2&series=5', position: 60, duration: 3000 }] }) })
    expect(buildRow('continue', c)[0].line).toBe('S2 · E5')
  })

  it('hidden categories stay hidden in every row', () => {
    const shown = E('1', { rating: 8, name: 'Heat', year: '1995' })
    const hidden = E('2', { rating: 9, name: 'Dark', year: '2017', kind: 'series', categoryTitle: 'HIDDEN' })
    const all = [shown, hidden]
    const c = { ...ctx([shown]), byTitle: new Map(all.map((e) => [e.kind + ':' + e.id, e])),
      tmdbLists: { trendingMovies: [{ title: 'Heat', year: 1995 }], trendingSeries: [{ title: 'Dark', year: 2017 }], animeMovies: [], animeSeries: [] },
      watch: W({ list: [{ id: '2', item: { id: '2', name: 'Dark', isSeries: true } }] }) }
    for (const id of ROWS.map((r) => r.id)) expect(buildRow(id, c).some((i) => i.id === '2')).toBe(false)
  })

  it('looks up and filters a saved title by kind when provider ids overlap', () => {
    const movie = E('7', { name: 'Movie' })
    const show = E('7', { key: 'series:7', kind: 'series', isSeries: true, name: 'Show' })
    const watch = W({ list: [{ id: movie.id, item: movie }] })
    expect(buildRow('mylist', ctx([movie, show], { watch })).map(item => item.name)).toEqual(['Movie'])
    const byTitle = new Map([['movie:7', movie], ['series:7', show]])
    expect(buildRow('mylist', ctx([show], { byTitle, watch }))).toEqual([])
  })

  it('top rated is 7 and up, finished ones out, newer first on ties', () => {
    const c = ctx([E('a', { rating: 7, year: '2001' }), E('b', { rating: 7, year: '2010' }), E('c', { rating: 9 }), E('d', { rating: 6.9 }), E('e', { rating: 8 })], { watch: W({ watched: ['e'] }) })
    expect(buildRow('topRated', c).map((i) => i.id)).toEqual(['c', 'b', 'a'])
  })

  it('keeps one ranked result per title, year, and kind without dropping remakes', () => {
    const film = E('film', { name: 'The Example', year: '2021', rating: 8 })
    const duplicate = E('copy', { name: 'The  Example (2021)', year: '', rating: 9 })
    const remake = E('remake', { name: 'The Example', year: '2001', rating: 8 })
    const show = E('show', { name: 'The Example', year: '2021', kind: 'series', rating: 8 })
    const entries = [film, duplicate, remake, show]
    expect(buildRow('topRated', ctx(entries)).map(item => item.id)).toEqual(['copy', 'show', 'remake'])
    expect(buildRow('topRated', ctx(entries, { watch: W({ watched: ['film'] }) })).map(item => item.id)).toEqual(['show', 'remake'])
  })

  it('fills Recommended Anime from titles outside the general recommendations', () => {
    const shows = Array.from({ length: 42 }, (_, i) => E(String(i), {
      kind: 'series', categoryTitle: 'Anime', rating: 9, name: 'Series ' + i,
    }))
    const duplicate = { ...shows[0], id: 'copy', key: 'copy' }
    const entries = [shows[0], duplicate, ...shows.slice(1)]
    const context = ctx(entries)
    const general = buildRow('recommended', context)
    expect(general.map(item => item.id)).toEqual(shows.slice(0, 40).map(item => item.id))
    expect(buildRow('recommendedAnime', context).map(item => item.id)).toEqual(['40', '41'])
    const animeOnly = ctx(entries, { homeRows: [{ id: 'recommended', on: false }] })
    expect(buildRow('recommendedAnime', animeOnly)).toEqual(general)
  })

  it('recently added, newest first', () => {
    const c = ctx([E('a', { added: '2026-01-02 10:00:00' }), E('b', { added: '2026-03-01 00:00:00' }), E('c')])
    expect(buildRow('recentlyAdded', c).map((i) => i.id)).toEqual(['b', 'a'])
  })

  it('trending: TMDB order, only what the portal has; no TMDB, no trending rows', () => {
    const c = ctx([E('h', { name: 'Heat', year: '1995' }), E('u', { name: 'Up', year: '2009' })], { tmdbLists: { trendingMovies: [{ title: 'Up', year: 2009 }, { title: 'Missing', year: 2020 }, { title: 'Heat', year: 1995 }], trendingSeries: [], animeMovies: [], animeSeries: [] } })
    expect(buildRow('trendingMovies', c).map((i) => i.id)).toEqual(['u', 'h'])
    expect(rowsAvailable(ctx([])).has('trendingMovies')).toBe(false)
    expect(rowsAvailable(c).has('trendingMovies')).toBe(true)
  })

  it('uses only available TMDB candidates for both recommendation rows', () => {
    const movie = E('movie', { name: 'Matched Movie' })
    const show = E('show', { name: 'Matched Show', kind: 'series' })
    const anime = E('anime', { name: 'Matched Anime', kind: 'series' })
    const local = E('local', { name: 'Local Anime', rating: 9, categoryTitle: 'Anime' })
    const c = ctx([movie, show, anime, local], {
      watch: W({ watched: [show.id] }),
      tmdbLists: {
        popularMovies: [{ title: movie.name }, { title: 'Unavailable' }],
        popularSeries: [{ title: show.name }],
        animeMovies: [],
        animeSeries: [{ title: anime.name }, { title: 'Uncached Anime' }],
      },
    })
    expect(buildRow('recommended', c).map((item) => item.id)).toEqual([movie.id])
    expect(buildRow('recommendedAnime', c).map((item) => item.id)).toEqual([anime.id])
    expect(buildRow('trendingAnime', c).map((item) => item.id)).toEqual([anime.id])
    const drama = E('kd', { name: 'Crash Landing on You', kind: 'series', isSeries: true, year: '2019' })
    const withDrama = ctx([...c.entries, drama], { tmdbLists: { kdramaSeries: [{ title: 'Crash Landing on You', originalTitle: '사랑의 불시착', year: 2019 }, { title: 'Not In Catalogue', year: 2020 }] } })
    expect(buildRow('trendingKdrama', withDrama).map((item) => item.id)).toEqual(['kd'])
    expect(buildRow('trendingKdrama', ctx([drama])).map((item) => item.id)).toEqual([])
  })

  it('trending Korean variety is the TMDB list matched to series', () => {
    const show = E('rm', { name: 'Running Man', kind: 'series', isSeries: true, year: '2010' })
    const c = ctx([show], { tmdbLists: { kvarietySeries: [{ title: 'Running Man', originalTitle: '런닝맨', year: 2010 }] } })
    expect(buildRow('trendingKvariety', c).map((item) => item.id)).toEqual(['rm'])
  })

  it('anime rows put AniList first and add what only TMDB has, by any of its AniList names; AniList alone is enough', () => {
    const tmdbShow = E('t', { name: 'Tmdb Anime', kind: 'series', isSeries: true, year: '2022' })
    const aniShow = E('a', { name: 'Sousou no Frieren', kind: 'series', isSeries: true, year: '2023' })
    const aniMovie = E('m', { name: 'Kimi no Na wa', year: '2016' })
    const lists = {
      animeSeries: [{ title: 'Tmdb Anime', year: 2022 }],
      animeMovies: [],
    }
    const anilistLists = {
      anilistTrendingSeries: [{ title: 'Frieren: Beyond Journeys End', originalTitle: 'Sousou no Frieren', altTitles: ['葬送のフリーレン'], year: 2023 }, { title: 'Tmdb Anime', year: 2022 }],
      anilistTrendingMovies: [{ title: 'Your Name.', originalTitle: 'Kimi no Na wa.', altTitles: [], year: 2016 }],
    }
    const entries = [aniShow, tmdbShow, aniMovie]
    const both = buildRow('trendingAnime', ctx(entries, { tmdbLists: lists, anilistLists })).map((i) => i.id)
    expect(both).toEqual(['a', 'm', 't'])   // series and movies alternate, AniList's first within each
    const only = buildRow('trendingAnime', ctx(entries, { anilistLists })).map((i) => i.id)
    expect(only.sort()).toEqual(['a', 'm', 't'])
    expect([...rowsAvailable({ anilist: true })]).toContain('trendingAnime')
    expect([...rowsAvailable({})]).not.toContain('trendingAnime')
  })

  it('recommended anime comes from AniList first, TMDB fills what is missing, nobody twice; recommended for you also draws on AniList', () => {
    const mk = (id, name, extra = {}) => E(id, { name, kind: 'series', isSeries: true, year: '2023', genres: ['Anime'], ...extra })
    const a = mk('a', 'Only AniList'), both = mk('b', 'In Both'), t = mk('t', 'Only TMDB')
    const c = ctx([a, both, t, mk('x', 'Unlisted')], {
      tmdbLists: { popularMovies: [], popularSeries: [], animeMovies: [], animeSeries: [{ title: 'In Both', year: 2023 }, { title: 'Only TMDB', year: 2023 }] },
      anilistLists: { anilistPopularSeries: [{ title: 'Only AniList', year: 2023 }, { title: 'In Both', year: 2023 }], anilistPopularMovies: [], anilistTrendingSeries: [], anilistTrendingMovies: [] },
    })
    // With Recommended for You on, its AniList picks are left out of the anime row, as before.
    expect(buildRow('recommendedAnime', c).map((i) => i.id)).toEqual(['t'])
    c.homeRows = [{ id: 'recommended', on: false }]
    const ids = buildRow('recommendedAnime', c).map((i) => i.id)
    expect(ids.slice().sort()).toEqual(['a', 'b', 't'])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.indexOf('t')).toBe(2)                       // TMDB's extra comes after AniList's
    expect(buildRow('recommended', c).map((i) => i.id)).toContain('a')
  })

  it('fills the general recommendations from AniList before higher-rated TMDB matches', () => {
    const ani = E('ani', { name: 'AniList Pick', rating: 7 })
    const trending = E('trend', { name: 'Trending Pick', rating: 6 })
    const tmdb = E('tmdb', { name: 'TMDB Pick', rating: 9 })
    const c = ctx([ani, trending, tmdb], {
      anilistLists: { anilistPopularMovies: [{ title: ani.name }], anilistTrendingMovies: [{ title: trending.name }] },
      tmdbLists: { popularMovies: [{ title: tmdb.name }, { title: ani.name }] },
    })
    expect(buildRow('recommended', c, { limit: 2 }).map((item) => item.id)).toEqual(['ani', 'trend'])
    expect(buildRow('recommended', c).map((item) => item.id)).toEqual(['ani', 'trend', 'tmdb'])
  })

  it('recommends local anime when every feed match is already watched', () => {
    const seen = E('seen', { name: 'Seen Anime', genres: ['Anime'] })
    const unseen = E('unseen', { name: 'Unseen Anime', genres: ['Anime'] })
    const c = ctx([seen, unseen], {
      watch: W({ watched: [seen.id] }),
      anilistLists: { anilistPopularMovies: [{ title: seen.name }] },
    })
    expect(buildRow('recommendedAnime', c).map((item) => item.id)).toEqual(['unseen'])
  })

  it('uses catalog recommendations when TMDB matches are exhausted', () => {
    const local = E('local', { name: 'Local Anime', categoryTitle: 'Anime' })
    const watched = E('seen', { name: 'Seen Title' })
    const c = ctx([local, watched], {
      watch: W({ watched: [watched.id] }),
      tmdbLists: { popularMovies: [{ title: watched.name }], animeMovies: [{ title: 'Uncached Anime' }] },
    })
    expect(buildRow('recommended', c).map((item) => item.id)).toEqual([local.id])
    expect(buildRow('recommendedAnime', c).map((item) => item.id)).toEqual([local.id])
  })

  it('keeps the anime row if its only eligible TMDB match appears in the general preview', () => {
    const anime = E('anime', { name: 'Matched Anime', kind: 'series' })
    const c = ctx([anime], { tmdbLists: { popularSeries: [{ title: anime.name }], animeSeries: [{ title: anime.name }] } })
    expect(buildRow('recommendedAnime', c).map((item) => item.id)).toEqual([anime.id])
  })

  it('limits the preview to 40 and pages the same ranking in See All', () => {
    const c = ctx(Array.from({ length: 90 }, (_, i) => E(String(i), { rating: 8 })))
    const preview = buildRow('topRated', c)
    expect(preview.length).toBe(40)
    const rest = buildRow('topRated', c, { offset: 40, limit: 50 })
    expect([...preview, ...rest].map((item) => Number(item.id))).toEqual(c.entries.map((_, i) => i))
  })
})
