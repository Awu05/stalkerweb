import { describe, it, expect } from 'vitest'
import { scheduleLine } from './schedule'

const now = Date.parse('2026-06-10T12:00:00Z')

describe('scheduleLine', () => {
  it('says it is not scheduled when off', () => {
    expect(scheduleLine({ enabled: false, time: '03:00', next: null }, 'UTC')).toBe('Automatic checks are off.')
  })

  it('says whenever a day has passed with no set time', () => {
    expect(scheduleLine({ enabled: true, time: null, next: null }, 'UTC')).toMatch(/whenever a day has passed/)
  })

  it('says the time, the zone and whether the next run is today or tomorrow', () => {
    const today = Date.parse('2026-06-10T16:00:00Z')
    const tomorrow = Date.parse('2026-06-11T03:00:00Z')
    expect(scheduleLine({ enabled: true, time: '18:00', next: today }, 'Europe/Paris', { now })).toBe('Runs every day at 18:00 (server time, Europe/Paris). Next: today at 18:00.')
    expect(scheduleLine({ enabled: true, time: '03:00', next: tomorrow }, 'UTC', { now })).toMatch(/Next: tomorrow at 03:00/)
  })

  it('uses the server date and the actual next time, including across a clock change', () => {
    const now = Date.parse('2026-03-08T04:30:00Z')
    const next = Date.parse('2026-03-08T07:30:00Z')
    expect(scheduleLine({ enabled: true, time: '02:30', next }, 'America/New_York', { now })).toMatch(/Next: tomorrow at 03:30/)
  })
})
