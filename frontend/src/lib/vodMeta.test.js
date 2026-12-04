import { describe, it, expect } from 'vitest'
import { percent, vodMetaLines } from './vodMeta'

const NOW = 1_000_000_000_000

describe('vodMetaLines', () => {
  it('says it is off with nothing to look up with', () => {
    expect(vodMetaLines({ configured: false }, NOW).headline).toMatch(/^Off/)
  })

  it('names its sources, and suggests a TMDB key when only AniList is on', () => {
    expect(vodMetaLines({ configured: true, anilist: true, tmdb: false, saved: {} }, NOW).detail[0]).toBe('Using AniList (anime). Add a TMDB key under Playback to cover everything else.')
    expect(vodMetaLines({ configured: true, anilist: true, tmdb: true, saved: {} }, NOW).detail[0]).toBe('Using AniList (anime) and TMDB.')
  })

  it('shows progress, the current title and misses while running', () => {
    const s = { configured: true, running: true, total: 200, done: 50, found: 40, foundBy: { AniList: 12, TMDB: 28 }, missed: 10, current: 'Akira', source: 'AniList', saved: { found: 5, foundBy: { AniList: 2, TMDB: 3 }, missed: 1, lastAt: NOW - 120_000 } }
    const { headline, detail } = vodMetaLines(s, NOW)
    expect(headline).toBe('Looking up 50 of 200 (25%)')
    expect(detail).toContain('On: Akira (AniList)')
    expect(detail).toContain('This pass: 40 found (AniList 12 · TMDB 28) · 10 not found')
    expect(detail).toContain('Last updated 2 min ago')
    expect(detail).toContain('Known: 5 titles (AniList 2 · TMDB 3) · not found: 1')
  })

  it('says when it is done or what is left', () => {
    expect(vodMetaLines({ configured: true, pending: 0, saved: {} }, NOW).headline).toBe('Every title is up to date')
    expect(vodMetaLines({ configured: true, pending: 1200, saved: {} }, NOW).headline).toBe('1,200 titles still to look up')
  })

  it('percent is 0 with nothing to do', () => {
    expect(percent({ total: 0, done: 0 })).toBe(0)
  })

  it('says when it is waiting out a rate limit', () => {
    const s = { configured: true, running: true, total: 10, done: 1, saved: {}, waitingUntil: NOW + 30_000 }
    expect(vodMetaLines(s, NOW).headline).toContain('rate limited, waiting 30 s')
  })

  it('says it is starting while it works out what to look up', () => {
    expect(vodMetaLines({ configured: true, running: true, starting: true, total: 0, done: 0, saved: {} }, NOW).headline).toMatch(/^Starting/)
  })

  it('does not claim a count it does not have yet', () => {
    expect(vodMetaLines({ configured: true, pending: null, saved: {} }, NOW).headline).toMatch(/^Checking/)
  })
})
