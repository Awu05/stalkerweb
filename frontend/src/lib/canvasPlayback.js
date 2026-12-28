// Canvas playback for Tesla's in-car browser (for passengers).
//
// Tesla pauses every <video>/<audio> element when the car leaves Park. The
// canvas player connects to /api/canvas/stream instead, decodes the video itself
// and draws it on a canvas with WebAudio sound. No media element is involved,
// so the car has nothing to pause.
//
// WebCodecs (webCodecsPlayer.js) does the decoding: H.264 and AAC, in 720p.
// Browsers only offer it on HTTPS pages (and localhost); elsewhere JSMpeg does,
// from MPEG1 and MP2.

import { useCallback, useEffect, useState } from 'react'
import JSMpegSync from './jsmpegSync'
import { getViewerId } from './viewer'

const JSMPEG_URL = '/jsmpeg.min.js'

const KEY = 'sw:canvasPlayback'
const EVENT = 'sw:canvas-playback'

export function canvasPlaybackEnabled() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setCanvasPlayback(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* storage unavailable */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT))
}

/** Whether this browser is using the canvas player, kept in step across screens. */
export function useCanvasPlayback() {
  const [on, setOnState] = useState(canvasPlaybackEnabled)
  useEffect(() => {
    const sync = () => setOnState(canvasPlaybackEnabled())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const set = useCallback((next) => setCanvasPlayback(next), [])
  return [on, set]
}

/** The absolute ws:// or wss:// URL for this viewer's canvas stream, with only meaningful params. */
export function canvasWsUrl(params, loc = window.location) {
  const url = new URL('/api/canvas/stream', loc.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [k, v] of Object.entries({ ...params, viewer: getViewerId() })) {
    if (v === undefined || v === null || v === '' || v === 0 || v === '0') continue
    url.searchParams.set(k, String(v))
  }
  return url.toString()
}

/** VOD duration (and codecs) from the server, before the canvas stream starts. */
export async function fetchCanvasInfo(params) {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === 0 || v === '0') continue
    q.set(k, String(v))
  }
  const viewer = getViewerId()
  const r = await fetch(`/api/canvas/info?${q}`, {
    headers: viewer ? { 'X-Viewer': viewer } : undefined,
  })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error || r.statusText || 'Could not read the title')
  return body
}

/**
 * A JSMpeg `source` class for one WebSocket. Unlike JSMpeg's own it reports
 * every close and never reconnects by itself: the player decides that.
 */
function socketSource({ onData, onClose }) {
  return class {
    streaming = true
    established = false
    completed = false
    progress = 0

    constructor(url) { this.url = url }
    connect(destination) { this.destination = destination }
    start() {
      this.socket = new WebSocket(this.url)
      this.socket.binaryType = 'arraybuffer'
      this.socket.onmessage = (ev) => {
        this.established = true
        this.destination.write(ev.data)
        onData()
      }
      this.socket.onclose = (ev) => onClose(ev.code, ev.reason)
    }
    resume() {}
    send(word) { if (this.socket.readyState === WebSocket.OPEN) this.socket.send(word) }
    destroy() {
      if (!this.socket) return
      this.socket.onmessage = this.socket.onclose = null
      this.socket.close()
    }
  }
}

/**
 * Compiles JSMpeg's decoder up front. A player made before it's ready opens
 * its socket later on its own, even if it was destroyed meanwhile.
 */
function wasmReady(JSMpeg) {
  if (!JSMpeg.WASMModule.IsSupported()) return JSMpeg
  const module = JSMpeg.WASMModule.GetModule()
  if (module.ready) return JSMpeg
  return new Promise((resolve) => {
    module.loadFromBuffer(JSMpeg.Base64ToArrayBuffer(JSMpeg.WASM_BINARY_INLINED), () => resolve(JSMpeg))
  })
}

let scriptPromise = null

/** Loads the vendored JSMpeg decoder on first use. */
function loadJSMpeg() {
  scriptPromise ??= window.JSMpeg ? Promise.resolve(window.JSMpeg) : new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = JSMPEG_URL
    script.async = true
    script.onload = () => (window.JSMpeg ? resolve(window.JSMpeg) : reject(new Error('JSMpeg did not load')))
    script.onerror = () => reject(new Error('JSMpeg did not load'))
    document.head.appendChild(script)
  }).catch((e) => { scriptPromise = null; throw e })
  return scriptPromise.then(wasmReady)
}

/**
 * While the browser holds audio back (until the first tap), JSMpeg would queue
 * it all and play it late. Marked locked, it drops the sound and keeps time.
 */
function dropAudioWhileSuspended(out) {
  if (!out) return
  const sync = () => {
    const running = out.context.state === 'running'
    if (running && !out.unlocked) out.resetEnqueuedTime()
    out.unlocked = running
  }
  out.context.onstatechange = sync
  sync()
}

const JSMPEG_GAIN = 2   // its MP2 decoder puts sound out at half strength

/** JSMpeg with the interface of WebCodecsPlayer. */
function jsmpegPlayer(JSMpeg) {
  return class {
    constructor(url, { canvas, volume, onData, onStart, onClose }) {
      this.player = new JSMpeg.Player(url, {
        source: socketSource({ onData: () => { onData(); onStart(); this.sync.step() }, onClose: (code, reason) => this.sync.finish(code, reason) }),
        canvas,
        audio: true,
        loop: false,
        pauseWhenHidden: false,
        // Well over the seconds jsmpegSync.js lets arrive before they play.
        videoBufferSize: 6 * 1024 * 1024,
        audioBufferSize: 512 * 1024,
      })
      this.sync = new JSMpegSync(this.player, { ask: (word) => this.player.source.send(word), onEnd: onClose })
      this.volume = volume
      dropAudioWhileSuspended(this.player.audioOut)
    }
    set volume(v) { this.player.volume = v * JSMPEG_GAIN }
    get currentTime() { return this.sync.currentTime }
    get buffered() { return this.sync.buffered }
    resumeAudio() {
      const context = this.player.audioOut?.context
      if (context?.state === 'suspended') context.resume().catch(() => {})
    }
    stop() {
      this.sync.stop()
      this.player.pause()
      this.player.source.destroy()
    }
    destroy() {
      this.sync.stop()
      if (this.player.audioOut) this.player.audioOut.context.onstatechange = null
      this.player.destroy()
    }
  }
}

async function canUseWebCodecs() {
  if (typeof VideoDecoder !== 'function' || typeof AudioDecoder !== 'function') return false
  try {
    const [video, audio] = await Promise.all([
      VideoDecoder.isConfigSupported({ codec: 'avc1.64001f' }),
      AudioDecoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 }),
    ])
    return video.supported && audio.supported
  } catch { return false }
}

/** The best player this browser can run: { Player, format }, `format` being the stream it takes. */
export async function loadCanvasEngine() {
  if (await canUseWebCodecs()) return { Player: (await import('./webCodecsPlayer')).default, format: 'mp4' }
  return { Player: jsmpegPlayer(await loadJSMpeg()), format: '' }
}
