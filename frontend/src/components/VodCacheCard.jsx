import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getVodCacheStatus, refreshVodCache } from '@/stalkerApi'
import { vodCacheLine } from '@/lib/vodCache'

// Settings → Connection → Movies & series: the server's saved lists, which
// open Movies and Series at once and are read again daily — and Refresh now.
// Asked every 2 s while a refresh runs, every minute otherwise (never waking the server).
export default function VodCacheCard() {
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(() => getVodCacheStatus().then((s) => { setStatus(s); setError('') }).catch(() => {}), [])

  useEffect(() => {
    load()
    const id = setInterval(load, status?.running ? 2000 : 60_000)
    return () => clearInterval(id)
  }, [load, status?.running])

  async function refresh() {
    setError('')
    try {
      setStatus(await refreshVodCache())
    } catch (e) {
      setError(e.message || 'Could not start the refresh')
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-[var(--color-text)]">{status ? vodCacheLine(status) : 'Loading…'}</p>
      {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
      <div>
        <Button type="button" variant="outline" onClick={refresh} disabled={!status || status.running}>
          <RefreshCw size={14} className={status?.running ? 'animate-spin' : ''} /> Refresh now
        </Button>
      </div>
    </div>
  )
}
