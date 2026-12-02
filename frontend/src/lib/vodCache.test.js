import { describe, it, expect } from 'vitest'
import { vodCacheLine } from './vodCache'

const HOUR = 60 * 60 * 1000
const NOW = 1_800_000_000_000
const saved = { movies: 12340, series: 6921, channels: 3210 }

// Settings → Connection → Movies & series: the saved lists, said in one line.
describe('vodCacheLine', () => {
  it('while refreshing, says how far it has got', () => {
    expect(vodCacheLine({ running: true, done: 12, total: 40, saved }, NOW)).toBe('Refreshing 12 of 40 categories…')
  })

  it('says what is saved, when it was refreshed, and when it will be again', () => {
    expect(vodCacheLine({ running: false, lastRefreshAt: NOW - 3 * HOUR, nextAt: NOW + 21 * HOUR, saved }, NOW))
      .toBe('Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 3 h ago · next in 21 h')
  })

  it('says when it has never been refreshed', () => {
    expect(vodCacheLine({ running: false, lastRefreshAt: null, nextAt: null, saved: { movies: 0, series: 0, channels: 0 } }, NOW))
      .toBe('Saved: 0 movies, 0 series titles, 0 channels · not refreshed yet')
  })

  it('says when a refresh is due', () => {
    expect(vodCacheLine({ running: false, lastRefreshAt: NOW - 26 * HOUR, nextAt: NOW - 2 * HOUR, saved }, NOW))
      .toBe('Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 1 d ago · due now')
  })

  it('counts minutes for a recent refresh', () => {
    expect(vodCacheLine({ running: false, lastRefreshAt: NOW - 5 * 60 * 1000, nextAt: NOW + 23 * HOUR, saved }, NOW))
      .toBe('Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 5 min ago · next in 23 h')
  })
})
