import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { normalizeTitle, yearOf, matchToCatalog } = require('../vod/home/titleMatch.js')

const e = (name, year, kind, key = name) => ({ key, name, year: year ? String(year) : '', kind })

describe('normalizeTitle', () => {
  it('drops the portal\'s tags, accents and punctuation', () => {
    expect(normalizeTitle('EN - The Office (US) [MULTI] 4K')).toBe('the office us')
    expect(normalizeTitle('|FR| Lupin')).toBe('lupin')
    expect(normalizeTitle('Amélie: HD')).toBe('amelie')
    expect(normalizeTitle('Fast & Furious (2009)')).toBe('fast and furious')
    expect(normalizeTitle('[EN] Shōgun')).toBe('shogun')
  })
})

describe('yearOf', () => {
  it('reads the year field, else a year in the name', () => {
    expect(yearOf({ name: 'Heat', year: '1995' })).toBe(1995)
    expect(yearOf({ name: 'Heat (1995)', year: '' })).toBe(1995)
    expect(yearOf({ name: 'Heat', year: '' })).toBeNull()
  })
})

describe('matchToCatalog', () => {
  it('matches by title or original title, in TMDB order, years within one', () => {
    const entries = [e('EN - Shogun (2024)', 2024, 'series', 's24'), e('Shogun', 1980, 'series', 's80'), e('Nope', 2022, 'movie', 'nope'), e('Dark', 2017, 'series', 'dark')]
    const tmdb = [{ title: 'Dark', originalTitle: 'Dark', year: 2017 }, { title: 'Shōgun', originalTitle: 'SHOGUN', year: 2024 }, { title: 'Missing', year: 2020 }]
    expect(matchToCatalog(tmdb, entries, 'series').map((x) => x.key)).toEqual(['dark', 's24'])
  })

  it('kind must agree, and an entry is used once', () => {
    const entries = [e('Nope', 2022, 'movie', 'nope')]
    expect(matchToCatalog([{ title: 'Nope', year: 2022 }], entries, 'series')).toEqual([])
    expect(matchToCatalog([{ title: 'Nope', year: 2022 }, { title: 'Nope', year: 2022 }], entries, 'movie').length).toBe(1)
  })

  it('matches a Japanese catalogue title by the original name', () => {
    const entries = [e('呪術廻戦 [HD]', 2020, 'series')]
    expect(matchToCatalog([{ title: 'Jujutsu Kaisen', originalTitle: '呪術廻戦', year: 2020 }], entries, 'series')).toEqual(entries)
  })

  it('a missing year on either side still matches', () => {
    expect(matchToCatalog([{ title: 'Heat', year: null }], [e('Heat', 1995, 'movie')], 'movie').length).toBe(1)
    expect(matchToCatalog([{ title: 'Heat', year: 1995 }], [e('Heat', null, 'movie')], 'movie').length).toBe(1)
  })

  it('matches titles with quality tags after their year and rejects mismatched years', () => {
    const entry = e('Catalog Movie (2025) 4K [MULTI]', null, 'movie')
    expect(yearOf(entry)).toBe(2025)
    expect(matchToCatalog([{ title: 'Catalog Movie', year: 2025 }], [entry], 'movie')).toEqual([entry])
    expect(matchToCatalog([{ title: 'Catalog Movie', year: 2019 }], [entry], 'movie')).toEqual([])
  })
})
