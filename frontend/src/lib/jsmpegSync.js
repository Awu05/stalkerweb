const START_SECS = 0.5          // buffered before playing, at first and after running dry
const BUFFER_HIGH_SECS = 8      // buffered when the server is asked to pause…
const BUFFER_LOW_SECS = 4       // …and to go on
const AUDIO_SCHEDULE_SECS = 1.5 // handed to Web Audio ahead, past a busy page and the 1 s timers of a hidden tab
const LOCKED_SCHEDULE_SECS = 0.25 // while the browser holds sound back: the first tap drops this much
const NO_SOUND_SECS = 2         // of picture waiting with no sound coming: it goes on alone
const DRIFT_SECS = 0.05
const MP2_BYTES_PER_SEC = 128_000 / 8   // as FfmpegService.js encodes it
const MP2_FRAME_SECS = 1152 / 44_100
const MAX_SILENCE_SECS = 20    // written into a hole in the sound; all before a longer one has been heard
const FRAMES_PER_STEP = 8       // decoded at most per step, to catch up
const STEP_MS = 100             // a hidden tab has no screen refreshes

/** An MP2 frame like the one `sound` starts with, but empty. */
function silentFrame(sound) {
  const frame = new Uint8Array(Math.floor(MP2_FRAME_SECS * MP2_BYTES_PER_SEC))
  frame.set(sound.subarray(0, 4))
  frame[2] &= ~2   // not padded
  return frame
}

/**
 * Keeps a streaming JSMpeg player's picture with its sound. By itself JSMpeg
 * ignores the stream's timestamps: it shows each picture as it arrives and
 * queues the sound apart from it, so every hiccup moves the two against each
 * other. Here the sound is the clock, and the picture waits for it.
 */
export default class JSMpegSync {
  /**
   * @param {object} player            a JSMpeg.Player
   * @param {object} o
   * @param {(word: string) => void} o.ask  tells the server 'pause' or 'resume'
   * @param {(code: number, reason: string) => void} o.onEnd  all that had arrived before finish() has played
   */
  constructor(player, { ask, onEnd }) {
    Object.assign(this, { player, ask, onEnd })
    this.first = null       // the stream's first timestamp
    this.received = 0       // the last one, of either track
    this.position = 0       // what is seen and heard now
    this.running = false
    this.holding = false    // the server was asked to pause
    this.closing = null     // finish()'s { code, reason }
    this.sounding = false   // sound was queued: with none left, all decoded was heard
    this.steppedAt = null
    for (const track of [player.video, player.audio]) if (track) this.watch(track)
    player.updateForStreaming = () => this.step()
    this.timer = setInterval(() => this.step(), STEP_MS)
  }

  stop() { clearInterval(this.timer) }

  /** Seconds into the stream. */
  get currentTime() { return this.first === null ? 0 : this.position - this.first }
  get ahead() { return this.received - this.position }
  get buffered() { return !!this.closing || (this.running && this.ahead > START_SECS) }

  /** Starts a decoder's own count of time at its track's first timestamp, and keeps the sound's right. */
  watch(track) {
    const write = track.write
    const isSound = track === this.player.audio
    let begun = false
    let due = 0   // where the decoder will put the next sound
    track.write = (pts, buffers) => {
      if (this.first === null) this.first = this.position = this.received = pts
      if (!begun) {
        begun = true
        track.startTime = track.decodedTime = due = isSound ? Math.min(pts, this.first) : pts
      }
      this.received = Math.max(this.received, pts)
      if (isSound) {
        const hole = pts - due
        if (hole > MAX_SILENCE_SECS) {
          track.decodedTime += hole
          this.sounding = false   // the picture gets there by the wall clock
          due = pts
        } else if (hole > DRIFT_SECS) {
          const silence = Array(Math.round(hole / MP2_FRAME_SECS)).fill(silentFrame(buffers[0]))
          write.call(track, due, silence)
          due += silence.length * MP2_FRAME_SECS
        }
        due += buffers.reduce((n, b) => n + b.length, 0) / MP2_BYTES_PER_SEC
      }
      write.call(track, pts, buffers)
      this.askForMore()
    }
  }

  askForMore() {
    if (this.closing) return
    const hold = this.ahead > (this.holding ? BUFFER_LOW_SECS : BUFFER_HIGH_SECS)
    if (hold === this.holding) return
    this.holding = hold
    this.ask(hold ? 'pause' : 'resume')
  }

  /** The connection is over: plays what is left, then says so. */
  finish(code, reason) {
    this.closing = { code, reason }
    if (this.first === null || this.ahead <= 0) this.onEnd(code, reason)
  }

  step(now = performance.now() / 1000) {
    const elapsed = now - (this.steppedAt ?? now)
    this.steppedAt = now
    if (this.first === null) return
    if (!this.running) {
      if (this.ahead < START_SECS && !this.closing) return
      this.running = true
    }
    if (!this.playSound()) {
      // No sound track, or past its end: the picture goes on by the wall clock.
      if (this.closing || this.ahead > NO_SOUND_SECS) {
        this.position = Math.min(this.received, this.position + elapsed)
      } else this.running = false
    }
    this.showPicture()
    this.askForMore()
    if (this.closing && this.ahead <= DRIFT_SECS) this.onEnd(this.closing.code, this.closing.reason)
  }

  /** Queues the sound that is due and moves the clock along it. False when none is playing. */
  playSound() {
    const { audio, audioOut } = this.player
    if (!audio?.canPlay) return false
    if (!audioOut.enqueuedTime) {
      if (this.sounding) this.position = Math.max(this.position, audio.decodedTime)
      if (audio.decodedTime > this.position + DRIFT_SECS) return false
      // Sound the picture went past without is skipped.
      audioOut.enabled = false
      while (audio.decodedTime < this.position - DRIFT_SECS && audio.decode()) { /* skipped */ }
      audioOut.enabled = true
      if (audio.decodedTime < this.position - DRIFT_SECS) return false
    }
    const ahead = audioOut.unlocked ? AUDIO_SCHEDULE_SECS : LOCKED_SCHEDULE_SECS
    while (audioOut.enqueuedTime < ahead && audio.decode()) { /* queued */ }
    if (!audioOut.enqueuedTime) return false
    this.sounding = true
    this.position = Math.max(this.position, audio.decodedTime - audioOut.enqueuedTime)
    return true
  }

  showPicture() {
    const { video } = this.player
    for (let n = 0; n < FRAMES_PER_STEP && video?.canPlay && video.decodedTime <= this.position; n++) {
      if (!video.decode()) return
    }
  }
}
