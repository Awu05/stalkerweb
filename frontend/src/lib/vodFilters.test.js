import { describe, it, expect } from 'vitest'
import { NO_FILTERS, filtersActive, applyVodFilters, sortVodItems, filterOptions, decadeOf, needsListing, portalSort, isSortId } from './vodFilters'

const now = Date.parse('2026-10-09T12:00:00')
const t = (id, extra) => ({ id, name: `Title ${id}`, year: '', genres: [], rating: 0, isHD: false, added: '', ...extra })
const items = [
  t('1', { name: 'Zodiac', year: '2007', genres: ['Crime', 'Drama'], rating: 7.7, isHD: true, added: '2026-10-05 10:00:00' }),
  t('2', { name: 'Arrival', year: '2016', genres: ['Drama', 'Sci-Fi'], rating: 7.9, added: '2026-08-01 10:00:00' }),
  t('3', { name: 'Alien', year: '1979', genres: ['Horror'], rating: 8.5, isHD: true, added: '2026-10-08 10:00:00' }),
  t('4', { name: 'Title 10', year: '' }),
  t('5', { name: 'Title 9', year: '2021' }),
]
const ids = (list) => list.map((x) => x.id)

describe('applyVodFilters', () => {
  it('keeps everything with no filters', () => {
    expect(filtersActive(NO_FILTERS)).toBe(false)
    expect(ids(applyVodFilters(items, NO_FILTERS, { now }))).toEqual(['1', '2', '3', '4', '5'])
  })

  it('filters by genre, decade, rating, recently added and HD — together', () => {
    const f = (x) => ids(applyVodFilters(items, { ...NO_FILTERS, ...x }, { now }))
    expect(f({ genre: 'Drama' })).toEqual(['1', '2'])
    expect(f({ year: '2000s' })).toEqual(['1'])
    expect(f({ year: 'Older' })).toEqual(['3'])
    expect(f({ year: '2016' })).toEqual(['2'])
    expect(f({ minRating: 7.8 })).toEqual(['2', '3'])
    expect(f({ addedDays: 7 })).toEqual(['1', '3'])
    expect(f({ hd: true })).toEqual(['1', '3'])
    expect(f({ genre: 'Drama', hd: true })).toEqual(['1'])
  })

  it('leaves out titles already started or watched, and matches the search', () => {
    expect(ids(applyVodFilters(items, { ...NO_FILTERS, unwatched: true }, { now, watched: new Set(['1', '3']) }))).toEqual(['2', '4', '5'])
    expect(ids(applyVodFilters(items, NO_FILTERS, { now, search: 'ali' }))).toEqual(['3'])
  })
})

describe('sortVodItems', () => {
  it('sorts A–Z with numbers in order, or newest first', () => {
    expect(ids(sortVodItems(items, 'name'))).toEqual(['3', '2', '5', '4', '1'])
    expect(ids(sortVodItems(items, 'added')).slice(0, 3)).toEqual(['3', '1', '2'])
  })
})

describe('filterOptions', () => {
  it('offers what the titles have', () => {
    expect(filterOptions(items)).toMatchObject({
      genres: ['Crime', 'Drama', 'Horror', 'Sci-Fi'],
      years: ['2021', '2016', '2007', '1979'],   // few years: each one
      hasRating: true,
      hasHD: true,
    })
  })

  it('offers no genre or rating when the portal sends none', () => {
    expect(filterOptions([t('1', { year: '2020' })])).toMatchObject({ genres: [], hasRating: false, hasHD: false })
  })
})

describe('decadeOf', () => {
  it('groups years by decade, everything before 1980 as Older', () => {
    expect(decadeOf('2026')).toBe('2020s')
    expect(decadeOf('1985')).toBe('1980s')
    expect(decadeOf('1979')).toBe('Older')
    expect(decadeOf('')).toBe(null)
  })
})

describe('year choices', () => {
  const years = (...ys) => ys.map((y, i) => t(String(i), { year: String(y) }))

  it('lists each year when there are only a few — a category of new releases', () => {
    expect(filterOptions(years(2026, 2025, 2026, 2024)).years).toEqual(['2026', '2025', '2024'])
  })

  it('lists decades when the years are many', () => {
    const many = years(...Array.from({ length: 30 }, (_, i) => 1990 + i))
    expect(filterOptions(many).years).toEqual(['2010s', '2000s', '1990s'])
  })

  it('filters by a single year, or by a decade', () => {
    const list = years(2026, 2025, 2016)
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, year: '2025' }, { now }))).toEqual(['1'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, year: '2020s' }, { now }))).toEqual(['0', '1'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, year: 'Older' }, { now }))).toEqual([])
  })
})

describe('country, kind and length', () => {
  const list = [
    t('1', { name: 'Accel World', country: 'Japan', isSeries: true, durationMin: 0 }),
    t('2', { name: 'Akira', country: 'Japan, United States of America', isSeries: false, durationMin: 124 }),
    t('3', { name: 'Paddington', country: 'United Kingdom', isSeries: false, durationMin: 95 }),
    t('4', { name: 'Shorts', country: '', isSeries: false, durationMin: 80 }),
  ]
  it('matches any one of the title countries', () => {
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, country: 'Japan' }))).toEqual(['1', '2'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, country: 'United States of America' }))).toEqual(['2'])
  })
  it('filters movies from series', () => {
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, kind: 'series' }))).toEqual(['1'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, kind: 'movie' }))).toEqual(['2', '3', '4'])
  })
  it('filters by length, leaving out titles with no running time', () => {
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, length: 'short' }))).toEqual(['4'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, length: 'medium' }))).toEqual(['3'])
    expect(ids(applyVodFilters(list, { ...NO_FILTERS, length: 'long' }))).toEqual(['2'])
  })
  it('counts as active, and the options list them', () => {
    expect(filtersActive({ ...NO_FILTERS, country: 'Japan' })).toBe(true)
    expect(filtersActive({ ...NO_FILTERS, kind: 'movie' })).toBe(true)
    expect(filtersActive({ ...NO_FILTERS, length: 'long' })).toBe(true)
    expect(filterOptions(list)).toMatchObject({ countries: ['Japan', 'United Kingdom', 'United States of America'], hasBothKinds: true, hasDuration: true })
  })
})

describe('search', () => {
  it('also matches the cast and the director', () => {
    const list = [
      t('1', { name: 'Accel World', actors: 'Yurika Kubo, Yutaka Nakano', director: '' }),
      t('2', { name: 'Akira', actors: '', director: 'Katsuhiro Otomo' }),
    ]
    expect(ids(applyVodFilters(list, NO_FILTERS, { search: 'nakano' }))).toEqual(['1'])
    expect(ids(applyVodFilters(list, NO_FILTERS, { search: 'otomo' }))).toEqual(['2'])
    expect(ids(applyVodFilters(list, NO_FILTERS, { search: 'akira' }))).toEqual(['2'])
  })
})

describe('more sorts', () => {
  const list = [
    t('1', { name: 'B', year: '2010', rating: 6, durationMin: 100 }),
    t('2', { name: 'A', year: '2020', rating: 8, durationMin: 80 }),
    t('3', { name: 'C', year: '', rating: 0, durationMin: 0 }),
    t('4', { name: 'D', year: '1999', rating: 7, durationMin: 130 }),
  ]
  it('sorts by year, rating and length, titles with no value last', () => {
    expect(ids(sortVodItems(list, 'year'))).toEqual(['2', '1', '4', '3'])
    expect(ids(sortVodItems(list, 'yearOld'))).toEqual(['4', '1', '2', '3'])
    expect(ids(sortVodItems(list, 'rating'))).toEqual(['2', '4', '1', '3'])
    expect(ids(sortVodItems(list, 'length'))).toEqual(['2', '1', '4', '3'])
    expect(ids(sortVodItems(list, 'lengthDesc'))).toEqual(['4', '1', '2', '3'])
    expect(ids(sortVodItems(list, 'nameDesc'))).toEqual(['4', '3', '1', '2'])
  })
  it('knows which sorts the portal can do', () => {
    expect(needsListing('name')).toBe(false)
    expect(needsListing('added')).toBe(false)
    expect(needsListing('rating')).toBe(true)
    expect(portalSort('rating')).toBe('name')
    expect(portalSort('added')).toBe('added')
    expect(isSortId('year')).toBe(true)
    expect(isSortId('nope')).toBe(false)
  })
})
