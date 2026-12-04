import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { baseTitle, cleanTitle, compactTitle, numeralSpellings, normalizeTitle, yearOf, matchToCatalog } = require('../vod/home/titleMatch.js')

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

  it('cleanTitle drops the portal tags and year but keeps the name as written', () => {
    expect(cleanTitle("EN - Betty's Revenge (2026) [MULTI] 4K")).toBe("Betty's Revenge")
  })

  it('treats a name with and without its apostrophe as the same', () => {
    expect(normalizeTitle("Betty's Revenge (2026)")).toBe(normalizeTitle('Bettys Revenge'))
    expect(normalizeTitle('Grey’s Anatomy')).toBe('greys anatomy')
  })

  it('drops release tags in brackets, before or after the year', () => {
    expect(cleanTitle('Josephine (PREDVD) (2026)')).toBe('Josephine')
    expect(cleanTitle('Josephine (2026) (PREDVD)')).toBe('Josephine')
    expect(cleanTitle('Heat (1080p) [MULTI]')).toBe('Heat')
    expect(yearOf({ name: 'Josephine (PREDVD) (2026)' })).toBe(2026)
    expect(yearOf({ name: 'Josephine (2026) (PREDVD)' })).toBe(2026)
    // Meaningful brackets stay.
    expect(cleanTitle('The Office (US)')).toBe('The Office (US)')
  })

  it('compactTitle makes punctuation and spacing differences disappear', () => {
    const same = ["A Dog's Perfect Christmas", 'A Dog’s Perfect Christmas', 'A Dogʼs Perfect Christmas', 'A Dogs Perfect Christmas (2026) [MULTI]']
    expect(new Set(same.map(compactTitle)).size).toBe(1)
    expect(compactTitle('Spider-Man')).toBe(compactTitle('Spiderman'))
    expect(compactTitle('Spider-Man')).not.toBe(compactTitle('Spider Woman'))
  })

  it('baseTitle is the name before a subtitle, and only a colon or a spaced dash starts one', () => {
    expect(baseTitle('How to Talk Australians: The Movie')).toBe(compactTitle('How to Talk Australians'))
    expect(baseTitle('Fate - Stay Night')).toBe('fate')
    expect(baseTitle('Scream 2')).toBe('')
    expect(baseTitle('Spider-Man')).toBe('')
  })

  it('treats Roman numerals II to IX as the digits, and leaves I, V and X alone', () => {
    expect(compactTitle('Deathgasm 2: Goremageddon')).toBe(compactTitle('Deathgasm II: Goremageddon'))
    expect(compactTitle('Rocky IV')).toBe(compactTitle('Rocky 4'))
    expect(compactTitle('I, Robot')).not.toBe(compactTitle('1 Robot'))
    expect(compactTitle('Malcolm X')).toBe('malcolmx')
    expect(compactTitle('Mixed')).toBe('mixed')
    expect(compactTitle('Rocky II')).not.toBe(compactTitle('Rocky 3'))
  })

  it('numeralSpellings swaps the numerals for searching', () => {
    expect(numeralSpellings('Deathgasm 2: Goremageddon')).toEqual(['Deathgasm II: Goremageddon'])
    expect(numeralSpellings('Deathgasm II: Goremageddon')).toEqual(['Deathgasm 2: Goremageddon'])
    expect(numeralSpellings('Blade Runner 2049')).toEqual([])
    expect(numeralSpellings('Heat')).toEqual([])
  })
})
