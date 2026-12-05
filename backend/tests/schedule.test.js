import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
const require = createRequire(import.meta.url)
const { DEFAULTS, normalizeSchedule, scheduleOf, lastOccurrence, nextOccurrence } = require('../lib/schedule')

const at = (d, h, m = 0) => new Date(2026, 5, d, h, m, 0).getTime()

describe('schedule', () => {
  it('defaults: lists whenever a day has passed, details at midnight', () => {
    expect(scheduleOf({})).toEqual(DEFAULTS)
    expect(DEFAULTS.lists.time).toBeNull()
    expect(DEFAULTS.details.time).toBe('00:00')
  })

  it('takes a time and an on/off switch, keeping what is not given', () => {
    const s = normalizeSchedule({ details: { time: '03:30' }, lists: { enabled: false } })
    expect(s).toEqual({ lists: { enabled: false, time: null }, details: { enabled: true, time: '03:30' }, newEpisodes: { enabled: true, time: null } })
    expect(normalizeSchedule({ lists: { time: '04:15' } }, s).lists).toEqual({ enabled: false, time: '04:15' })
  })

  it('lists may clear their time (back to whenever a day has passed); details always need one', () => {
    expect(normalizeSchedule({ lists: { time: '' } }, { ...DEFAULTS, lists: { enabled: true, time: '05:00' } }).lists.time).toBeNull()
    expect(() => normalizeSchedule({ details: { time: '' } })).toThrow(/time of day/)
  })

  it('the new-episodes check is scheduled like the lists', () => {
    expect(DEFAULTS.newEpisodes).toEqual({ enabled: true, time: null })
    const s = normalizeSchedule({ newEpisodes: { time: '05:15', enabled: false } })
    expect(s.newEpisodes).toEqual({ enabled: false, time: '05:15' })
    expect(normalizeSchedule({ newEpisodes: { time: '' } }, s).newEpisodes.time).toBeNull()
  })

  it('refuses a time that is not HH:MM', () => {
    for (const bad of ['25:00', '3:30', 'noon', '12:60']) expect(() => normalizeSchedule({ details: { time: bad } })).toThrow(/time of day/)
  })

  it('a saved schedule that is broken falls back to the defaults', () => {
    expect(scheduleOf({ schedule: { details: { time: 'garbage' } } })).toEqual(DEFAULTS)
  })

  it('finds the last and the next time of day', () => {
    expect(lastOccurrence(at(10, 12), '03:00')).toBe(at(10, 3))
    expect(lastOccurrence(at(10, 2), '03:00')).toBe(at(9, 3))
    expect(nextOccurrence(at(10, 2), '03:00')).toBe(at(10, 3))
    expect(nextOccurrence(at(10, 12), '03:00')).toBe(at(11, 3))
    expect(nextOccurrence(at(10, 3), '03:00')).toBe(at(11, 3))
  })

  it('keeps the requested time on the days before and after a spring clock change', () => {
    execFileSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict')
      const { lastOccurrence, nextOccurrence } = require(${JSON.stringify(require.resolve('../lib/schedule'))})
      const at = (day, hour, minute = 0) => new Date(2026, 2, day, hour, minute).getTime()
      assert.equal(nextOccurrence(at(8, 12), '02:30'), at(9, 2, 30))
      assert.equal(lastOccurrence(at(8, 1), '02:30'), at(7, 2, 30))
      assert.equal(nextOccurrence(at(7, 12), '02:30'), at(8, 3, 30))
    `], { env: { ...process.env, TZ: 'America/New_York' } })
  })
})
