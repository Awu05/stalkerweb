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
