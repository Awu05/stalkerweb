import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react'
import CanvasPlayer from '@/components/CanvasPlayer'
import CanvasModeMenu from '@/components/CanvasModeMenu'
import { canvasWsUrl, fetchCanvasInfo } from '@/lib/canvasPlayback'
import {
  makeVodKey, getVodProgress, saveVodProgress, VOD_RESUME_MIN_SECS, VOD_DONE_FRACTION,
} from '@/lib/vodProgress'
import { episodeLabel } from '@/lib/seriesProgress'

/**
 * The VOD player in canvas mode (Tesla Drive): the same title/episode link as
 * VodPlayerPage, played through /api/canvas/stream and JSMpeg instead of a
 * <video> element. A simplified player: play/pause, seek, volume and back.
 */
export default function CanvasVodPlayer() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const openedDirectly = location.key === 'default' || location.state?.direct === true
  const goBack = () => (openedDirectly ? navigate('/vod') : navigate(-1))

  const videoId = searchParams.get('videoId') || ''
  const cmd = searchParams.get('cmd') || ''
  const title = searchParams.get('title') || 'Untitled'
  const seriesNo = parseInt(searchParams.get('series') || '0', 10)
  const seasonId = searchParams.get('seasonId') || ''
  const episodeId = searchParams.get('episodeId') || ''
  const episodeTitle = searchParams.get('episodeTitle') || ''
  const seasonNo = searchParams.get('season') || ''
  const durationMin = parseInt(searchParams.get('durationMin') || '0', 10) || 0
  const episodeName = episodeTitle || seriesNo > 0
    ? episodeLabel({ season: seasonNo, episode: seriesNo > 0 ? String(seriesNo) : '', name: episodeTitle })
    : ''
  const displayTitle = episodeName ? `${title} · ${episodeName}` : title

  const infoParams = useMemo(() => ({
    type: 'vod', videoId, cmd, series: seriesNo, seasonId, episodeId,
  }), [videoId, cmd, seriesNo, seasonId, episodeId])
  const wsUrl = useMemo(() => canvasWsUrl(infoParams), [infoParams])
  const progressKey = useMemo(() => makeVodKey({ videoId, seasonId, episodeId }), [videoId, seasonId, episodeId])

  const screenshotUrl = useMemo(() => {
    const raw = searchParams.get('screenshotUrl')
    if (!raw) return ''
    try { return decodeURIComponent(raw) } catch { return raw }
  }, [searchParams])
  const meta = useMemo(() => ({
    key: progressKey, title, episodeTitle, screenshotUrl, params: searchParams.toString(),
  }), [progressKey, title, episodeTitle, screenshotUrl, searchParams])
  const metaRef = useRef(meta)
  useEffect(() => { metaRef.current = meta }, [meta])

  const [duration, setDuration] = useState(0)
  const [startAt, setStartAt] = useState(null)
  const [error, setError] = useState('')
  const durationRef = useRef(0)
  useEffect(() => { durationRef.current = duration }, [duration])

  const progressRef = useRef({ position: 0, duration: 0 })
  const persist = useCallback(() => {
    const { position, duration: dur } = progressRef.current
    if (dur > 0 && position > 0) saveVodProgress({ ...metaRef.current, position, duration: dur })
  }, [])
  const onTime = useCallback((position, dur) => {
    progressRef.current = { position, duration: dur || durationRef.current }
  }, [])

  // Save every few seconds while playing, and once more when leaving the player.
  useEffect(() => {
    const id = setInterval(persist, 5_000)
    return () => { clearInterval(id); persist() }
  }, [persist])

  useEffect(() => {
    if (!videoId) { setError('No video ID provided.'); return }
    let cancelled = false
    persist()
    setError('')
    setStartAt(null)
    setDuration(0)
    progressRef.current = { position: 0, duration: 0 }
    fetchCanvasInfo(infoParams)
      .then((r) => {
        if (cancelled) return
        const dur = Number(r.duration) || (durationMin > 0 ? durationMin * 60 : 0)
        const saved = getVodProgress(progressKey)
        const start = saved && dur > 0 && saved.position >= VOD_RESUME_MIN_SECS && saved.position < dur * VOD_DONE_FRACTION
          ? saved.position : 0
        setDuration(dur)
        setStartAt(start)
        progressRef.current = { position: start, duration: dur }
      })
      .catch(() => {
        if (cancelled) return
        // The stream may still start even if ffprobe couldn't measure it.
        const dur = durationMin > 0 ? durationMin * 60 : 0
        setDuration(dur)
        setStartAt(0)
        progressRef.current = { position: 0, duration: dur }
      })
    return () => { cancelled = true }
  }, [infoParams, videoId, progressKey, durationMin, persist])

  const handleSeek = useCallback((sec) => {
    persist()
    progressRef.current = { ...progressRef.current, position: sec }
    setStartAt(sec)
  }, [persist])

  if (error) {
    return (
      <div className="relative flex h-[calc(100dvh-3.5rem)] lg:h-dvh flex-col items-center justify-center gap-3 bg-black px-6 text-center text-white/80">
        <div className="absolute top-2 right-2 z-30"><CanvasModeMenu menuClassName="top-full bottom-auto mt-2" /></div>
        <AlertCircle size={32} className="text-[var(--color-live)]" />
        <p className="text-sm">{error}</p>
        <button type="button" onClick={goBack} className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] bg-white/15 hover:bg-white/25 text-xs text-white">
          <ArrowLeft size={14} /> Go back
        </button>
      </div>
    )
  }

  if (startAt === null) {
    return (
      <div className="relative flex h-[calc(100dvh-3.5rem)] lg:h-dvh flex-col items-center justify-center gap-3 bg-black text-white/60">
        <div className="absolute top-2 right-2 z-30"><CanvasModeMenu menuClassName="top-full bottom-auto mt-2" /></div>
        <Loader2 size={28} className="animate-spin text-[var(--color-primary-light)]" />
        <p className="text-xs">Starting canvas playback…</p>
        <button type="button" onClick={goBack} className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] bg-white/10 hover:bg-white/20 text-xs text-white">
          <ArrowLeft size={14} /> Back
        </button>
      </div>
    )
  }

  return (
    <div className="relative flex h-[calc(100dvh-3.5rem)] lg:h-dvh bg-black">
      <CanvasPlayer
        wsUrl={wsUrl}
        isLive={false}
        startAt={startAt}
        duration={duration}
        title={displayTitle}
        onBack={goBack}
        onSeek={handleSeek}
        onTime={onTime}
        onPause={persist}
      />
    </div>
  )
}
