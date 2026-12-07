import { describe, expect, it } from 'vitest'
import { LIVE_AHEAD_SECS, LIVE_BEHIND_SECS, bufferBarLayout, bufferFractions, liveBufferWindow, sameBufferWindow, vodBufferFractions } from './bufferBar'

const r = (...pairs) => pairs.map(([a, b]) => [a, b])

describe('bufferFractions', () => {
  it('clips ranges to the window and scales them to fractions', () => {
    expect(bufferFractions(r([0, 5], [8, 12], [20, 30]), 5, 25)).toEqual([[0.15, 0.35], [0.75, 1]])
  })
  it('drops empty ranges and handles no data', () => {
    expect(bufferFractions(r([1, 1], [4, 3]), 0, 10)).toEqual([])
    expect(bufferFractions(null, 0, 10)).toEqual([])
    expect(bufferFractions(r([0, 5]), 10, 10)).toEqual([])
  })
})

describe('vodBufferFractions', () => {
  it('scales the buffered ranges to the title duration', () => {
    expect(vodBufferFractions(r([0, 30], [45, 90]), 120)).toEqual([[0, 0.25], [0.375, 0.75]])
  })
  it('has nothing without a duration', () => {
    expect(vodBufferFractions(r([0, 30]), 0)).toEqual([])
  })
})

describe('liveBufferWindow', () => {
  it('puts the playhead a little into the rolling window and keeps the buffered part ahead', () => {
    const w = liveBufferWindow(r([105, 165]), 105)
    expect(w.start).toBe(105 - LIVE_BEHIND_SECS)
    expect(w.end).toBe(105 + LIVE_AHEAD_SECS)
    expect(w.position).toBe(105)
    expect(w.segments).toEqual([[LIVE_BEHIND_SECS / (LIVE_BEHIND_SECS + LIVE_AHEAD_SECS), 1]])
  })
  it('does not start before zero', () => {
    expect(liveBufferWindow(r([0, 30]), 2).start).toBe(0)
  })
  it('has no window without a playhead', () => {
    expect(liveBufferWindow(r([0, 30]), Number.POSITIVE_INFINITY)).toBeNull()
    expect(liveBufferWindow(r([0, 30]), -1)).toBeNull()
  })
})

describe('bufferBarLayout', () => {
  it('draws the buffered fractions and the playhead as percentages of the window', () => {
    const w = liveBufferWindow(r([100, 130]), 100)   // window 95..160
    const { bars, playhead } = bufferBarLayout(w)
    expect(bars).toHaveLength(1)
    expect(bars[0].left).toBeCloseTo((5 / 65) * 100)
    expect(bars[0].width).toBeCloseTo((30 / 65) * 100)
    expect(playhead).toBeCloseTo((5 / 65) * 100)
  })
  it('has nothing to draw without a window', () => {
    expect(bufferBarLayout(null)).toBeNull()
    expect(bufferBarLayout({ start: 5, end: 5, position: 5, segments: [] })).toBeNull()
  })
})

describe('sameBufferWindow', () => {
  it('tells an unchanged window from a moved one', () => {
    const a = liveBufferWindow(r([100, 130]), 100)
    expect(sameBufferWindow(a, liveBufferWindow(r([100, 130]), 100))).toBe(true)
    expect(sameBufferWindow(a, liveBufferWindow(r([100, 131]), 100))).toBe(false)
    expect(sameBufferWindow(a, liveBufferWindow(r([100, 130]), 101))).toBe(false)
    expect(sameBufferWindow(null, null)).toBe(true)
    expect(sameBufferWindow(a, null)).toBe(false)
  })
})
