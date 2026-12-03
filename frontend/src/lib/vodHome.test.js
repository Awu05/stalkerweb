// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { lastVodTab, rememberVodTab, moveRow, toggleRow, completeOrder, openArgs, ROW_TITLES } from './vodHome'

const order = [{ id: 'a', on: true }, { id: 'b', on: true }, { id: 'c', on: false }]
describe('vodHome', () => {
  beforeEach(() => localStorage.clear())
  it('opens on Home, then where the viewer left it', () => {
    expect(lastVodTab()).toBe('home')
    rememberVodTab('series'); expect(lastVodTab()).toBe('series')
    localStorage.setItem('sw:vodTab', 'nonsense'); expect(lastVodTab()).toBe('home')
  })
  it('moves a row up and down, not past the ends', () => {
    expect(moveRow(order, 'b', -1).map((r) => r.id)).toEqual(['b', 'a', 'c'])
    expect(moveRow(order, 'b', 1).map((r) => r.id)).toEqual(['a', 'c', 'b'])
    expect(moveRow(order, 'a', -1)).toEqual(order)
    expect(moveRow(order, 'c', 1)).toEqual(order)
  })
  it('switches a row on and off', () => {
    expect(toggleRow(order, 'c').find((r) => r.id === 'c').on).toBe(true)
  })
  it('completes a saved order with every row', () => {
    const o = completeOrder([{ id: 'topRated', on: false }, { id: 'recentlyWatched', on: true }])
    expect(o[0]).toEqual({ id: 'topRated', on: false })
    expect(o.length).toBe(Object.keys(ROW_TITLES).length)
    expect(Object.keys(ROW_TITLES).length).toBe(10)
    expect(o.some(row => row.id === 'recentlyWatched')).toBe(false)
  })
  it('opens a watched entry by its link, anything else as a title', () => {
    expect(openArgs({ params: 'videoId=1' })).toEqual({ kind: 'history', entry: { params: 'videoId=1' } })
    expect(openArgs({ id: '1', params: null }).kind).toBe('item')
  })
})
