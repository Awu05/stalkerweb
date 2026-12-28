// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { canvasPlaybackEnabled, canvasWsUrl, loadCanvasEngine, setCanvasPlayback } from './canvasPlayback'

describe('canvasWsUrl', () => {
  beforeEach(() => localStorage.clear())

  it('names the viewer, whom a WebSocket cannot send as a header', () => {
    localStorage.setItem('sw:viewer', 'v1')
    expect(new URL(canvasWsUrl({ type: 'live', id: '7' }, { href: 'http://tv/' })).searchParams.get('viewer')).toBe('v1')
  })

  it('uses wss on https and keeps only the meaningful query parameters', () => {
    const url = new URL(canvasWsUrl(
      { type: 'vod', videoId: '12', cmd: '', series: 0, seasonId: 's1', episodeId: 'e3', start: 90 },
      { href: 'https://tv.example/vod-player?videoId=12' },
    ))
    expect(url.protocol).toBe('wss:')
    expect(url.pathname).toBe('/api/canvas/stream')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      type: 'vod', videoId: '12', seasonId: 's1', episodeId: 'e3', start: '90',
    })
  })

  it('uses ws on http for a live channel', () => {
    const url = new URL(canvasWsUrl({ type: 'live', id: '7' }, { href: 'http://localhost:8983/player?channel=7' }))
    expect(url.protocol).toBe('ws:')
    expect(Object.fromEntries(url.searchParams)).toEqual({ type: 'live', id: '7' })
  })
})

it("makes up for JSMpeg's half-strength sound", async () => {
  class Player {}
  window.JSMpeg = { Player, WASMModule: { IsSupported: () => false } }
  const { Player: CanvasEngine } = await loadCanvasEngine()
  const engine = new CanvasEngine('ws://tv/', { volume: 0.5 })
  expect(engine.player.volume).toBe(1)
  engine.volume = 0
  expect(engine.player.volume).toBe(0)
  delete window.JSMpeg
})

describe('canvasPlayback toggle', () => {
  beforeEach(() => localStorage.clear())
  it('is off by default and remembers the choice on this browser', () => {
    expect(canvasPlaybackEnabled()).toBe(false)
    setCanvasPlayback(true)
    expect(canvasPlaybackEnabled()).toBe(true)
    setCanvasPlayback(false)
    expect(canvasPlaybackEnabled()).toBe(false)
  })
})
