import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSMpegSync from './jsmpegSync'

// JSMpeg's decoders and audio output, as far as they concern time.
const FRAME = 1 / 25
const SOUND = 1152 / 44100
let now, player, sync, asked, ended, misplaced

const track = (unit, onDecode) => ({
  canPlay: false, decodedTime: 0, startTime: 0, queue: [], decoded: [],
  write(pts, units) { this.queue.push(...units); this.canPlay = true },
  decode() {
    if (!this.queue.length) return false
    const next = this.queue.shift()
    this.decoded.push(next)
    // Silence put in between has no time of its own.
    if (typeof next.at === 'number') misplaced = Math.max(misplaced, Math.abs(next.at - this.decodedTime))
    onDecode?.()
    this.decodedTime += unit
    return true
  },
})
beforeEach(() => {
  now = 100
  misplaced = 0
  asked = []
  ended = vi.fn()
  const audioOut = { enabled: true, unlocked: true, until: 0, heard: 0, get enqueuedTime() { return Math.max(0, this.until - now) } }
  player = {
    audioOut,
    video: track(FRAME),
    audio: track(SOUND, () => {
      if (!audioOut.enabled) return
      audioOut.until = Math.max(audioOut.until, now) + SOUND
      audioOut.heard++
    }),
  }
  sync = new JSMpegSync(player, { ask: (word) => asked.push(word), onEnd: ended })
})
afterEach(() => sync.stop())

/** `secs` of a track from `at`, in packets of 5 units. */
const arrive = (kind, at, secs) => {
  const unit = kind === 'video' ? FRAME : SOUND
  for (let n = 0; n < Math.round(secs / unit); n += 5) {
    player[kind].write(at + n * unit, Array.from({ length: 5 }, (_, i) => ({
      at: at + (n + i) * unit, length: 16_000 * unit, subarray: () => new Uint8Array([0xff, 0xfd, 0x86, 0x04]),
    })))
  }
}
const watch = (secs, each) => { for (let t = 0; t < secs; t += 1 / 60) { now += 1 / 60; each?.(); sync.step(now) } }
const heardAt = () => player.audio.decodedTime - player.audioOut.enqueuedTime
const drift = () => Math.abs(player.video.decodedTime - heardAt())

describe('picture and sound', () => {
  it('stay together when everything arrives at once', () => {
    arrive('video', 1.4, 6)
    arrive('audio', 1.4, 6)
    watch(4)
    expect(sync.currentTime).toBeGreaterThan(3.8)
    expect(drift()).toBeLessThan(0.1)
  })

  it('stay together when the picture starts later than the sound', () => {
    arrive('audio', 0, 6)
    arrive('video', 1.2, 5)
    watch(1)
    expect(player.video.decoded).toHaveLength(0)
    watch(2)
    expect(drift()).toBeLessThan(0.1)
  })

  it('stay together when the sound starts later than the picture', () => {
    arrive('video', 0, 6)
    arrive('audio', 1.2, 5)
    watch(3)
    expect(player.audio.decoded.at(-1).at).toBeGreaterThan(2.5)
    expect(misplaced).toBeLessThan(0.05)
    expect(drift()).toBeLessThan(0.1)
  })

  it.each([1, 60])('stay together over a hole of %i s in the sound', (hole) => {
    arrive('video', 0, 2)
    arrive('audio', 0, 2)
    for (let n = 0; n < hole * 5; n++) { arrive('video', 2 + n / 5, 0.2); watch(0.2) }
    arrive('video', 2 + hole, 3)
    arrive('audio', 2 + hole, 3)
    // JSMpeg throws sound away past its buffer, in canvasPlayback.js.
    expect(player.audio.queue.reduce((n, unit) => n + unit.length, 0)).toBeLessThan(512 * 1024)
    let last = sync.currentTime
    let leap = 0
    watch(5, () => { leap = Math.max(leap, sync.currentTime - last); last = sync.currentTime })
    expect(leap).toBeLessThan(0.1)
    expect(player.audio.decoded.at(-1).at).toBeGreaterThan(2.5 + hole)
    expect(misplaced).toBeLessThan(0.05)
    expect(drift()).toBeLessThan(0.1)
  })

  it('has silence decoders can read put into a hole', () => {
    arrive('video', 0, 2)
    arrive('audio', 1, 1)
    const [silence] = player.audio.queue
    expect(silence).toHaveLength(417)
    expect([...silence.subarray(0, 5)]).toEqual([0xff, 0xfd, 0x84, 0x04, 0])
  })

  it('wait for each other over a hiccup', () => {
    arrive('video', 0, 2)
    arrive('audio', 0, 2)
    watch(5)
    const at = sync.currentTime
    expect(at).toBeLessThan(2.1)
    arrive('video', 2, 4)
    arrive('audio', 2, 4)
    watch(2)
    expect(sync.currentTime).toBeGreaterThan(at + 1.5)
    expect(drift()).toBeLessThan(0.1)
  })

  it('skip the sound of what was shown before it came', () => {
    arrive('video', 0, 6)
    watch(2)
    arrive('audio', 0, 6)
    watch(1)
    expect(sync.currentTime).toBeGreaterThan(2.8)
    expect(sync.currentTime).toBeLessThan(3.2)
    expect(drift()).toBeLessThan(0.1)
  })

  it('catch up on a slow screen', () => {
    arrive('video', 0, 6)
    arrive('audio', 0, 6)
    for (let t = 0; t < 4; t += 0.1) { now += 0.1; sync.step(now) }
    expect(drift()).toBeLessThan(0.2)
  })
})

it('plays a stream without sound by the clock', () => {
  arrive('video', 0, 6)
  watch(3)
  expect(sync.currentTime).toBeGreaterThan(2.8)
  expect(player.video.decodedTime).toBeCloseTo(sync.currentTime, 0)
})

it('asks the server to wait while enough has arrived, and to go on', () => {
  arrive('video', 0, 10)
  arrive('audio', 0, 10)
  expect(asked).toEqual(['pause'])
  watch(5)
  expect(asked).toEqual(['pause'])
  watch(2)
  expect(asked).toEqual(['pause', 'resume'])
})

it('plays what has arrived before saying the stream is over', () => {
  arrive('video', 0, 3)
  arrive('audio', 0, 3)
  watch(1)
  sync.finish(1000, 'Stream ended')
  expect(sync.buffered).toBe(true)
  watch(1)
  expect(ended).not.toHaveBeenCalled()
  watch(1.5)
  expect(ended).toHaveBeenCalledWith(1000, 'Stream ended')
})

it('says so at once when nothing ever arrived', () => {
  sync.finish(1011, 'Stream stopped')
  expect(ended).toHaveBeenCalledWith(1011, 'Stream stopped')
})

it('lets half a second arrive before it starts', () => {
  arrive('video', 0, 0.4)
  arrive('audio', 0, 0.4)
  watch(1)
  expect(player.video.decoded).toHaveLength(0)
  arrive('video', 0.4, 0.4)
  arrive('audio', 0.4, 0.4)
  watch(0.2)
  expect(player.video.decoded.length).toBeGreaterThan(0)
})

it('keeps the sound it hands over ahead short', () => {
  arrive('audio', 0, 6)
  watch(1)
  expect(player.audioOut.enqueuedTime).toBeLessThan(2)
})

describe('arriving no faster than it plays', () => {
  // 0.6 s ahead, a frame at a time; steps `every` so many seconds.
  let sent
  const live = (secs, every = 1 / 60) => {
    for (let t = 0; t < secs; t += every) {
      now += every
      for (const until = now - 100 + 0.6; sent < until; sent += FRAME) { arrive('video', sent, FRAME * 5); arrive('audio', sent, FRAME * 5); sent += FRAME * 4 }
      sync.step(now)
    }
  }
  const behind = () => now - 100 - sync.currentTime
  beforeEach(() => { sent = 0 })

  it('goes straight on after the page was busy', () => {
    live(5)
    const before = behind()
    now += 0.8
    live(0.2)
    expect(behind() - before).toBeLessThan(0.5)
    live(3)
    expect(behind() - before).toBeLessThan(0.5)
    expect(drift()).toBeLessThan(0.1)
  })

  it('goes straight on when the first tap lets the sound through', () => {
    player.audioOut.unlocked = false
    live(5)
    const at = sync.currentTime
    player.audioOut.until = 0
    player.audioOut.unlocked = true
    live(0.5)
    expect(sync.currentTime - at).toBeGreaterThan(0.4)
    expect(sync.currentTime - at).toBeLessThan(0.9)
    expect(drift()).toBeLessThan(0.1)
  })
})

it('plays on in a hidden tab, which has no screen refreshes', () => {
  vi.useFakeTimers()
  try {
    sync.stop()
    player.audio.canPlay = false
    sync = new JSMpegSync(player, { ask: (word) => asked.push(word), onEnd: ended })
    arrive('video', 0, 6)
    vi.advanceTimersByTime(3000)
    expect(sync.currentTime).toBeGreaterThan(2.5)
    expect(sync.buffered).toBe(true)
    sync.stop()
    const at = sync.currentTime
    vi.advanceTimersByTime(3000)
    expect(sync.currentTime).toBe(at)
  } finally { vi.useRealTimers() }
})

it('shows the end of a picture that outlasts its sound', () => {
  arrive('video', 0, 2)
  arrive('audio', 0, 1)
  sync.finish(1000, 'Stream ended')
  watch(2.5)
  expect(player.video.decodedTime).toBeGreaterThan(1.8)
  expect(ended).toHaveBeenCalled()
})
