// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import CanvasPlayer from './CanvasPlayer'
import CanvasVodPlayer from '@/pages/CanvasVodPlayer'
import CanvasLivePlayer from '@/pages/CanvasLivePlayer'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

const watch = vi.hoisted(() => ({ saved: null, save: vi.fn() }))
vi.mock('@/lib/vodProgress', async (original) => ({
  ...(await original()),
  loadWatch: async () => {},
  getVodProgress: () => watch.saved,
  saveVodProgress: watch.save,
}))
const channels = Array.from({ length: 5000 }, (_, i) => ({ uniqueId: String(i), name: `Channel ${i}` }))
vi.mock('@/lib/channelCache', () => ({
  getCachedChannelData: async () => ({ channels }),
  subscribeChannelUpdates: () => () => {},
}))
vi.mock('@/lib/appContext', () => ({ useApp: () => ({ showAdult: true }) }))

const engine = vi.hoisted(() => ({ made: [] }))
vi.mock('@/lib/webCodecsPlayer', () => ({
  default: class {
    constructor(url, options) { Object.assign(this, { url, options, currentTime: 0, buffered: false }); engine.made.push(this) }
    stop() {}
    destroy() {}
  },
}))
// Its timing has tests of its own: here a stream plays, and ends, at once.
vi.mock('@/lib/jsmpegSync', () => ({
  default: class {
    buffered = false
    constructor(player, { ask, onEnd }) { Object.assign(this, { player, ask, finish: onEnd }); player.sync = this }
    get currentTime() { return this.player.currentTime }
    step() {}
    stop() {}
  },
}))

let sockets, players, audioState, root, host

class FakeSocket {
  static OPEN = 1
  readyState = 1
  sent = []
  constructor(url) { this.url = new URL(url); this.open = true; sockets.push(this) }
  send(word) { this.sent.push(word) }
  close() { this.open = false }
  data() { act(() => this.onmessage?.({ data: new ArrayBuffer(1) })) }
  drop(code, reason = '') { this.open = false; act(() => this.onclose?.({ code, reason })) }
}
// As the real one with its decoder compiled: the socket opens in the constructor.
class FakePlayer {
  constructor(url, options) {
    this.currentTime = 0
    this.source = new options.source(url)
    this.source.connect({ write() {} })
    this.audioOut = { context: { state: audioState, resume: vi.fn(async () => {}) }, unlocked: true, resetEnqueuedTime: vi.fn() }
    players.push(this)
    this.source.start()
  }
  pause() {}
  destroy() { this.source.destroy() }
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function render(node) {
  await act(async () => root.render(node))
  await flush()
}
const last = () => sockets.at(-1)
const from = (socket) => Number(socket.url.searchParams.get('start') || 0)
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label)
const click = async (label) => { act(() => button(label).click()); await flush() }
const watched = async (seconds) => { players.at(-1).currentTime = seconds; await advance(500) }
// The seek bar: Home goes to its start.
const seekToStart = async () => {
  const thumb = host.querySelector('[role=slider]')
  act(() => { thumb.focus(); thumb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  sockets = []
  players = []
  engine.made = []
  audioState = 'running'
  watch.saved = null
  watch.save.mockClear()
  vi.stubGlobal('WebSocket', FakeSocket)
  // One object throughout: the loader keeps the first it finds.
  window.JSMpeg = Object.assign(window.JSMpeg ?? {}, { Player: FakePlayer, WASMModule: { IsSupported: () => false } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const URL_ = 'ws://tv/api/canvas/stream?type=x'
function vod(props) { return <CanvasPlayer wsUrl={URL_} duration={7200} {...props} /> }
function live(props) { return <CanvasPlayer wsUrl={URL_} isLive {...props} /> }

describe('volume', () => {
  it('starts audible on a new browser', async () => {
    await render(vod())
    expect(players[0].volume).toBe(1.6)
  })

  it('unmutes a volume of 0', async () => {
    localStorage.setItem('sw:canvasVolume', '0')
    await render(vod())
    expect(players[0].volume).toBe(0)
    await click('Unmute')
    expect(players[0].volume).toBe(1.6)
  })

  it('drops sound until the browser allows it, then starts in step with the picture', async () => {
    audioState = 'suspended'
    await render(vod())
    const out = players[0].audioOut
    expect(out.unlocked).toBe(false)
    act(() => host.querySelector('canvas').dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(out.context.resume).toHaveBeenCalled()
    out.context.state = 'running'
    out.context.onstatechange()
    expect(out.unlocked).toBe(true)
    expect(out.resetEnqueuedTime).toHaveBeenCalledTimes(1)
  })
})

describe('a movie', () => {
  it('ends its stream on pause and continues from the same second', async () => {
    await render(vod({ startAt: 100 }))
    expect(from(last())).toBe(100)
    last().data()
    await watched(20)
    await click('Pause')
    expect(sockets[0].open).toBe(false)
    await advance(300_000)
    expect(sockets).toHaveLength(1)
    await click('Play')
    expect(from(last())).toBe(120)
  })

  it('retries from where it dropped', async () => {
    await render(vod())
    last().data()
    await watched(3900)
    last().drop(1006)
    await click('Retry')
    expect(from(last())).toBe(3900)
  })

  it('seeks to the second its stream started at', async () => {
    await render(vod())
    last().data()
    await watched(600)
    await seekToStart()
    expect(sockets).toHaveLength(2)
    expect(sockets[0].open).toBe(false)
    expect(from(last())).toBe(0)
  })

  it('says when it finished, and plays again from the start', async () => {
    await render(vod({ startAt: 7000 }))
    last().data()
    last().drop(1000, 'Stream ended')
    expect(host.textContent).toContain('Finished.')
    await click('Play again')
    expect(from(last())).toBe(0)
  })
})

describe('connecting', () => {
  it('gives a slow start 30 seconds, then gives up', async () => {
    await render(live())
    await advance(29_000)
    expect(host.textContent).toContain('Connecting')
    await advance(1_000)
    expect(host.textContent).toContain('did not start')
    expect(last().open).toBe(false)
    expect(button('Retry')).toBeTruthy()
  })

  it('asks the server to wait, and stays playing while it does', async () => {
    await render(vod())
    last().data()
    players[0].sync.ask('pause')
    expect(last().sent).toEqual(['pause'])
    players[0].sync.buffered = true
    await advance(60_000)
    expect(button('Pause')).toBeTruthy()
    players[0].sync.buffered = false
    await advance(15_000)
    expect(host.textContent).toContain('no data from the server')
  })

  it('opens nothing once left', async () => {
    let ready
    const module = { loadFromBuffer: (_buffer, done) => { ready = done } }
    window.JSMpeg.WASMModule = { IsSupported: () => true, GetModule: () => module }
    window.JSMpeg.Base64ToArrayBuffer = vi.fn()
    await render(live())
    await render(null)
    ready()
    await flush()
    expect(sockets).toHaveLength(0)
  })
})

describe('a browser with WebCodecs', () => {
  const start = async (video, audio = true) => {
    vi.stubGlobal('VideoDecoder', class { static isConfigSupported = async () => ({ supported: video }) })
    vi.stubGlobal('AudioDecoder', audio === null ? undefined : class { static isConfigSupported = async () => ({ supported: audio }) })
    await render(vod({ startAt: 100 }))
    await vi.waitFor(() => expect(engine.made.length + sockets.length).toBe(1))
  }
  const [player, options] = [() => engine.made.at(-1), () => engine.made.at(-1).options]

  it('gets MP4 from the same second', async () => {
    await start(true)
    const { searchParams } = new URL(player().url)
    expect(searchParams.get('format')).toBe('mp4')
    expect(searchParams.get('start')).toBe('100')
    expect(options().volume).toBe(0.8)
  })

  it.each([['H.264', false, true], ['AAC', true, false], ['any sound', true, null]])('falls back to JSMpeg when it cannot decode %s', async (_what, video, audio) => {
    await start(video, audio)
    expect(engine.made).toHaveLength(0)
    expect(last().url.searchParams.has('format')).toBe(false)
  })

  it('shows as playing from the first picture, not the first bytes', async () => {
    await start(true)
    act(() => options().onData())
    expect(host.textContent).toContain('Connecting')
    act(() => options().onStart())
    expect(button('Pause')).toBeTruthy()
  })

  it('plays on through a gap in the connection while something is buffered', async () => {
    await start(true)
    act(() => { options().onData(); options().onStart() })
    player().buffered = true
    await advance(40_000)
    expect(button('Pause')).toBeTruthy()
    player().buffered = false
    await advance(15_000)
    expect(host.textContent).toContain('no data from the server')
  })

  it('is finished when nothing is left after the second asked for', async () => {
    await start(true)
    act(() => options().onClose(1000, 'Stream ended'))
    expect(host.textContent).toContain('Finished.')
  })
})

it.each([['a movie', vod], ['live TV', live]])('has its buttons in the bottom bar, next to fullscreen: %s', async (_name, player) => {
  await render(player({ controls: <button aria-label="Channel list" /> }))
  const settings = button('Player settings')
  expect(settings.parentElement.previousElementSibling).toBe(button('Channel list'))
  expect(settings.parentElement.nextElementSibling).toBe(button('Fullscreen'))
  act(() => settings.click())
  expect(host.querySelector('[role=menu]').textContent).toContain('Canvas playback')
})

describe('the controls', () => {
  const hidden = () => {
    const bars = [button('Fullscreen').closest('.absolute'), button('Back').closest('.absolute')]
    const gone = bars.map((b) => b.className.includes('opacity-0') && b.className.includes('pointer-events-none'))
    expect(gone[0]).toBe(gone[1])
    return gone[0]
  }
  const pointer = (type, x, pointerType = 'mouse') => act(() => {
    const e = new MouseEvent(type, { bubbles: true, clientX: x })
    Object.defineProperty(e, 'pointerType', { value: pointerType })
    host.querySelector('canvas').dispatchEvent(e)
  })
  const start = async (player) => { await render(player({ onBack() {} })); last().data(); await flush() }

  it.each([['a movie', vod], ['live TV', live]])('go after 3 idle seconds: %s', async (_name, player) => {
    await start(player)
    await advance(2_900)
    expect(hidden()).toBe(false)
    await advance(200)
    expect(hidden()).toBe(true)
  })

  it('come back with the mouse or a key, and stay while used', async () => {
    await start(vod)
    await advance(3_100)
    pointer('pointermove', 10)
    expect(hidden()).toBe(false)
    await advance(2_000)
    pointer('pointermove', 20)
    await advance(2_000)
    expect(hidden()).toBe(false)
    await advance(1_100)
    expect(hidden()).toBe(true)
    pointer('pointermove', 20)   // a resting mouse
    expect(hidden()).toBe(true)
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' })))
    expect(hidden()).toBe(false)
  })

  it('come back once a finger has tapped, not before it is up', async () => {
    await start(vod)
    await advance(3_100)
    pointer('pointerdown', 10, 'touch')
    pointer('pointermove', 11, 'touch')
    expect(hidden()).toBe(true)
    pointer('click', 11, 'touch')
    expect(hidden()).toBe(false)
  })

  it('stay while paused, and go again after playing on', async () => {
    await start(vod)
    await click('Pause')
    await advance(60_000)
    expect(hidden()).toBe(false)
    await click('Play')
    await advance(10_000)
    expect(hidden()).toBe(false)   // still connecting
    last().data()
    await advance(3_100)
    expect(hidden()).toBe(true)
  })

  it('stay while the settings menu is open', async () => {
    await start(vod)
    await click('Player settings')
    await advance(9_100)
    expect(hidden()).toBe(false)
    await click('Player settings')
    await advance(3_100)
    expect(hidden()).toBe(true)
  })
})

describe('live TV', () => {
  it('comes back after every drop', async () => {
    await render(live())
    for (let n = 1; n <= 3; n++) {
      expect(sockets).toHaveLength(n)
      last().data()
      expect(button('Pause')).toBeTruthy()
      last().drop(1006)
      expect(host.textContent).toContain('Connecting')
      await advance(5_000)
    }
  })

  it('keeps trying while the connection is gone', async () => {
    await render(live())
    last().data()
    for (let n = 1; n <= 3; n++) {
      last().drop(1006)
      await advance(5_000)
      expect(sockets).toHaveLength(n + 1)
    }
  })

  it.each([[1011, 'Stream stopped'], [1008, 'Access key required'], [1013, 'Too many canvas streams']])('stops at a refusal (%i)', async (code, reason) => {
    await render(live())
    last().drop(code, reason)
    expect(host.textContent).toContain(reason)
    await advance(60_000)
    expect(sockets).toHaveLength(1)
  })

  it('reconnects when a playing stream goes silent', async () => {
    await render(live())
    last().data()
    await advance(20_000)
    expect(sockets).toHaveLength(2)
  })
})

describe('the live page', () => {
  it('lists channels inside the fullscreen container, only the rows in view, and zaps without remounting', async () => {
    const requestFullscreen = vi.fn()
    HTMLElement.prototype.requestFullscreen = function () { requestFullscreen(this) }
    await render(<MemoryRouter initialEntries={['/player?channel=9999']}><CanvasLivePlayer /></MemoryRouter>)
    await click('Fullscreen')
    const container = requestFullscreen.mock.calls[0][0]
    delete HTMLElement.prototype.requestFullscreen
    await click('Channel list')
    expect(container.querySelector('input[type=search]')).toBeTruthy()
    const rows = [...container.querySelectorAll('button')].filter((b) => /^Channel \d+$/.test(b.textContent))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(50)
    act(() => rows[1].click())
    await flush()
    expect(last().url.searchParams.get('id')).toBe('1')
    expect(container.isConnected).toBe(true)
  })
})

describe('the movie page', () => {
  const page = (info, query = 'videoId=5&title=Film&durationMin=120') => {
    vi.stubGlobal('fetch', vi.fn(info))
    return render(<MemoryRouter initialEntries={[`/vod-player?${query}`]}><CanvasVodPlayer /></MemoryRouter>)
  }
  const ok = async () => ({ ok: true, json: async () => ({ duration: 7200 }) })
  const offline = async () => { throw new Error('offline') }
  const positions = () => watch.save.mock.calls.map(([e]) => e.position)

  it('resumes even when the title could not be measured', async () => {
    watch.saved = { position: 3900, duration: 7200 }
    await page(offline)
    expect(from(last())).toBe(3900)
  })

  it("uses the saved entry's length when nothing else gives one", async () => {
    watch.saved = { position: 3900, duration: 7200 }
    await page(offline, 'videoId=5')
    expect(from(last())).toBe(3900)
  })

  it('saves while playing, and nothing more once paused', async () => {
    await page(ok)
    last().data()
    await watched(60)
    await advance(5_000)
    expect(positions()).toEqual([60])
    await watched(90)
    await click('Pause')
    expect(positions()).toEqual([60, 90])
    await advance(60_000)
    act(() => root.render(null))
    expect(positions()).toEqual([60, 90])
  })

  it('saves nothing for a stream that never started', async () => {
    watch.saved = { position: 3900, duration: 7200 }
    await page(ok)
    await advance(60_000)
    expect(positions()).toEqual([])
  })
})
