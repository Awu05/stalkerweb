import { createFile, DataStream, Endianness } from 'mp4box'

const START_SECS = 1            // buffered before playing, at first and after running dry
const BUFFER_HIGH_SECS = 30     // buffered when the server is asked to pause…
const BUFFER_LOW_SECS = 20      // …and to go on
const DECODED_FRAMES = 6
const DECODE_QUEUE = 8
const AUDIO_DECODE_SECS = 2     // sound decoded this far ahead
const AUDIO_SCHEDULE_SECS = 1.5 // and handed to Web Audio, past the 1 s timers of a hidden tab
const STEP_MS = 100

const entryOf = (mp4, track) => mp4.getTrackById(track.id).mdia.minf.stbl.stsd.entries[0]

function videoDescription(mp4, track) {
  const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN)
  entryOf(mp4, track).avcC.write(stream)
  return new Uint8Array(stream.buffer, 8)   // without the box header
}

const audioDescription = (mp4, track) => entryOf(mp4, track).esds?.esd?.descs?.[0]?.descs?.[0]?.data

/**
 * Plays one H.264/AAC stream from /api/canvas/stream?format=mp4: MP4Box splits
 * it, WebCodecs decodes it, a canvas shows it and Web Audio plays the sound.
 *
 * Time is the audio clock while the browser plays sound, else the wall clock,
 * and stands still while there is nothing left to show.
 *
 *   onData()              something arrived
 *   onStart()             the first picture (or sound, without one) is decoded
 *   onClose(code, reason) the stream is over: a socket close, once what had
 *                         arrived has played, or 1011 for a decoding error
 */
export default class WebCodecsPlayer {
  constructor(url, { canvas, volume, onData, onStart, onClose }) {
    Object.assign(this, { canvas, onData, onStart, onClose })
    this.stopped = false
    this.started = false
    this.position = 0        // seconds, while `origin` is null
    this.origin = null       // the clock's reading at 0 s, while playing
    this.received = 0        // seconds of the main track that have arrived
    this.bytes = 0
    this.holding = false     // the server was asked to pause
    this.closing = null      // the socket's { code, reason }
    this.flushed = null      // null, 'pending' or 'done'
    this.videoChunks = []
    this.audioChunks = []
    this.frames = []
    this.sounds = []         // { ts, end, buffer, source }

    this.audio = new AudioContext()
    this.gain = this.audio.createGain()
    this.gain.connect(this.audio.destination)
    this.volume = volume
    this.audible = this.audio.state === 'running'
    this.audio.onstatechange = () => this.switchClock()

    this.mp4 = createFile()
    this.mp4.onReady = (info) => this.guard(() => this.configure(info))
    this.mp4.onSamples = (id, kind, samples) => this.guard(() => this.receive(id, kind, samples))
    this.mp4.onError = (_module, message) => this.end(1011, message)

    this.socket = new WebSocket(url)
    this.socket.binaryType = 'arraybuffer'
    this.socket.onmessage = ({ data }) => this.guard(() => {
      this.onData()
      data.fileStart = this.bytes
      this.bytes += data.byteLength
      this.mp4.appendBuffer(data)
      this.step()
    })
    this.socket.onclose = ({ code, reason }) => this.guard(() => {
      this.mp4.flush()
      this.closing = { code, reason }
      this.step()
    })

    this.timer = setInterval(() => this.step(), STEP_MS)
    const paint = () => { this.step(); this.raf = requestAnimationFrame(paint) }
    this.raf = requestAnimationFrame(paint)
  }

  set volume(v) { this.gain.gain.value = v }

  get currentTime() {
    return this.origin === null ? this.position : Math.max(this.position, this.clock() - this.origin)
  }

  /** Nothing more is expected for now: the buffer is full, or everything has arrived. */
  get idle() { return this.started && (this.holding || !!this.closing) }

  resumeAudio() {
    if (this.audio.state === 'suspended') this.audio.resume().catch(() => {})
  }

  /** Stops for good, leaving the last frame on the canvas. */
  stop() {
    if (this.stopped) return
    this.position = this.currentTime
    this.origin = null
    this.stopped = true
    clearInterval(this.timer)
    cancelAnimationFrame(this.raf)
    this.socket.onmessage = this.socket.onclose = null
    this.socket.close()
    this.audio.onstatechange = null
    this.silence()
    this.audio.close().catch(() => {})
    for (const decoder of [this.videoDecoder, this.audioDecoder]) if (decoder && decoder.state !== 'closed') decoder.close()
    for (const frame of this.frames) frame.close()
    this.frames = []
    this.videoChunks = []
    this.audioChunks = []
    this.sounds = []
  }

  destroy() { this.stop() }

  end(code, reason) {
    if (this.stopped) return
    this.stop()
    this.onClose(code, reason)
  }

  guard(work) {
    if (this.stopped) return
    try { work() } catch (e) { this.end(1011, e.message) }
  }

  // ── Arriving ────────────────────────────────────────────────────────────────

  configure({ videoTracks: [video], audioTracks: [audio] }) {
    this.mainTrack = video ?? audio
    if (!this.mainTrack) throw new Error('no picture or sound in the stream')
    if (video) {
      this.videoDecoder = new VideoDecoder({
        output: (frame) => {
          if (this.stopped) return frame.close()
          this.frames.push(frame)
          this.step()
        },
        error: (e) => this.end(1011, e.message),
      })
      this.videoDecoder.configure({ codec: video.codec, description: videoDescription(this.mp4, video) })
      this.mp4.setExtractionOptions(video.id, 'video', { nbSamples: 5 })
    }
    if (audio && typeof AudioDecoder === 'function') {
      this.audioDecoder = new AudioDecoder({
        output: (data) => this.addSound(data),
        error: () => { this.audioChunks = [] },   // the picture goes on without sound
      })
      this.audioDecoder.configure({
        codec: audio.codec,
        sampleRate: audio.audio.sample_rate,
        numberOfChannels: audio.audio.channel_count,
        description: audioDescription(this.mp4, audio),
      })
      this.mp4.setExtractionOptions(audio.id, 'audio', { nbSamples: 5 })
    }
    this.mp4.start()
  }

  receive(id, kind, samples) {
    const Chunk = kind === 'video' ? EncodedVideoChunk : EncodedAudioChunk
    const chunks = kind === 'video' ? this.videoChunks : this.audioChunks
    for (const s of samples) {
      chunks.push(new Chunk({
        type: s.is_sync ? 'key' : 'delta',
        timestamp: Math.round((s.cts * 1e6) / s.timescale),
        duration: Math.round((s.duration * 1e6) / s.timescale),
        data: s.data,
      }))
    }
    const last = samples.at(-1)
    if (id === this.mainTrack.id) this.received = (last.cts + last.duration) / last.timescale
    this.mp4.releaseUsedSamples(id, last.number + 1)   // the chunks have their own copy
  }

  addSound(data) {
    if (!this.stopped) {
      const buffer = this.audio.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate)
      for (let i = 0; i < data.numberOfChannels; i++) {
        data.copyTo(buffer.getChannelData(i), { planeIndex: i, format: 'f32-planar' })
      }
      const ts = data.timestamp / 1e6
      this.sounds.push({ ts, end: ts + buffer.duration, buffer, source: null })
      if (!this.videoDecoder) this.markStarted()
    }
    data.close()
  }

  markStarted() {
    if (this.started) return
    this.started = true
    if (this.frames.length) this.position = this.frames[0].timestamp / 1e6
    this.onStart()
  }

  // ── The clock ───────────────────────────────────────────────────────────────

  clock() { return this.audible ? this.audio.currentTime : performance.now() / 1000 }

  run() { this.origin = this.clock() - this.position }

  freeze() {
    this.position = this.currentTime
    this.origin = null
    this.silence()
  }

  // The browser holds sound back until the first tap, and may stop it later.
  switchClock() {
    const running = this.origin !== null
    if (running) this.freeze()
    this.audible = this.audio.state === 'running'
    if (running) this.run()
  }

  /** Takes back what Web Audio hasn't played, to be scheduled again. */
  silence() {
    for (const sound of this.sounds) {
      sound.source?.stop()
      sound.source = null
    }
  }

  // ── Playing ─────────────────────────────────────────────────────────────────

  step() {
    this.guard(() => {
      this.decode()
      if (this.frames.length) this.markStarted()
      if (this.stopped) return

      const ahead = this.received - this.currentTime
      const hasOutput = this.videoDecoder ? this.frames.length > 0 : this.started
      if (this.origin === null) {
        if (hasOutput && (this.closing || ahead >= START_SECS)) this.run()
      } else if (!this.closing && ahead <= 0) this.freeze()

      this.show()
      this.schedule()
      this.askForMore(ahead)
      if (this.closing && this.finished()) this.end(this.closing.code, this.closing.reason)
    })
  }

  decode() {
    const { videoDecoder: video, audioDecoder: audio } = this
    while (this.videoChunks.length && this.frames.length < DECODED_FRAMES && video.decodeQueueSize < DECODE_QUEUE) {
      video.decode(this.videoChunks.shift())
    }
    const until = (this.currentTime + AUDIO_DECODE_SECS) * 1e6
    while (audio?.state === 'configured' && this.audioChunks.length && this.audioChunks[0].timestamp < until) {
      audio.decode(this.audioChunks.shift())
    }
    if (this.closing && !this.videoChunks.length && !this.flushed) {
      this.flushed = 'pending'
      Promise.resolve(video?.flush()).catch(() => {}).then(() => { this.flushed = 'done'; this.step() })
    }
  }

  show() {
    const now = this.currentTime * 1e6
    let frame = null
    while (this.frames.length && this.frames[0].timestamp <= now) {
      frame?.close()
      frame = this.frames.shift()
    }
    if (!frame) return
    const { canvas } = this
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
      canvas.width = frame.displayWidth
      canvas.height = frame.displayHeight
    }
    canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height)
    frame.close()
  }

  schedule() {
    const now = this.currentTime
    this.sounds = this.sounds.filter((s) => s.end > now)
    if (this.origin === null || !this.audible) return
    for (const sound of this.sounds) {
      if (sound.source || sound.ts > now + AUDIO_SCHEDULE_SECS) continue
      const late = this.audio.currentTime - (this.origin + sound.ts)
      sound.source = this.audio.createBufferSource()
      sound.source.buffer = sound.buffer
      sound.source.connect(this.gain)
      if (late > 0) sound.source.start(0, late)
      else sound.source.start(this.origin + sound.ts)
    }
  }

  askForMore(ahead) {
    if (this.closing) return
    const hold = ahead > (this.holding ? BUFFER_LOW_SECS : BUFFER_HIGH_SECS)
    if (hold === this.holding) return
    this.holding = hold
    this.socket.send(hold ? 'pause' : 'resume')
  }

  finished() {
    if (this.flushed !== 'done' || this.frames.length) return false
    return this.origin === null || this.currentTime >= this.received
  }
}
