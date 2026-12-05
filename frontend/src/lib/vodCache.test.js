import { describe, it, expect } from 'vitest'
import { vodCacheLine } from './vodCache'

const HOUR = 60 * 60 * 1000
const NOW = 1_800_000_000_000
const saved = { movies: 12340, series: 6921, channels: 3210 }

// Settings → Connection → Movies & series: the saved lists, said in one line.
describe('vodCacheLine', () => {
  it('while refreshing, says how far it has got', () => {
    expect(vodCacheLine({ running: true, done: 12, total: 40, saved }, NOW)).toBe('Refreshing 12 of 40 lists…')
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

  it('shows when automatic refresh is off', () => {
    expect(vodCacheLine({ scheduleEnabled: false, lastRefreshAt: NOW - HOUR, nextAt: null, saved }, NOW))
      .toBe('Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 1 h ago · automatic refresh off')
  })

  it('counts minutes for a recent refresh', () => {
    expect(vodCacheLine({ running: false, lastRefreshAt: NOW - 5 * 60 * 1000, nextAt: NOW + 23 * HOUR, saved }, NOW))
      .toBe('Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 5 min ago · next in 23 h')
  })
})

// Lists read again one by one (not a full pass), and the last failure.
describe('vodCacheLine while lists are read again', () => {
  it('says how many categories are being updated', () => {
    expect(vodCacheLine({ running: false, refreshing: { channels: false, categories: 2 }, saved }, NOW)).toBe('Updating 2 categories…')
    expect(vodCacheLine({ running: false, refreshing: { channels: true, categories: 1 }, saved }, NOW)).toBe('Updating channels and 1 category…')
    expect(vodCacheLine({ running: false, refreshing: { channels: true, categories: 0 }, saved }, NOW)).toBe('Updating channels…')
  })
})

describe('vodCacheError', () => {
  it('says what failed, when and why', async () => {
    const { vodCacheError } = await import('./vodCache')
    expect(vodCacheError({ lastError: { at: NOW - 2 * HOUR, what: 'Series → Reality', message: 'portal timeout' } }, NOW))
      .toBe('Last refresh failed 2 h ago: Series → Reality: portal timeout')
    expect(vodCacheError({ lastError: null }, NOW)).toBeNull()
  })
})

describe('newRefreshError', () => {
  it('is the last failure only if this device has not shown it yet', async () => {
    const { newRefreshError } = await import('./vodCache')
    const lastError = { at: 5000, what: 'Channels', message: 'some pages failed' }
    expect(newRefreshError({ lastError }, 4000)).toEqual(lastError)
    expect(newRefreshError({ lastError }, 5000)).toBeNull()
    expect(newRefreshError({ lastError: null }, 0)).toBeNull()
  })
})

// Retry failed: the lists that failed, said on the card, and the retry's progress.
describe('vodCacheFailed', () => {
  it('names the first few lists that failed', async () => {
    const { vodCacheFailed } = await import('./vodCache')
    const failed = ['Series → A', 'Series → B', 'Series → C', 'Series → D', 'Movies → E'].map((what) => ({ what, message: 'HTTP 429' }))
    expect(vodCacheFailed({ failed })).toBe('5 lists failed: Series → A, Series → B, Series → C (+2 more) — last: HTTP 429')
    expect(vodCacheFailed({ failed: [failed[0], { what: 'Series → B', message: 'portal timeout' }] })).toBe('2 lists failed: Series → A, Series → B — last: portal timeout')
    expect(vodCacheFailed({ failed: failed.slice(0, 1) })).toBe('1 list failed: Series → A — last: HTTP 429')
    expect(vodCacheFailed({ failed: [] })).toBeNull()
  })

  it('says a retry as a retry', () => {
    expect(vodCacheLine({ running: true, mode: 'retry', done: 3, total: 12, saved }, NOW)).toBe('Retrying 3 of 12 lists…')
  })
})
