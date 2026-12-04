import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { isAdult, ADULT_PATTERNS, NOT_ADULT } = require('../lib/exportFilter')

const listIn = (src, name) => {
  const start = src.indexOf('[', src.indexOf(name + ' ='))
  const body = src.slice(start, src.indexOf(']', start))
  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1])
}
const frontend = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/lib/adultFilter.js'), 'utf8')

describe('adult filter', () => {
  it('uses the same word lists in the web app and the server', () => {
    expect(listIn(frontend, 'ADULT_PATTERNS')).toEqual(ADULT_PATTERNS)
    expect(listIn(frontend, 'NOT_ADULT')).toEqual(NOT_ADULT)
  })

  it('catches the adult names this provider uses', () => {
    for (const n of ['ADULT | ENGLISH 18+', 'ADULT | INDIAN 18+', 'LIVE- ADULT', 'R-18-CH', 'OnlyFans 18', 'Playboy TV']) {
      expect(isAdult(n), n).toBe(true)
    }
  })

  it('leaves alone names that only contain the word adult', () => {
    for (const n of ['Adult Swim', '24x7 Stingray Adult Alternative', 'Young Adult Fiction', 'ENGLISH | KIDS', 'Magic Mike XXL']) {
      expect(isAdult(n), n).toBe(false)
    }
    expect(isAdult('Adult Swim XXX')).toBe(true)
  })
})
