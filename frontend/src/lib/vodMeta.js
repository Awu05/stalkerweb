// Settings → Connection → Title details: the background fill-in of genres,
// ratings and countries (backend vod/MetaEnricher, GET /api/vod/meta/status).

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function ago(ms) {
  if (ms < MIN) return 'just now'
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`
  return `${Math.floor(ms / DAY)} d ago`
}

export const percent = (status) => (status?.total > 0 ? Math.min(100, Math.floor((status.done / status.total) * 100)) : 0)

const n = (v) => Number(v || 0).toLocaleString('en-US')

// "AniList 12 · TMDB 446", or '' when no source is known.
const bySource = (counts) => Object.entries(counts ?? {}).filter(([, c]) => c > 0).map(([name, c]) => `${name} ${n(c)}`).join(' · ')
const withSources = (text, counts) => (bySource(counts) ? `${text} (${bySource(counts)})` : text)

const skipLine = (status) => (status.skipped > 0 ? [`Skipped ${n(status.skipped)}: ${status.skipReason}. They are left for the next pass.`] : [])

/** The lines the card shows: { headline, detail[] }. */
export function vodMetaLines(status, now = Date.now()) {
  if (!status) return { headline: 'Loading…', detail: [] }
  if (!status.configured) return { headline: 'Off — nothing to look titles up with.', detail: [] }
  const via = [status.anilist && 'AniList (anime)', status.tmdb ? 'TMDB' : null].filter(Boolean).join(' and ')
  const sources = status.tmdb ? `Using ${via}.` : `Using ${via}. Add a TMDB key under Playback to cover everything else.`
  const saved = status.saved ?? {}
  const detail = [sources, `${withSources(`Known: ${n(saved.found)} titles`, saved.foundBy)} · not found: ${n(saved.missed)}`]
  if (saved.lastAt) detail.push(`Last updated ${ago(now - saved.lastAt)}`)
  if (status.running && status.starting) return { headline: 'Starting… working out which titles to look up', detail }
  if (status.running) {
    const waiting = status.waitingUntil > now ? ` · rate limited, waiting ${Math.ceil((status.waitingUntil - now) / 1000)} s` : ''
    const stopping = waiting + (status.cancelling ? ' · stopping after this title' : '')
    return {
      headline: `${status.mode === 'retry' ? 'Retrying not found: ' : ''}Looking up ${n(status.done)} of ${n(status.total)} (${percent(status)}%)${stopping}`,
      detail: [
        ...(status.current ? [`On: ${status.current}${status.source ? ` (${status.source})` : ''}`] : []),
        `${withSources(`This pass: ${n(status.found)} found`, status.foundBy)} · ${n(status.missed)} not found`,
        ...skipLine(status),
        ...detail,
      ],
    }
  }
  const lines = [...detail, ...skipLine(status)]
  if (status.error) lines.push(`Stopped: ${status.error}`)
  if (status.finishedAt) lines.push(`Last pass ended ${ago(now - status.finishedAt)}: ${n(status.found)} found, ${n(status.missed)} not found`)
  return {
    headline: status.pending == null ? 'Checking which titles are left…' : status.pending > 0 ? `${n(status.pending)} titles still to look up` : 'Every title is up to date',
    detail: lines,
  }
}
