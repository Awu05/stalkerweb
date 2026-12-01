import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { stripAccents, compareText, foldWithTable, fallbackCompare, FOLD_RANGES } = require('../lib/text.js')

// Solo's Node has no ICU (no Intl, a normalize() that changes nothing): the
// fallbacks must do what ICU does here, on this Node, which has it.
const ch = (n) => String.fromCharCode(n)
const MARKS = new RegExp(`[${ch(0x300)}-${ch(0x36f)}]`, 'g')

describe('stripAccents', () => {
  it('folds the way NFD does', () => {
    expect(stripAccents('Fútbol Ñandú Crème brûlée')).toBe('Futbol Nandu Creme brulee')
  })

  it("has a table that matches NFD for every letter it covers", () => {
    const wrong = []
    for (const [from, to] of FOLD_RANGES) {
      for (let c = from; c <= to; c++) {
        const want = ch(c).normalize('NFD').replace(MARKS, '')
        if (foldWithTable(ch(c)) !== want) wrong.push(`U+${c.toString(16)}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('drops combining accents written apart, as NFD does', () => {
    expect(foldWithTable(`Cafe${ch(0x301)}`)).toBe('Cafe')
  })
})

describe('compareText', () => {
  const names = ['Zoë', 'zoe', 'Alpha', 'alpha 2', 'alpha 10', 'Ärger', 'Bravo', 'bravo', 'Episode 9', 'Episode 10',
    'Épisode 1', 'The Office', 'the office 2', 'Ñandú', 'nandu 3', 'Charlie 02', 'charlie 1', '24', '7 Days', 'Ep. 3']

  for (const options of [{}, { sensitivity: 'base' }, { numeric: true, sensitivity: 'base' }]) {
    it(`sorts without ICU as ICU does: ${JSON.stringify(options)}`, () => {
      const collator = new Intl.Collator(undefined, options)
      const byIcu = [...names].sort((a, b) => collator.compare(a, b))
      const byFallback = [...names].sort((a, b) => fallbackCompare(a, b, options))
      expect(byFallback).toEqual(byIcu)
    })
  }

  it('uses the fallback on a Node without Intl', () => {
    const intl = globalThis.Intl
    try {
      delete globalThis.Intl
      expect(compareText('Ep 9', 'ep 10', { numeric: true, sensitivity: 'base' })).toBeLessThan(0)
      expect(compareText('Zoë', 'zoe', { sensitivity: 'base' })).toBe(0)
    } finally {
      globalThis.Intl = intl
    }
  })

  it('is localeCompare where Intl is there', () => {
    expect(Math.sign(compareText('a', 'B'))).toBe(Math.sign('a'.localeCompare('B')))
    expect(Math.sign(compareText('x9', 'x10', { numeric: true }))).toBe(-1)
  })
})
