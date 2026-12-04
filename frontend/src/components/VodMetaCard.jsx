import { useCallback, useEffect, useRef, useState } from 'react'
import { ListX, Play, RotateCcw, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getVodMetaStatus, startVodMeta, retryVodMeta, cancelVodMeta } from '@/stalkerApi'
import MetaMissedDialog from '@/components/MetaMissedDialog'
import { percent, vodMetaLines } from '@/lib/vodMeta'

// Settings → Connection → Title details: progress of the background lookup of
// genres, ratings and countries (TMDB), with Start and Stop. Asked every 2 s
// while a pass runs, else every minute.
export default function VodMetaCard() {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [showMissed, setShowMissed] = useState(false)

  const load = useCallback(() => getVodMetaStatus().then((s) => { setStatus(s); setError('') }).catch(() => {}), [])
  const running = !!status?.running
  useEffect(() => {
    load()
    const id = setInterval(load, running ? 2000 : 60_000)
    return () => clearInterval(id)
  }, [load, running])

  // One request at a time: every button is off until the server has answered (the ref
  // catches a second click that lands before the page has redrawn).
  const [busy, setBusy] = useState('')
  const busyRef = useRef(false)
  async function act(call, name) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(name)
    setError('')
    try { const answer = await call(); setStatus((prev) => ({ ...prev, ...answer })) } catch (e) { setError(e.message || 'That did not work') } finally {
      busyRef.current = false
      setBusy('')
    }
  }

  const { headline, detail } = vodMetaLines(status)
  const pct = percent(status)
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-[var(--color-text)]">{headline}</p>
      {running && (
        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--color-border)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-[var(--color-primary)] transition-all" style={{ width: `${pct}%` }} />
        </div>
      )}
      {detail.map((line) => <p key={line} className="text-xs text-[var(--color-muted)]">{line}</p>)}
      {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
      {status?.configured && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => act(startVodMeta, 'start')} disabled={running || !!busy}>
            <Play size={14} /> {busy === 'start' ? 'Starting…' : 'Start now'}
          </Button>
          {/* Only the titles that were not found, tried again now rather than after a month. */}
          {(status.saved?.missed ?? 0) > 0 && (
            <Button type="button" variant="outline" onClick={() => act(retryVodMeta, 'retry')} disabled={running || !!busy}>
              <RotateCcw size={14} />
              {busy === 'retry' ? 'Starting…' : status.saved.retried > 0
                ? `Resume retry (${Math.max(0, status.saved.missed - status.saved.retried).toLocaleString('en-US')} left)`
                : `Retry not found (${status.saved.missed.toLocaleString('en-US')})`}
            </Button>
          )}
          {(status.saved?.missed ?? 0) > 0 && (
            <Button type="button" variant="outline" onClick={() => setShowMissed(true)}>
              <ListX size={14} /> View not found
            </Button>
          )}
          {running && (
            <Button type="button" variant="outline" onClick={() => act(cancelVodMeta, 'stop')} disabled={status.cancelling || !!busy}>
              <Square size={14} /> {status.cancelling || busy === 'stop' ? 'Stopping…' : 'Stop'}
            </Button>
          )}
        </div>
      )}
      {showMissed && <MetaMissedDialog onChanged={load} onClose={() => { setShowMissed(false); load() }} />}
    </div>
  )
}
