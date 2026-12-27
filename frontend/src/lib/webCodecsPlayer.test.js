// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebCodecsPlayer from './webCodecsPlayer'

// MP4Box, handing over what a test says arrived.
const box = vi.hoisted(() => ({ last: null }))
vi.mock('mp4box', () => ({
  Endianness: {},
  DataStream: class { buffer = new ArrayBuffer(16) },
  createFile: () => (box.last = {
    appendBuffer({ samples }) { samples.forEach((s) => this.onSamples(...s)) }, flush() {}, start() {}, setExtractionOptions() {}, releaseUsedSamples: vi.fn(),
    getTrackById: () => ({ mdia: { minf: { stbl: { stsd: { entries: [{ avcC: { write() {} } }] } } } } }),
  }),
}))

let audio, socket, videoDecoder, drawn, sounds, hooks, player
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
  decode({ timestamp }) {
    this.init.output({ timestamp, numberOfChannels: 1, numberOfFrames: 4800, sampleRate: 48000, copyTo() {}, close() {} })
  }
}

/** `seconds` more of picture and sound arrive. */
let sent
function arrive(seconds, tracks = ['video', 'audio']) {
  const samples = tracks.map((kind) => [kind === 'video' ? 1 : 2, kind, Array.from({ length: seconds * FPS }, (_, i) => ({
    is_sync: i === 0, cts: sent * FPS + i, duration: 1, timescale: FPS, data: new Uint8Array(1), number: i,
  }))])
  socket.onmessage({ data: { byteLength: 8, samples } })
  sent += seconds
}
const TRACKS = {
  videoTracks: [{ id: 1, codec: 'avc1' }],
  audioTracks: [{ id: 2, codec: 'mp4a', audio: { sample_rate: 48000, channel_count: 2 } }],
}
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
  box.last.onReady(tracks)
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
    open('running', { ...TRACKS, videoTracks: [] })
    arrive(3, ['audio'])
    await advance(1000)
    expect(hooks.onStart).toHaveBeenCalledTimes(1)
    expect(player.currentTime).toBeCloseTo(1, 1)
  })
})

describe('buffering', () => {
  it('asks the server to wait past 30 seconds, and to go on below 20', async () => {
    open()
    arrive(31)
    expect(socket.send.mock.calls).toEqual([['pause']])
    expect(player.idle).toBe(true)
    await advance(10_000)
    expect(socket.send).toHaveBeenCalledTimes(1)
    await advance(2000)
    expect(socket.send.mock.calls).toEqual([['pause'], ['resume']])
    expect(player.idle).toBe(false)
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
