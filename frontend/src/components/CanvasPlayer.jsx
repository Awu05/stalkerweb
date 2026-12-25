import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle, ArrowLeft, Loader2, Maximize, Minimize, Pause, Play, RotateCcw, Volume2, VolumeX,
} from 'lucide-react'
import { formatTime } from '@/lib/formatTime'
import { loadJSMpeg } from '@/lib/canvasPlayback'
import { Slider } from '@/components/ui/slider'
import CanvasModeMenu from '@/components/CanvasModeMenu'

const CONNECT_TIMEOUT_MS = 15_000

/**
 * Plays a /api/canvas/stream WebSocket through JSMpeg on a canvas, with
 * WebAudio sound — no <video> or <audio> element, so Tesla's Drive-mode browser
 * has nothing to pause. Used for both Live TV and VOD; VOD seeks by restarting
 * the stream at the chosen second.
 */
export default function CanvasPlayer({
  wsUrl, isLive = false, startAt = 0, duration = 0, title = '',
  onBack, onSeek, onTime, onPause, headerExtra, settings,
}) {
  const containerRef = useRef(null)
  const canvasRef = useRef(null)
  const playerRef = useRef(null)
  const onTimeRef = useRef(onTime)
  const onPauseRef = useRef(onPause)
  useEffect(() => { onTimeRef.current = onTime; onPauseRef.current = onPause })

  const [volume, setVolume] = useState(() => {
    try { const v = Number(localStorage.getItem('sw:canvasVolume')); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 80 } catch { return 80 }
  })
  const [muted, setMuted] = useState(false)
  const volumeRef = useRef(volume)
  const mutedRef = useRef(muted)
  useEffect(() => { volumeRef.current = volume; mutedRef.current = muted }, [volume, muted])
  useEffect(() => {
    const p = playerRef.current
    if (p) p.volume = muted ? 0 : volume / 100
    try { localStorage.setItem('sw:canvasVolume', String(volume)) } catch { /* storage blocked */ }
  }, [volume, muted])

  const [status, setStatus] = useState('connecting')   // connecting | playing | paused | ended | error
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(startAt)
  const [scrub, setScrub] = useState(null)
  const [retry, setRetry] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === containerRef.current)
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    let cancelled = false
    let player = null
    let timeout = null
    let socket = null
    let ended = false

    setStatus('connecting')
    setError('')
    setPlaying(false)
    setTime(startAt)
    setScrub(null)

    loadJSMpeg().then((JSMpeg) => {
      if (cancelled) return
      const url = new URL(wsUrl)
      if (!isLive && startAt > 0) url.searchParams.set('start', String(Math.floor(startAt)))
      player = new JSMpeg.Player(url.toString(), {
        canvas: canvasRef.current,
        audio: true,
        loop: false,
        pauseWhenHidden: false,
        reconnectInterval: isLive ? 5 : 0,
        maxAudioLag: 1,
        videoBufferSize: 1024 * 1024,
        audioBufferSize: 256 * 1024,
        onPlay: () => { if (!cancelled) { setPlaying(true); setStatus('playing') } },
        onPause: () => {
          if (cancelled) return
          setPlaying(false)
          if (!ended) { setStatus('paused'); onPauseRef.current?.() }
        },
        onSourceEstablished: () => { if (!cancelled) clearTimeout(timeout) },
        onVideoDecode: () => {
          if (cancelled) return
          clearTimeout(timeout)
          setStatus((s) => (s === 'ended' ? s : 'playing'))
        },
      })
      playerRef.current = player
      player.volume = mutedRef.current ? 0 : volumeRef.current / 100

      socket = player.source?.socket
      if (socket) {
        socket.addEventListener('open', () => { if (!cancelled) clearTimeout(timeout) })
        socket.addEventListener('close', (ev) => {
          if (cancelled) return
          if (isLive) {
            setPlaying(false)
            if (ev.code === 1008 || ev.code === 1011 || ev.code === 1013) {
              setError(ev.reason || 'Could not start the canvas stream.')
              setStatus('error')
            } else {
              setStatus('connecting')
            }
            return
          }
          if (ev.code === 1000 || ev.code === 1005) {
            ended = true
            setPlaying(false)
            setStatus('ended')
            onPauseRef.current?.()
          } else {
            setPlaying(false)
            setError(`The canvas stream stopped${ev.reason ? `: ${ev.reason}` : ''}. Tap Retry to reconnect.`)
            setStatus('error')
          }
        })
      }

      timeout = setTimeout(() => {
        if (!cancelled && !ended) {
          setError('The canvas stream did not start. Check that FFmpeg is installed on the server.')
          setStatus('error')
        }
      }, CONNECT_TIMEOUT_MS)
    }).catch((e) => {
      if (!cancelled) { setError(e.message || 'Could not load the canvas player.'); setStatus('error') }
    })

    return () => {
      cancelled = true
      clearTimeout(timeout)
      try { player?.destroy() } catch { /* already gone */ }
      if (playerRef.current === player) playerRef.current = null
    }
  }, [wsUrl, isLive, startAt, retry])

  // VOD progress: the stream starts at 0 from `startAt`, so add it back.
  useEffect(() => {
    if (isLive) return
    const id = setInterval(() => {
      const p = playerRef.current
      if (!p) return
      const t = Number(p.currentTime)
      if (!Number.isFinite(t)) return
      const abs = Math.max(0, startAt + Math.max(0, t))
      const at = duration > 0 ? Math.min(duration, abs) : abs
      setTime(at)
      onTimeRef.current?.(at, duration)
    }, 500)
    return () => clearInterval(id)
  }, [isLive, startAt, duration])

  const unlockAudio = useCallback(() => {
    const p = playerRef.current
    const out = p?.audioOut
    if (!out) return
    try {
      if (out.context?.state === 'suspended') out.context.resume().catch(() => {})
      if (!out.unlocked) out.unlock(() => {})
    } catch { /* no audio */ }
  }, [])

  function togglePlay() {
    const p = playerRef.current
    if (!p) return
    unlockAudio()
    if (p.paused) p.play()
    else p.pause()
  }

  function seekTo(sec) {
    const at = Math.max(0, duration > 0 ? Math.min(duration, sec) : sec)
    setScrub(null)
    if (onSeek) onSeek(at)
    else setRetry((n) => n + 1)
  }

  function replay() {
    if (onSeek && startAt !== 0) onSeek(0)
    else setRetry((n) => n + 1)
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) containerRef.current?.requestFullscreen?.()
    else document.exitFullscreen?.()
  }

  const shownTime = scrub != null ? scrub : time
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
        {settings ?? <CanvasModeMenu iconSize={18} menuClassName="top-full bottom-auto mt-2" />}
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
                onClick={() => setRetry((n) => n + 1)}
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
                onClick={replay}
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
              onClick={() => setMuted((m) => !m)}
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
    </div>
  )
}
