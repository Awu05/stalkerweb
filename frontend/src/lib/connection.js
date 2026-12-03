import { normalizeMac } from './macDeviceId'
import { normalizePortal } from './profiles'

// An older connection may have no profile ID. Only infer an unambiguous match.
export function connectionLabel(status, profiles = []) {
  if (!portalUsable(status) || !status.portal) return null
  let host = status.portal
  try { host = new URL(status.portal).host } catch { /* not a URL — shown as it is */ }
  const portal = normalizePortal(status.portal)
  const mac = normalizeMac(status.mac)
  const matches = mac ? profiles.filter(p => p.portal && normalizePortal(p.portal) === portal && normalizeMac(p.mac) === mac) : []
  const match = status.profileId ? matches.find(p => p.id === status.profileId) : matches.length === 1 ? matches[0] : null
  return { name: match?.name?.trim() || host, host, profileId: match?.id ?? null, sessionId: status.sessionId ?? null }
}

// Asleep: the server's idle timeout dropped the portal session, and the first
// data request reconnects it (backend lib/portalSession.js). The pages stay
// open — nothing bounces to Settings — and the first page's request wakes it.
export function portalUsable(status) {
  return !!(status?.connected || status?.asleep)
}

// The sidebar's connection badge: { text, tone } — tone 'ok' | 'asleep' | 'error' | 'off'.
export function connectionBadge(status) {
  if (status?.connected) return { text: 'Connected', tone: 'ok' }
  if (status?.asleep && status.wakeError) return { text: `Couldn't reconnect: ${status.wakeError}`, tone: 'error' }
  if (status?.asleep) return { text: 'Asleep — reconnects when you use it', tone: 'asleep' }
  return { text: 'Disconnected', tone: 'off' }
}

// Settings → IPTV connection: { portals, reconnect, disconnect } — whether it
// offers the portals to pick and Reconnect (disconnected, or a wake that
// failed), and Disconnect (connected or asleep: it stops the reconnect on use).
export function connectionActions(status) {
  const failedWake = !!(status?.asleep && status.wakeError && !status.connected)
  const usable = portalUsable(status)
  return { portals: !usable || failedWake, reconnect: !usable || failedWake, disconnect: usable }
}
