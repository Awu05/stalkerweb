import { useEffect } from 'react'
import { getVodCacheStatus } from '@/stalkerApi'
import { newRefreshError } from '@/lib/vodCache'
import { showToast } from '@/lib/toast'

// A saved list (channels, a movie or series category) that couldn't be read
// again from the portal: said once on this device, in a toast — when it
// happens, or the next time the app opens. Asked every minute in the
// background (never waking the server).
const SEEN_KEY = 'sw:refreshErrorSeen'

export default function RefreshErrorWatcher() {
  useEffect(() => {
    let stopped = false
    const check = () => getVodCacheStatus().then((s) => {
      if (stopped) return
      const seen = Number(localStorage.getItem(SEEN_KEY)) || 0
      const e = newRefreshError(s, seen)
      if (!e) return
      localStorage.setItem(SEEN_KEY, String(e.at))
      showToast(`Couldn't refresh ${e.what}: ${e.message}. Showing the saved list.`, 'error')
    }).catch(() => {})
    check()
    const id = setInterval(check, 60_000)
    return () => { stopped = true; clearInterval(id) }
  }, [])
  return null
}
