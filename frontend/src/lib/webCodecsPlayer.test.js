// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebCodecsPlayer from './webCodecsPlayer'

// The MP4 reader, handing over what a test says arrived.
const mp4 = vi.hoisted(() => ({ last: null }))
vi.mock('./mp4Stream', () => ({
  default: class {
    constructor(hooks) { Object.assign(this, hooks); mp4.last = this }
    push(samples) { samples.forEach((s) => this.onSamples(...s)) }
  },
}))

let audio, socket, videoDecoder, audioDecoder, drawn, sounds, hooks, player
const FPS = 10
const advance = (ms) => vi.advanceTimersByTimeAsync(ms)

class Decoder {
  static decoded = 0
  state = 'configured'
  decodeQueueSize = 0
  constructor(init) { this.init = init }
  configure() {}
  flush = async () => {}
  close() { this.state = 'closed' }
}
class FakeVideoDecoder extends Decoder {
  constructor(init) { super(init); videoDecoder = this }
  decode({ timestamp }) { this.init.output({ timestamp, displayWidth: 1280, displayHeight: 720, close: vi.fn() }) }
}
class FakeAudioDecoder extends Decoder {
  constructor(init) { super(init); audioDecoder = this }
  // As the real one: it counts on from its first sound's time.
  decode({ timestamp }) {
    this.next ??= timestamp
    this.init.output({ timestamp: this.next, numberOfChannels: 1, numberOfFrames: 1024, sampleRate: 10240, copyTo() {}, close() {} })
    this.next += 1e5
  }
}

/** `seconds` more of picture and sound arrive. */
let sent
function arrive(seconds, tracks = ['video', 'audio']) {
  const samples = tracks.map((kind) => [kind, Array.from({ length: seconds * FPS }, (_, i) => ({
    is_sync: i === 0, cts: sent * FPS + i, duration: 1, timescale: FPS, data: new Uint8Array(1),
  }))])
  socket.onmessage({ data: samples })
  sent += seconds
}
const TRACKS = { video: { codec: 'avc1' }, audio: { codec: 'mp4a', sampleRate: 10240 } }
function open(state = 'running', tracks = TRACKS) {
  audio = {
    state, startedAt: performance.now(), get currentTime() { return this.state === 'running' ? (performance.now() - this.startedAt) / 1000 : 0 },
    destination: {}, createGain: () => ({ gain: {}, connect() {} }), close: async () => {}, resume: vi.fn(async () => {}),
    createBuffer: (_c, frames, rate) => ({ duration: frames / rate, getChannelData: () => null }),
    createBufferSource: () => {
      const s = { connect() {}, start: (when, offset = 0) => sounds.push({ when, offset }), stop: vi.fn() }
      return s
    },
  }
  vi.stubGlobal('AudioContext', function () { return audio })
  const canvas = { getContext: () => ({ drawImage: (f) => drawn.push(f.timestamp / 1e6) }) }
  hooks = { onData: vi.fn(), onStart: vi.fn(), onClose: vi.fn() }
  player = new WebCodecsPlayer('ws://tv/', { canvas, volume: 1, ...hooks })
  mp4.last.onTracks(tracks)
}

beforeEach(() => {
  vi.useFakeTimers()
  drawn = []
  sounds = []
  sent = 0
  vi.stubGlobal('WebSocket', function () { return (socket = { send: vi.fn(), close: vi.fn() }) })
  vi.stubGlobal('VideoDecoder', FakeVideoDecoder)
  vi.stubGlobal('AudioDecoder', FakeAudioDecoder)
  vi.stubGlobal('EncodedVideoChunk', class { constructor(c) { Object.assign(this, c) } })
  vi.stubGlobal('EncodedAudioChunk', class { constructor(c) { Object.assign(this, c) } })
})
afterEach(() => { player.destroy(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('playing', () => {
  it('draws every frame at its time, with the sound scheduled without holes', async () => {
    open()
    arrive(5)
    expect(hooks.onStart).toHaveBeenCalledTimes(1)
    await advance(3000)
    expect(player.currentTime).toBeCloseTo(3, 1)
    expect(drawn.length).toBeGreaterThanOrEqual(29)
    expect(drawn.at(-1)).toBeCloseTo(3, 0)
    sounds.slice(1).forEach((s, i) => expect(s.when - sounds[i].when).toBeCloseTo(0.1, 5))
    expect(sounds.at(-1).when).toBeGreaterThan(4)
  })

  it('stands still when nothing is left, and goes on from there with its sound', async () => {
    open()
    arrive(2)
    await advance(7000)
    expect(player.currentTime).toBeCloseTo(2, 0)
    const at = player.currentTime
    sounds = []
    arrive(3)
    await advance(1000)
    expect(player.currentTime).toBeCloseTo(at + 1, 1)
    expect(sounds.length).toBeGreaterThan(5)
    expect(drawn.at(-1)).toBeCloseTo(at + 1, 0)
  })

  it('keeps the picture going without sound until the browser allows it, then joins in step', async () => {
    open('suspended')
    arrive(10)
    await advance(3000)
    expect(player.currentTime).toBeCloseTo(3, 1)
    expect(sounds).toEqual([])
    player.resumeAudio()
    expect(audio.resume).toHaveBeenCalled()
    Object.assign(audio, { state: 'running', startedAt: performance.now() })
    audio.onstatechange()
    await advance(1000)
    expect(player.currentTime).toBeCloseTo(4, 1)
    // The first sound is the one for this second, not the first of the movie.
    expect(sounds.length).toBeGreaterThan(5)
    expect(sounds[0].when).toBeLessThan(0.2)
  })

  it('plays a channel that only has sound', async () => {
    open('running', { ...TRACKS, video: null })
    arrive(3, ['audio'])
    await advance(1000)
    expect(hooks.onStart).toHaveBeenCalledTimes(1)
    expect(player.currentTime).toBeCloseTo(1, 1)
  })
})

it('keeps the sound at its time over a jump in it', async () => {
  open()
  const before = audioDecoder
  arrive(2)
  await advance(1000)
  expect(audioDecoder).toBe(before)
  arrive(1, ['video'])
  arrive(3)   // no sound from 2 to 3 s
  await advance(3500)
  const starts = sounds.map((s) => s.when).filter((w) => w > 0)
  const gaps = starts.slice(1).map((w, i) => +(w - starts[i]).toFixed(2)).filter((g) => g !== 0.1)
  expect(gaps).toEqual([1.1])
  expect(before.state).toBe('closed')
  expect(audioDecoder.state).toBe('configured')
})

it('keeps the sound when a decoder it no longer uses fails', async () => {
  open()
  const before = audioDecoder
  arrive(2)
  arrive(1, ['video'])
  arrive(3)
  await advance(2500)
  expect(audioDecoder).not.toBe(before)
  before.init.error(new Error('damaged'))
  const heard = sounds.length
  arrive(3)
  await advance(6000)
  expect(sounds.length).toBeGreaterThan(heard + 35)   // more than was decoded by then
  expect(hooks.onClose).not.toHaveBeenCalled()
})

it('plays no sound over other sound where the source has them overlap', async () => {
  open()
  arrive(2)
  sent = 1.5
  arrive(3)
  await advance(4000)
  const starts = sounds.map((s) => s.when).filter((w) => w > 0)
  const steps = starts.slice(1).map((w, i) => w - starts[i])
  expect(sounds.length).toBeGreaterThanOrEqual(45)   // 4.5 s
  expect(sounds.length).toBeLessThanOrEqual(46)
  expect(Math.min(...steps)).toBeCloseTo(0.1)
  expect(Math.max(...steps)).toBeCloseTo(0.1)
})

describe('one track without the other', () => {
  it('plays the sound on under a single picture, like cover art, to its end', async () => {
    open()
    arrive(1)
    arrive(9, ['audio'])
    await advance(5000)
    expect(player.currentTime).toBeCloseTo(5, 1)
    expect(sounds.at(-1).when).toBeGreaterThan(5)
    socket.onclose({ code: 1000, reason: 'Stream ended' })
    await advance(4000)
    expect(hooks.onClose).not.toHaveBeenCalled()
    await advance(1500)
    expect(hooks.onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the picture again once it comes back', async () => {
    open()
    arrive(2)
    arrive(3, ['audio'])
    arrive(5)
    await advance(4000)
    expect(drawn.at(-1)).toBeLessThan(2)
    await advance(2500)
    expect(drawn.at(-1)).toBeCloseTo(6.5, 0)
  })

  it('goes on in silence after a sound decoding error, keeping none of the sound', async () => {
    open()
    arrive(3)
    audioDecoder.init.error(new Error('bad aac'))
    for (let i = 0; i < 5; i++) arrive(3)
    expect(player.audioChunks).toHaveLength(0)
    await advance(10_000)
    expect(player.currentTime).toBeCloseTo(10, 1)
    expect(drawn.at(-1)).toBeCloseTo(10, 0)
    expect(hooks.onClose).not.toHaveBeenCalled()
  })

  it('waits for the picture after such an error, even if more sound had arrived', async () => {
    open()
    arrive(2)
    arrive(5, ['audio'])
    audioDecoder.init.error(new Error('bad aac'))
    await advance(4000)
    expect(player.currentTime).toBeCloseTo(2, 0)
  })

  it('reports a sound decoding error when there is no picture', () => {
    open('running', { ...TRACKS, video: null })
    audioDecoder.init.error(new Error('bad aac'))
    expect(hooks.onClose.mock.calls).toEqual([[1011, 'bad aac']])
  })
})

describe('buffering', () => {
  it('asks the server to wait past 30 seconds, and to go on below 20', async () => {
    open()
    arrive(31)
    expect(socket.send.mock.calls).toEqual([['pause']])
    expect(player.buffered).toBe(true)
    await advance(10_000)
    expect(socket.send).toHaveBeenCalledTimes(1)
    await advance(2000)
    expect(socket.send.mock.calls).toEqual([['pause'], ['resume']])
  })

  it('has something to play until the buffer runs dry', async () => {
    open()
    expect(player.buffered).toBe(false)
    arrive(5)
    await advance(4500)
    expect(player.buffered).toBe(true)
    await advance(1000)
    expect(player.buffered).toBe(false)
  })
})

describe('ending', () => {
  it('plays what had arrived before saying so', async () => {
    open()
    arrive(3)
    socket.onclose({ code: 1000, reason: 'Stream ended' })
    await advance(2500)
    expect(hooks.onClose).not.toHaveBeenCalled()
    await advance(1000)
    expect(hooks.onClose.mock.calls).toEqual([[1000, 'Stream ended']])
    expect(drawn).toHaveLength(30)
    expect(player.currentTime).toBeCloseTo(3, 1)
  })

  it('says at once when nothing had arrived', async () => {
    open()
    socket.onclose({ code: 1008, reason: 'Access key required' })
    await advance(0)
    expect(hooks.onClose.mock.calls).toEqual([[1008, 'Access key required']])
  })

  it('reports a decoding error once', async () => {
    open()
    arrive(3)
    videoDecoder.init.error(new Error('bad frame'))
    videoDecoder.init.error(new Error('again'))
    await advance(1000)
    expect(hooks.onClose.mock.calls).toEqual([[1011, 'bad frame']])
    expect(socket.close).toHaveBeenCalled()
  })

  it('does nothing more once stopped', async () => {
    open()
    arrive(3)
    await advance(1000)
    player.stop()
    const count = drawn.length
    await advance(5000)
    expect(drawn).toHaveLength(count)
    expect(player.currentTime).toBeCloseTo(1, 1)
    expect(hooks.onClose).not.toHaveBeenCalled()
  })
})
