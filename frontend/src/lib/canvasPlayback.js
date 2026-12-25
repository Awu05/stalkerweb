// Canvas playback for Tesla's in-car browser (for passengers).
//
// Tesla pauses every <video>/<audio> element when the car leaves Park. The
// canvas player connects to /api/canvas/stream instead, where FFmpeg sends
// MPEG1 + MP2 in MPEG-TS and JSMpeg draws it on a canvas with WebAudio. No
// media element is involved, so the car has nothing to pause.

import { useCallback, useEffect, useState } from 'react'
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

/** The absolute ws:// or wss:// URL for a canvas stream, with only meaningful params. */
export function canvasWsUrl(params, loc = window.location) {
  const url = new URL('/api/canvas/stream', loc.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  for (const [k, v] of Object.entries(params)) {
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

let scriptPromise = null

/** Loads the vendored JSMpeg decoder on first use. */
export function loadJSMpeg() {
  if (typeof window !== 'undefined' && window.JSMpeg) return Promise.resolve(window.JSMpeg)
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = JSMPEG_URL
      script.async = true
      script.onload = () => (window.JSMpeg ? resolve(window.JSMpeg) : reject(new Error('JSMpeg did not load')))
      script.onerror = () => reject(new Error('JSMpeg did not load'))
      document.head.appendChild(script)
    }).catch((e) => { scriptPromise = null; throw e })
  }
  return scriptPromise
}
