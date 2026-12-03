import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, RotateCcw, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getVodCacheStatus, refreshVodCache, retryVodCache, cancelVodCache } from '@/stalkerApi'
import { vodCacheError, vodCacheFailed, vodCacheLine } from '@/lib/vodCache'

// Settings → Connection → Movies, series & channels: the server's saved lists,
// which open Live TV, Movies and Series at once and are read again daily —
// Refresh now, and Retry failed (only the lists that failed, the rest left as
// they are). Asked every 2 s while a pass runs or lists update, else every
// minute (never waking the server).
export default function VodCacheCard() {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(() => getVodCacheStatus().then((s) => { setStatus(s); setError('') }).catch(() => {}), [])

  const busy = !!(status?.running || status?.refreshing?.channels || status?.refreshing?.categories)
  useEffect(() => {
    load()
    const id = setInterval(load, busy ? 2000 : 60_000)
    return () => clearInterval(id)
  }, [load, busy])

  // Every list that failed, by name; else the last failure (from before this server kept them all).
  const failed = status ? (vodCacheFailed(status) ?? vodCacheError(status)) : null
  const failedCount = status?.failed?.length ?? 0

  async function run(call, what) {
    setError('')
    try {
      setStatus(await call())
    } catch (e) {
      setError(e.message || `Could not start the ${what}`)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-[var(--color-text)]">{status ? vodCacheLine(status) : 'Loading…'}</p>
      {failed && <p className="text-sm text-[var(--color-live)]">{failed}</p>}
      {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => run(refreshVodCache, 'refresh')} disabled={!status || status.running}>
          <RefreshCw size={14} className={status?.running && status.mode !== 'retry' ? 'animate-spin' : ''} /> Refresh now
        </Button>
        {/* Stops after the list being read; lists already read stay saved. */}
        {status?.running && (
          <Button type="button" variant="outline" onClick={() => run(cancelVodCache, 'cancel')} disabled={status.cancelling}>
            <Square size={14} /> {status.cancelling ? 'Stopping after this list…' : 'Cancel'}
          </Button>
        )}
        {failedCount > 0 && (
          <Button type="button" variant="outline" onClick={() => run(retryVodCache, 'retry')} disabled={status.running}>
            <RotateCcw size={14} className={status.running && status.mode === 'retry' ? 'animate-spin' : ''} /> Retry failed ({failedCount})
          </Button>
        )}
      </div>
    </div>
  )
}
