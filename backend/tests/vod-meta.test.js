import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { MetaEnricher, keyOf, parseHint } = require('../vod/MetaEnricher')

function setup({ configured = true, details } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-meta-'))
  const calls = []
  const tmdb = {
    configured: () => configured,
    details: async (q) => { calls.push(q); return details(q) },
  }
  const waits = []
  const meta = new MetaEnricher({ appState: {}, tmdb, file: path.join(dir, 'vod-meta.json'), delayMs: 0, anilistDelayMs: 0, sleep: async (ms) => { waits.push(ms) } })
  return { meta, calls, dir, waits }
}

const item = { name: 'Accel World', year: '2012', isSeries: true, genres: [], rating: 0, country: '' }

describe('MetaEnricher', () => {
  it('puts TMDB genres, rating and country over what the portal sent', async () => {
    const { meta } = setup()
    meta._map = { 'series|accel world|2012': { at: 1, genres: ['Animation', 'Sci-Fi & Fantasy'], rating: 7.1, countries: ['Japan'] } }
    expect(meta.enrich(item)).toMatchObject({ genres: ['Animation', 'Sci-Fi & Fantasy'], rating: 7.1, country: 'Japan' })
    const sent = meta.enrich({ ...item, genres: ['Drama'], rating: 8, country: 'USA' })
    expect(sent).toMatchObject({ rating: 7.1, country: 'Japan', genres: ['Animation', 'Sci-Fi & Fantasy'] })
    // Where the source has nothing for a field, the portal's stays.
    meta._map['series|accel world|2012'] = { at: 1, genres: [], rating: 0, countries: [] }
    expect(meta.enrich({ ...item, genres: ['Drama'], rating: 8, country: 'USA' })).toMatchObject({ genres: ['Drama'], rating: 8, country: 'USA' })
  })

  it('leaves an unknown title alone', () => {
    const { meta } = setup()
    expect(meta.enrich(item)).toBe(item)
  })

  it('does nothing without a TMDB key', async () => {
    const { meta, calls } = setup({ configured: false })
    await meta.run()
    expect(calls).toEqual([])
    expect(meta.status()).toMatchObject({ configured: false, running: false })
  })

  it('looks up each missing title once, remembers a miss, and saves what it learned', async () => {
    const { meta, calls, dir } = setup({
      details: async ({ name }) => (name === 'Accel World' ? { genres: ['Animation'], rating: 7.1, countries: ['Japan'] } : null),
    })
    meta._pending = () => [
      { name: 'Accel World', year: '2012', isSeries: true },
      { name: 'Nobody Knows This', year: '', isSeries: false },
    ]
    await meta.run()
    expect(calls.map((c) => [c.name, c.kind])).toEqual([['Accel World', 'series'], ['Nobody Knows This', 'movie']])
    expect(meta.lookup(item)).toMatchObject({ genres: ['Animation'], rating: 7.1 })
    expect(meta.lookup({ name: 'Nobody Knows This' })).toBeNull()
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'vod-meta.json'), 'utf8'))
    expect(Object.keys(saved)).toHaveLength(2)
    expect(meta.status()).toMatchObject({ running: false, total: 2, done: 2 })
  })

  it('stops quietly when TMDB cannot be reached', async () => {
    const { meta } = setup({ details: async () => { throw new Error('offline') } })
    meta._pending = () => [{ name: 'A', year: '', isSeries: false }, { name: 'B', year: '', isSeries: false }]
    await expect(meta.run()).resolves.toBeUndefined()
    expect(meta.status().running).toBe(false)
    expect(meta.status().done).toBe(0)
  })

  it('counts found and not found, and a cancel stops after the title it is on', async () => {
    let meta
    const { meta: m } = setup({ details: async ({ name }) => { if (name === 'B') meta.cancel(); return name === 'A' ? { genres: ['X'], rating: 5, countries: [] } : null } })
    meta = m
    meta._pending = () => [{ name: 'A' }, { name: 'B' }, { name: 'C' }]
    await meta.run()
    const st = meta.status()
    expect(st).toMatchObject({ running: false, cancelling: false, total: 3, done: 2, found: 1, missed: 1 })
    expect(st.saved).toMatchObject({ found: 1, missed: 1 })
    expect(st.saved.lastAt).toBeGreaterThan(0)
    expect(st.finishedAt).toBeGreaterThan(0)
  })

  it('asks AniList first for anime (no TMDB key needed), and TMDB for the rest', async () => {
    const anilistCalls = []
    const anilist = { details: async (q) => { anilistCalls.push(q.name); return q.name === 'Naruto' ? { genres: ['Action'], rating: 8, countries: [] } : null } }
    const { meta, calls } = setup({ configured: false, details: async () => null })
    meta._anilist = anilist
    meta._anilistDelayMs = 0
    meta._pending = () => [{ name: 'Naruto', genres: ['Anime'], isSeries: true }, { name: 'Heat', year: '1995' }]
    // Without TMDB only the anime is looked up (the real _pending skips the rest).
    await meta.run()
    expect(anilistCalls).toEqual(['Naruto'])
    expect(calls).toEqual([])
    expect(meta.lookup({ name: 'Naruto', isSeries: true })).toMatchObject({ genres: ['Action'], countries: ['Japan'] })
    expect(meta.status()).toMatchObject({ configured: true, anilist: true, tmdb: false })
  })

  it('retryMissed looks up only the titles that were not found, whatever their age', async () => {
    const { meta, calls } = setup({ details: async ({ name }) => (name === 'Late Bloomer' ? { genres: ['Drama'], rating: 6, countries: [] } : null) })
    const stuff = { name: 'Late Bloomer', year: '', isSeries: false }
    meta._load()[keyOf(stuff)] = { at: Date.now(), miss: true }
    const items = [{ id: '1', name: 'Late Bloomer' }, { id: '2', name: 'Never Tried' }]
    const store = { savedCategories: () => [{ type: 'vod', categoryId: '1', title: 'Films' }], basePath: () => '', _meta: () => 1, get: () => ({ items }) }
    meta._appState = { vodManager: { store } }
    await meta.retryMissed()
    expect(calls.map((c) => c.name)).toEqual(['Late Bloomer'])
    expect(meta.lookup(stuff)).toMatchObject({ genres: ['Drama'] })
    expect(meta.status()).toMatchObject({ mode: 'retry', found: 1 })
  })

  it('learn keeps what the details lookup for a title found, and never replaces known details', () => {
    const { meta } = setup({ details: async () => null })
    const t = { name: 'Solo', year: '2001' }
    meta.learn(t, { source: 'anilist', genres: ['Action'], rating: 7 })
    expect(meta.lookup(t)).toMatchObject({ genres: ['Action'], countries: ['Japan'] })
    meta.learn(t, { genres: ['Other'], rating: 1 })
    expect(meta.lookup(t).genres).toEqual(['Action'])
    meta.learn({ name: 'Full', genres: ['A'], rating: 5, country: 'US' }, { genres: ['B'], rating: 6 })
    expect(meta.enrich({ name: 'Full', genres: ['A'], rating: 5, country: 'US' })).toMatchObject({ genres: ['B'], rating: 6 })
  })

  it('waits out a rate limit for as long as asked, then carries on with the same title', async () => {
    let tries = 0
    const { meta, calls, waits } = setup({
      details: async () => {
        if (++tries === 1) throw Object.assign(new Error('TMDB answered 429'), { status: 429, retryAfterMs: 7000 })
        return { genres: ['Drama'], rating: 6, countries: [] }
      },
    })
    meta._pending = () => [{ name: 'Busy Title' }]
    await meta.run()
    expect(waits).toContain(7000)
    expect(calls).toHaveLength(2)
    expect(meta.status()).toMatchObject({ found: 1, error: '' })
  })

  it('skips a title when a rate limit never lifts, keeping what it did', async () => {
    const { meta } = setup({ details: async () => { throw Object.assign(new Error('TMDB answered 429'), { status: 429 }) } })
    meta._pending = () => [{ name: 'A' }]
    await meta.run()
    expect(meta.status()).toMatchObject({ running: false, done: 0, skipped: 1 })
    expect(meta.status().skipReason).toMatch(/429/)
  })

  it('a stopped retry carries on where it left off, and a finished one starts afresh', async () => {
    let meta
    const asked = []
    const made = setup({ details: async ({ name }) => { asked.push(name); if (name === 'B') meta.cancel(); return null } })
    meta = made.meta
    const items = ['A', 'B', 'C'].map((name, i) => ({ id: String(i), name }))
    meta._appState = { vodManager: { store: { savedCategories: () => [{ type: 'vod', categoryId: '1', title: 'Films' }], basePath: () => '', _meta: () => 2, get: () => ({ items }) } } }
    for (const name of ['A', 'B', 'C']) meta._load()[keyOf({ name })] = { at: 1, miss: true }
    await meta.retryMissed()
    expect(asked).toEqual(['A', 'B'])
    expect(meta.status().saved).toMatchObject({ missed: 3, retried: 2 })
    // Carrying on: only C is left, A and B are not tried again.
    asked.length = 0
    await meta.retryMissed()
    expect(asked).toEqual(['C'])
    expect(meta.status().saved.retried).toBe(0)
    // Done: the next retry covers all three again.
    asked.length = 0
    await meta.retryMissed()
    expect(asked).toEqual(['A', 'B'])
  })

  it('reads a hint: a TMDB or AniList link, a TMDB id, or another title', () => {
    expect(parseHint('https://www.themoviedb.org/tv/1396-breaking-bad')).toEqual({ tmdbId: 1396, kind: 'series' })
    expect(parseHint('https://www.themoviedb.org/movie/603')).toEqual({ tmdbId: 603, kind: 'movie' })
    expect(parseHint('https://anilist.co/anime/21/One-Piece')).toEqual({ anilistId: 21 })
    expect(parseHint(' 603 ')).toEqual({ tmdbId: 603 })
    expect(parseHint('The Matrix')).toEqual({ query: 'The Matrix' })
    expect(parseHint('https://example.com/x')).toBeNull()
    expect(parseHint('')).toBeNull()
  })

  it('lists the titles not found, and a hint finds one at once and is kept when it still is not', async () => {
    const asked = []
    const { meta } = setup({
      details: async (q) => { asked.push(q); return q.tmdbId === 603 ? { title: 'The Matrix', genres: ['Action'], rating: 8, countries: ['USA'] } : null },
    })
    const items = [{ id: '1', name: 'Matrx Reloaded' }, { id: '2', name: 'Other' }]
    meta._appState = { vodManager: { store: { savedCategories: () => [{ type: 'vod', categoryId: '1', title: 'Films' }], basePath: () => '', _meta: () => 3, get: () => ({ items }) } } }
    const key = keyOf({ name: 'Matrx Reloaded' })
    meta._load()[key] = { at: 1, miss: true, retried: true }
    expect(meta.missed().map((m) => m.name)).toEqual(['Matrx Reloaded'])

    // A wrong guess is kept as the hint and not found: the next pass uses it.
    expect((await meta.resolve(key, 'Matrix Reloded'))).toEqual({ found: false, title: '' })
    expect(asked.at(-1)).toMatchObject({ name: 'Matrix Reloded', tmdbId: null })
    expect(meta.missed()[0].hint).toEqual({ query: 'Matrix Reloded' })
    expect(meta._load()[key].retried).toBeUndefined()

    // The right id: found, saved, and gone from the list.
    expect(await meta.resolve(key, 'https://www.themoviedb.org/movie/603')).toEqual({ found: true, title: 'The Matrix' })
    expect(asked.at(-1)).toMatchObject({ tmdbId: 603, kind: 'movie' })
    expect(meta.lookup({ name: 'Matrx Reloaded' })).toMatchObject({ genres: ['Action'] })
    expect(meta.missed()).toEqual([])
  })

  it('refuses a title that is not in the list and a link that is not TMDB or AniList', async () => {
    const { meta } = setup({ details: async () => null })
    meta._appState = { vodManager: { store: { savedCategories: () => [], basePath: () => '', _meta: () => 4, get: () => ({ items: [] }) } } }
    await expect(meta.resolve('movie|nope|', '603')).rejects.toMatchObject({ status: 404 })
  })

  it('keeps a manual correction when an older lookup finishes afterward', async () => {
    let startLookup
    let finishLookup
    const started = new Promise((resolve) => { startLookup = resolve })
    const background = new Promise((resolve) => { finishLookup = resolve })
    const { meta } = setup({
      details: async ({ tmdbId }) => {
        if (tmdbId) return { title: 'Corrected title', genres: ['Action'], rating: 8 }
        startLookup()
        return background
      },
    })
    const item = { id: '1', name: 'Portal title' }
    const key = keyOf(item)
    meta._appState.vodManager = { store: {
      savedCategories: () => [{ type: 'vod', categoryId: '1' }],
      basePath: () => '', _meta: () => 1, get: () => ({ items: [item] }),
    } }
    meta._load()[key] = { miss: true, at: 1 }
    const retry = meta.retryMissed()
    await started
    try {
      expect(await meta.resolve(key, '42')).toEqual({ found: true, title: 'Corrected title' })
    } finally {
      finishLookup(null)
      await retry
    }
    expect(meta.missed()).toEqual([])
    expect(meta.lookup(item)).toMatchObject({ rating: 8, hint: { tmdbId: 42 } })
    expect(meta.status().revision).toBe(1)
  })

  it('counts what each service found, this pass and in all', async () => {
    const { meta } = setup({ details: async () => ({ genres: ['X'], rating: 5, countries: [] }) })
    meta._anilist = { details: async ({ name }) => (name === 'Naruto' ? { genres: ['Action'], rating: 8, countries: [] } : null) }
    meta._pending = () => [{ name: 'Naruto', genres: ['Anime'], isSeries: true }, { name: 'Heat' }]
    await meta.run()
    expect(meta.status().foundBy).toEqual({ AniList: 1, TMDB: 1 })
    expect(meta.status().saved.foundBy).toEqual({ AniList: 1, TMDB: 1 })
  })

  it('does nothing when it starts, only at midnight', () => {
    vi.useFakeTimers()
    try {
      const { meta } = setup({ details: async () => null })
      meta._now = () => new Date(2026, 5, 10, 12, 0, 0).getTime()   // noon: twelve hours to midnight
      const run = vi.spyOn(meta, 'run').mockResolvedValue()
      meta.start()
      vi.advanceTimersByTime(60 * 60 * 1000)
      expect(run).not.toHaveBeenCalled()
      vi.advanceTimersByTime(12 * 60 * 60 * 1000)
      expect(run).toHaveBeenCalledTimes(1)
      meta.stop()
    } finally { vi.useRealTimers() }
  })

  it('skips a title the service timed out on and carries on, leaving it for the next pass', async () => {
    const timeout = () => Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' })
    const { meta, waits } = setup({ details: async ({ name }) => { if (name === 'Slow') throw timeout(); return { genres: ['X'], rating: 5, countries: [] } } })
    meta._pending = () => [{ name: 'Slow' }, { name: 'Fine' }]
    await meta.run()
    const st = meta.status()
    expect(st).toMatchObject({ running: false, done: 1, found: 1, skipped: 1, error: '' })
    expect(st.skipReason).toMatch(/didn't answer in time/)
    expect(waits.filter((w) => w === 5000).length).toBeGreaterThan(0)
    expect(meta.lookup({ name: 'Slow' })).toBeNull()
    expect(meta._load()[keyOf({ name: 'Slow' })]).toBeUndefined()   // not recorded: tried again next pass
  })

  it('stops when the service keeps failing, and says why', async () => {
    const { meta } = setup({ details: async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }) } })
    meta._pending = () => ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => ({ name }))
    await meta.run()
    expect(meta.status()).toMatchObject({ running: false, skipped: 5 })
    expect(meta.status().error).toMatch(/didn't answer in time.*5 titles in a row/)
  })

  it('begin answers at once, marked running, and does the walk and lookups a moment later', async () => {
    const { meta, calls } = setup({ details: async () => ({ genres: ['X'], rating: 5, countries: [] }) })
    meta._pending = () => [{ name: 'A' }, { name: 'B' }]
    const first = meta.begin()
    expect(first).toMatchObject({ running: true, starting: true, total: 0 })
    expect(calls).toHaveLength(0)
    expect(meta.begin().starting).toBe(true)   // a second press does not start a second pass
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(calls.map((c) => c.name)).toEqual(['A', 'B'])
    expect(meta.liveStatus()).toMatchObject({ running: false, total: 2, done: 2 })
    expect(meta.liveStatus().starting).toBeUndefined()
  })

  it('status never reads the catalogue: the count of titles left is unknown until it is already built', async () => {
    const { meta } = setup({ details: async () => null })
    let reads = 0
    const items = [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }]
    const store = { savedCategories: () => [{ type: 'vod', categoryId: '1', title: 'Films' }], basePath: () => '', _meta: () => 9, get: () => { reads++; return { items } } }
    meta._appState = { vodManager: { store } }
    expect(meta.status().pending).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(reads).toBe(0)
    // Once something else has built the catalogue, the count is worked out behind the scenes.
    require('../vod/home/catalog').catalogIndex(store)
    const built = reads
    meta.status()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(reads).toBe(built)
    expect(meta.status().pending).toBe(2)
  })

  it('runs at the scheduled time, can be moved, and is off when disabled', () => {
    vi.useFakeTimers()
    try {
      const { meta } = setup({ details: async () => null })
      meta._now = () => new Date(2026, 5, 10, 12, 0, 0).getTime()
      const run = vi.spyOn(meta, 'run').mockResolvedValue()
      meta.setSchedule({ enabled: true, time: '13:00' })
      meta.start()
      vi.advanceTimersByTime(30 * 60 * 1000)
      expect(run).not.toHaveBeenCalled()
      vi.advanceTimersByTime(31 * 60 * 1000)
      expect(run).toHaveBeenCalledTimes(1)
      meta.stop()
      run.mockClear()
      meta.setSchedule({ enabled: false, time: '13:00' })
      meta.start()
      vi.advanceTimersByTime(48 * 60 * 60 * 1000)
      expect(run).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it('re-enables the scheduler without a restart and keeps one timer during a running pass', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 5, 10, 12))
      const { meta } = setup({ details: async () => null })
      meta._now = () => Date.now()
      let finish
      const run = vi.spyOn(meta, 'run').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve })).mockResolvedValue()
      meta.start()
      meta.setSchedule({ enabled: false, time: '13:00' })
      expect(vi.getTimerCount()).toBe(0)
      meta.setSchedule({ enabled: true, time: '13:00' })
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
      expect(run).toHaveBeenCalledTimes(1)
      meta.setSchedule({ enabled: true, time: '14:00' })
      finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
      expect(run).toHaveBeenCalledTimes(2)
      meta.stop()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })
})
