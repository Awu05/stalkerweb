import Mp4Stream from './mp4Stream'

const START_SECS = 1            // buffered before playing, at first and after running dry
const BUFFER_HIGH_SECS = 30     // buffered when the server is asked to pause…
const BUFFER_LOW_SECS = 20      // …and to go on
const DECODED_FRAMES = 6
const DECODE_QUEUE = 8
const AUDIO_DECODE_SECS = 2     // sound decoded this far ahead
const AUDIO_SCHEDULE_SECS = 1.5 // and handed to Web Audio, past the 1 s timers of a hidden tab
const STEP_MS = 100
const AAC_FRAME = 1024          // samples
const DRIFT_US = 50_000

/**
 * Plays one H.264/AAC stream from /api/canvas/stream?format=mp4: WebCodecs
 * decodes it, a canvas shows it and Web Audio plays the sound.
 *
 * Time is the audio clock while the browser plays sound, else the wall clock,
 * and stands still while there is nothing left to show or play.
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
    this.arrived = { video: 0, audio: 0 }   // seconds, per track
    this.holding = false     // the server was asked to pause
    this.closing = null      // the socket's { code, reason }
    this.flushed = null      // null, 'pending' or 'done'
    this.videoChunks = []
    this.audioChunks = []
    this.audioDue = null     // where the decoder will put the next sound, in µs
    this.frames = []
    this.sounds = []         // { ts, end, buffer, source }

    this.audio = new AudioContext()
    this.gain = this.audio.createGain()
    this.gain.connect(this.audio.destination)
    this.volume = volume
    this.audible = this.audio.state === 'running'
    this.audio.onstatechange = () => this.switchClock()

    this.mp4 = new Mp4Stream({
      onTracks: (configs) => this.configure(configs),
      onSamples: (kind, samples) => this.receive(kind, samples),
    })

    this.socket = new WebSocket(url)
    this.socket.binaryType = 'arraybuffer'
    this.socket.onmessage = ({ data }) => this.guard(() => {
      this.onData()
      this.mp4.push(data)
      this.step()
    })
    this.socket.onclose = ({ code, reason }) => this.guard(() => {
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

  /** How far the stream has arrived. One track may end, or drop out, before the other. */
  get received() { return Math.max(this.arrived.video, this.arrived.audio) }

  /** There is still something to play, so a silent connection doesn't matter yet. */
  get buffered() { return this.started && (!!this.closing || this.received > this.currentTime) }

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

  configure({ video, audio }) {
    if (!video && !audio) throw new Error('no picture or sound in the stream')
    if (video) {
      this.videoDecoder = new VideoDecoder({
        output: (frame) => {
          if (this.stopped) return frame.close()
          this.frames.push(frame)
          this.step()
        },
        error: (e) => this.end(1011, e.message),
      })
      this.videoDecoder.configure(video)
    }
    if (audio) {
      this.audioConfig = audio
      this.openAudioDecoder()
    }
  }

  openAudioDecoder() {
    const decoder = new AudioDecoder({
      output: (data) => this.addSound(data),
      error: (e) => {
        if (this.audioDecoder !== decoder) return   // replaced since
        if (!this.videoDecoder) return this.end(1011, e.message)
        // The picture goes on without sound.
        this.audioDecoder = null
        this.audioChunks = []
        this.arrived.audio = 0
      },
    })
    this.audioDecoder = decoder
    decoder.configure(this.audioConfig)
  }

  /**
   * Decoders take only their first sound's timestamp and count on from there: a
   * jump needs a new one. Sound for a time that already has some is left out.
   */
  decodeSound(chunk) {
    const frame = (AAC_FRAME * 1e6) / this.audioConfig.sampleRate
    if (this.audioDue !== null && chunk.timestamp < this.audioDue - frame) return
    if (this.audioDue !== null && chunk.timestamp > this.audioDue + DRIFT_US) {
      const old = this.audioDecoder
      old.flush().catch(() => {}).then(() => { if (old.state !== 'closed') old.close() })
      this.openAudioDecoder()
      this.audioDue = null
    }
    this.audioDue = (this.audioDue ?? chunk.timestamp) + frame
    this.audioDecoder.decode(chunk)
  }

  receive(kind, samples) {
    if (kind === 'audio' && !this.audioDecoder) return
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
    this.arrived[kind] = (last.cts + last.duration) / last.timescale
  }

  addSound(data) {
    if (!this.stopped) {
      const buffer = this.audio.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate)
      for (let i = 0; i < data.numberOfChannels; i++) {
        data.copyTo(buffer.getChannelData(i), { planeIndex: i, format: 'f32-planar' })
      }
      const ts = data.timestamp / 1e6
      this.sounds.push({ ts, end: ts + buffer.duration, buffer, source: null })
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
      const ahead = this.received - this.currentTime
      const enough = this.closing || ahead >= START_SECS
      if (this.frames.length || (this.sounds.length && enough)) this.markStarted()
      if (this.stopped) return

      if (this.origin === null) {
        if (enough && (this.frames.length || this.sounds.length)) this.run()
      } else if (!this.closing && ahead <= 0) this.freeze()

      this.show()
      this.schedule()
      this.askForMore(ahead)
      if (this.closing && this.finished()) this.end(this.closing.code, this.closing.reason)
    })
  }

  decode() {
    const video = this.videoDecoder
    while (this.videoChunks.length && this.frames.length < DECODED_FRAMES && video.decodeQueueSize < DECODE_QUEUE) {
      video.decode(this.videoChunks.shift())
    }
    const until = (this.currentTime + AUDIO_DECODE_SECS) * 1e6
    while (this.audioDecoder?.state === 'configured' && this.audioChunks.length && this.audioChunks[0].timestamp < until) {
      this.decodeSound(this.audioChunks.shift())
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
