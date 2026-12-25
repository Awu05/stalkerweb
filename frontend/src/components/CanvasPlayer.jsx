import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle, ArrowLeft, Loader2, Maximize, Minimize, Pause, Play, RotateCcw, Volume2, VolumeX,
} from 'lucide-react'
import { formatTime } from '@/lib/formatTime'
import { loadJSMpeg, socketSource } from '@/lib/canvasPlayback'
import { Slider } from '@/components/ui/slider'
import CanvasModeMenu from '@/components/CanvasModeMenu'

const SILENCE_TIMEOUT_MS = 15_000
const RECONNECT_MS = 5_000
const DEFAULT_VOLUME = 80
const VOLUME_KEY = 'sw:canvasVolume'
// Closes that reconnecting can't fix: no access, too many streams.
const REFUSED = new Set([1008, 1013])

function savedVolume() {
  try {
    const raw = localStorage.getItem(VOLUME_KEY)
    const v = raw === null ? NaN : Number(raw)
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : DEFAULT_VOLUME
  } catch { return DEFAULT_VOLUME }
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

/**
 * Plays a /api/canvas/stream WebSocket through JSMpeg on a canvas, with
 * WebAudio sound — no <video> or <audio> element, so Tesla's Drive-mode browser
 * has nothing to pause. Used for both Live TV and VOD.
 *
 * The server sends in real time and can't be paused, so each `run` is one
 * stream from one position: pausing ends it, and playing, seeking and retrying
 * start another. `startAt` is only where the first one starts.
 */
export default function CanvasPlayer({
  wsUrl, isLive = false, startAt = 0, duration = 0, title = '',
  onBack, onSeek, onTime, onPause, headerExtra, children,
}) {
  const containerRef = useRef(null)
  const canvasRef = useRef(null)
  const playerRef = useRef(null)
  const haltRef = useRef(null)
  const timeRef = useRef(startAt)
  const playedUrlRef = useRef(null)   // the last wsUrl that sent anything

  const [volume, setVolume] = useState(savedVolume)
  const [muted, setMuted] = useState(false)
  const [status, setStatus] = useState('connecting')   // connecting | playing | paused | ended | error
  const [error, setError] = useState('')
  const [run, setRun] = useState({ from: startAt })
  const [time, setTime] = useState(startAt)
  const [scrub, setScrub] = useState(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const latest = useRef({})
  useEffect(() => { latest.current = { onTime, onPause, duration, gain: muted ? 0 : volume / 100 } })

  useEffect(() => {
    if (playerRef.current) playerRef.current.volume = muted ? 0 : volume / 100
    try { localStorage.setItem(VOLUME_KEY, String(volume)) } catch { /* storage blocked */ }
  }, [volume, muted])

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    let over = false
    let started = false
    let player = null
    let silence = null
    let reconnect = null

    const tick = () => {
      if (!started || isLive) return
      const { duration: total, onTime: report } = latest.current
      const at = run.from + Math.max(0, player.currentTime)
      timeRef.current = total > 0 ? Math.min(total, at) : at
      setTime(timeRef.current)
      report?.(timeRef.current)
    }
    const ticker = setInterval(tick, 500)

    // Ends this run, leaving its last frame on the canvas.
    const halt = () => {
      if (over) return
      tick()
      over = true
      clearInterval(ticker)
      clearTimeout(silence)
      if (player) { player.pause(); player.source.destroy() }
    }
    const fail = (message) => { setError(message); setStatus('error') }

    const lost = (code, reason) => {
      if (over) return
      halt()
      if (isLive) {
        // One that was playing comes back by itself; a lost connection may take several tries.
        const wasPlaying = started || (code === 1006 && playedUrlRef.current === wsUrl)
        if (wasPlaying && !REFUSED.has(code)) {
          setStatus('connecting')
          reconnect = setTimeout(() => setRun({ from: 0 }), RECONNECT_MS)
        } else fail(reason || 'Could not start the canvas stream.')
      } else if (code === 1000 && started) {
        setStatus('ended')
        latest.current.onPause?.()
      } else {
        fail(`The canvas stream stopped${reason ? `: ${reason}` : ''}. Tap Retry to reconnect.`)
        latest.current.onPause?.()
      }
    }

    const awaitData = () => {
      clearTimeout(silence)
      silence = setTimeout(() => {
        if (started) return lost(1006, 'no data from the server')
        halt()
        fail('The canvas stream did not start. The server or the source is not answering.')
      }, SILENCE_TIMEOUT_MS)
    }

    const onData = () => {
      if (over) return
      awaitData()
      if (started) return
      started = true
      playedUrlRef.current = wsUrl
      setStatus('playing')
    }

    setStatus('connecting')
    setError('')
    setScrub(null)
    timeRef.current = run.from
    setTime(run.from)
    awaitData()

    loadJSMpeg().then((JSMpeg) => {
      if (over) return
      const url = new URL(wsUrl)
      if (run.from >= 1) url.searchParams.set('start', String(Math.floor(run.from)))
      player = new JSMpeg.Player(url.toString(), {
        source: socketSource({ onData, onClose: lost }),
        canvas: canvasRef.current,
        audio: true,
        loop: false,
        pauseWhenHidden: false,
        maxAudioLag: 1,
        videoBufferSize: 1024 * 1024,
        audioBufferSize: 256 * 1024,
      })
      playerRef.current = player
      player.volume = latest.current.gain
      dropAudioWhileSuspended(player.audioOut)
    }).catch((e) => {
      if (over) return
      halt()
      fail(e.message || 'Could not load the canvas player.')
    })

    haltRef.current = halt
    return () => {
      halt()
      clearTimeout(reconnect)
      playerRef.current = null
      if (player?.audioOut) player.audioOut.context.onstatechange = null
      player?.destroy()
    }
  }, [wsUrl, isLive, run])

  function unlockAudio() {
    const context = playerRef.current?.audioOut?.context
    if (context?.state === 'suspended') context.resume().catch(() => {})
  }

  const playFrom = (at) => setRun({ from: isLive ? 0 : at })

  function togglePlay() {
    if (status === 'paused') return playFrom(timeRef.current)
    haltRef.current()
    setStatus('paused')
    onPause?.()
  }

  function seekTo(at) {
    setScrub(null)
    onSeek?.(at)
    playFrom(at)
  }

  function toggleMute() {
    if (!muted && volume > 0) return setMuted(true)
    setMuted(false)
    if (volume === 0) setVolume(DEFAULT_VOLUME)
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) containerRef.current?.requestFullscreen?.()
    else document.exitFullscreen?.()
  }

  const shownTime = scrub != null ? scrub : time
  const playing = status === 'playing'
  const waiting = status === 'connecting' || status === 'error' || status === 'ended'

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-black overflow-hidden select-none"
      onPointerDown={unlockAudio}
    >
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full object-contain" />

      {/* Top bar */}
      <div className="absolute top-0 inset-x-0 z-20 flex items-center gap-2 h-14 px-3 bg-gradient-to-b from-black/80 to-transparent">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            title="Back"
            className="p-2 rounded hover:bg-white/10 text-white/85 hover:text-white transition-colors"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white truncate">{title}</p>
          {isLive && <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-live)]">Live</p>}
        </div>
        {headerExtra}
        <CanvasModeMenu iconSize={18} menuClassName="top-full bottom-auto mt-2" />
      </div>

      {waiting && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/50 px-6 text-center">
          {status === 'connecting' && (
            <>
              <Loader2 size={32} className="animate-spin text-white/80" />
              <p className="text-xs text-white/60">Connecting to the canvas stream…</p>
            </>
          )}
          {status === 'error' && (
            <>
              <AlertCircle size={32} className="text-[var(--color-live)]" />
              <p className="text-xs text-white/80 max-w-sm">{error}</p>
              <button
                type="button"
                onClick={() => playFrom(timeRef.current)}
                className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-white/15 hover:bg-white/25 text-xs text-white"
              >
                Retry
              </button>
            </>
          )}
          {status === 'ended' && (
            <>
              <p className="text-xs text-white/80">Finished.</p>
              <button
                type="button"
                onClick={() => seekTo(0)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] bg-white/15 hover:bg-white/25 text-xs text-white"
              >
                <RotateCcw size={13} /> Play again
              </button>
            </>
          )}
        </div>
      )}

      {/* Bottom controls */}
      <div className="absolute bottom-0 inset-x-0 z-20 px-4 pt-2 pb-3 bg-gradient-to-t from-black/85 to-transparent">
        {!isLive && duration > 0 && (
          <div>
            <Slider
              min={0} max={duration} step={1}
              value={[Math.min(duration, Math.max(0, shownTime))]}
              onValueChange={([v]) => setScrub(v)}
              onValueCommit={([v]) => seekTo(v)}
              aria-label="Seek"
              className="w-full py-1.5 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-white/50 -mt-1">
              <span>{formatTime(shownTime)}</span>
              <span>-{formatTime(Math.max(0, duration - shownTime))}</span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            disabled={waiting}
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause' : 'Play'}
            className="p-1 text-white/90 hover:text-white transition-colors disabled:opacity-40"
          >
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
              title={muted || volume === 0 ? 'Unmute' : 'Mute'}
              className="p-1 text-white/90 hover:text-white transition-colors"
            >
              {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <Slider
              min={0} max={100} step={1}
              value={[muted ? 0 : volume]}
              onValueChange={([v]) => { setVolume(v); setMuted(false) }}
              aria-label="Volume"
              className="w-20"
            />
          </div>
          <div className="flex-1" />
          {isLive && <span className="text-[10px] uppercase tracking-wide text-white/50">Canvas</span>}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="p-1 text-white/85 hover:text-white transition-colors"
          >
            {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
          </button>
        </div>
      </div>

      {/* Inside the container, so it also shows in fullscreen */}
      {children}
    </div>
  )
}
