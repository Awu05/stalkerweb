import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { RefreshTracker } = require('../vod/RefreshTracker.js')

// What's being read again right now (channels, VOD categories), and the last
// thing that failed — for the pages' "Updating…" notes, the Settings card, and
// the failure notification.
describe('RefreshTracker', () => {
  it('knows what is being read again', () => {
    const t = new RefreshTracker()
    t.start('live')
    t.start('series:10')
    expect(t.isRunning('series:10')).toBe(true)
    expect(t.snapshot().running.sort()).toEqual(['live', 'series:10'])
    t.done('series:10')
    expect(t.isRunning('series:10')).toBe(false)
  })

  it('remembers the last failure, until that list is read again fine', () => {
    let clock = 1000
    const t = new RefreshTracker({ now: () => clock })
    t.start('series:10')
    t.failed('series:10', 'portal timeout')
    expect(t.snapshot()).toEqual({ running: [], lastError: { at: 1000, key: 'series:10', message: 'portal timeout' } })
    clock = 2000
    t.start('vod:5')
    t.done('vod:5')
    expect(t.snapshot().lastError.key).toBe('series:10')   // another list's success doesn't clear it
    t.start('series:10')
    t.done('series:10')
    expect(t.snapshot().lastError).toBeNull()
  })
})

describe('RefreshTracker per connection (review)', () => {
  it('starts afresh for another portal or MAC, and keeps its state for the same one', () => {
    const t = new RefreshTracker()
    t.setScope('portalA')
    t.failed('series:42', 'portal timeout')
    t.setScope('portalA')
    expect(t.snapshot().lastError).not.toBeNull()
    t.setScope('portalB')
    expect(t.snapshot()).toEqual({ running: [], lastError: null })
  })

  it('cancel forgets a running key without clearing a failure', () => {
    const t = new RefreshTracker()
    t.failed('vod:1', 'x')
    t.start('vod:1')
    t.cancel('vod:1')
    expect(t.snapshot()).toEqual({ running: [], lastError: expect.objectContaining({ key: 'vod:1' }) })
  })
})

// Retry failed: every list that failed is kept (not only the last), until it reads fine.
describe('RefreshTracker failures', () => {
  it('keeps every failure, drops each as it reads fine, and starts afresh per connection', () => {
    let clock = 1
    const t = new RefreshTracker({ now: () => clock++ })
    t.setScope('A')
    t.failed('series:1', 'HTTP 429')
    t.failed('series:2', 'HTTP 429')
    t.failed('live', 'some pages failed')
    expect(t.failures().map((f) => f.key)).toEqual(['series:1', 'series:2', 'live'])
    t.done('series:2')
    expect(t.failures().map((f) => f.key)).toEqual(['series:1', 'live'])
    t.setScope('B')
    expect(t.failures()).toEqual([])
  })
})

describe('RefreshTracker.rateLimited', () => {
  it('recognises the portal\'s rate limit however it is worded, and nothing else', () => {
    const t = new RefreshTracker()
    t.failed('a', 'Portal rate-limited this request (HTTP 429).')
    t.failed('b', 'HTTP 429')
    t.failed('c', 'portal timeout')
    t.failed('d', 'HTTP 4290 bytes')
    expect(['a', 'b', 'c', 'd'].map((k) => t.rateLimited(k))).toEqual([true, true, false, false])
  })
})

describe('RefreshTracker hold, forget (review)', () => {
  it('a held list\'s failure is listed, but announced only if it still fails at release', () => {
    let clock = 1
    const t = new RefreshTracker({ now: () => clock++ })
    t.hold('vod:1')
    t.failed('vod:1', 'HTTP 429')
    expect(t.snapshot().lastError).toBeNull()
    expect(t.failures().map((f) => f.key)).toEqual(['vod:1'])
    t.done('vod:1')
    t.release('vod:1')
    expect(t.snapshot().lastError).toBeNull()   // read fine on the second try: no toast
    t.hold('vod:2')
    t.failed('vod:2', 'HTTP 429')
    t.failed('vod:2', 'HTTP 429')
    t.release('vod:2')
    expect(t.snapshot().lastError).toMatchObject({ key: 'vod:2', message: 'HTTP 429' })
  })

  it('a release without a failure meanwhile announces nothing, and forget drops a failure', () => {
    const t = new RefreshTracker()
    t.failed('vod:3', 'old')
    t.lastError = null
    t.hold('vod:3')
    t.release('vod:3')
    expect(t.snapshot().lastError).toBeNull()
    const before = t.failure('vod:3')
    t.failed('vod:3', 'again')
    expect(t.failure('vod:3')).not.toBe(before)   // a new record per failure
    t.forget('vod:3')
    expect(t.failures()).toEqual([])
    expect(t.snapshot().lastError).toBeNull()
  })
})
