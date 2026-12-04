import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  Play, Star, ShieldCheck, PlaySquare, User, ArrowLeft, Download, Check, CheckCircle2, Circle, Loader2, Film,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { getVodSeasons, getVodEpisodes, getVodDetails } from '../../stalkerApi'
import { onWatchChange, getWatchState, setEpisodeWatched, getVodProgress, makeVodKey, VOD_RESUME_MIN_SECS, VOD_DONE_FRACTION } from '@/lib/vodProgress'
import { continueTarget, hasWatchedShow, isSeriesTitle, episodeLabel, episodeRowLabel, seasonNoOf } from '@/lib/seriesProgress'
import { detailsLine, castFromPortal, trailerUrl } from '@/lib/titleDetails'
import MyListButton from '@/components/MyListButton'
import CompletedButton from '@/components/CompletedButton'

const CAST_SHOWN = 12

const ghost = 'flex items-center gap-2 px-4 py-2.5 rounded-[var(--radius-sm)] text-sm font-semibold bg-[var(--color-surface)]/80 border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors'

function SectionTitle({ children, right }) {
  return (
    <div className="flex items-center gap-4 mb-4">
      <h2 className="font-display text-xl sm:text-2xl font-bold uppercase tracking-wide text-[var(--color-text)]">{children}</h2>
      <div className="flex-1 h-px bg-[var(--color-border)]" />
      {right}
    </div>
  )
}

function Person({ person }) {
  return (
    <li className="w-[92px] shrink-0 text-center">
      <div className="w-[84px] h-[84px] mx-auto rounded-full overflow-hidden bg-[var(--color-surface-2)] flex items-center justify-center">
        {person.photoUrl
          ? <img src={person.photoUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
          : <User size={28} className="text-[var(--color-muted)]" />}
      </div>
      <p className="mt-2 text-xs font-semibold text-[var(--color-text)] leading-tight">{person.name}</p>
      {person.character && <p className="text-[11px] text-[var(--color-muted)] leading-tight line-clamp-2">{person.character}</p>}
    </li>
  )
}

// One episode: its picture, number and name, a tick for watched, how far into
// it the viewer got, Continue's highlighted — and a button to download it.
function EpisodeCard({ showId, season, ep, watch, highlighted, onPlay, onDownload, onTicked }) {
  const key = `${showId}:${season.id}:${ep.episodeId}`
  const seen = watch.watchedEpisodes.includes(key)
  const point = seen ? null : watch.progress.find((e) => e.key === key)
  const pct = point && point.duration > 0 ? Math.min(100, (point.position / point.duration) * 100) : 0
  const name = episodeRowLabel(ep)
  return (
    <li className={cn(
      'group flex items-stretch rounded-[var(--radius-md)] border bg-[var(--color-surface)] overflow-hidden',
      highlighted ? 'border-[var(--color-primary)]' : 'border-[var(--color-border)]',
    )}>
      <button type="button" onClick={() => onPlay(ep)} className="flex-1 min-w-0 flex gap-3 p-3 text-left hover:bg-[var(--color-surface-2)] transition-colors">
        <div className="relative w-24 h-14 shrink-0 rounded bg-[var(--color-surface-2)] overflow-hidden flex items-center justify-center">
          {ep.screenshotUrl
            ? <img src={ep.screenshotUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
            : <Play size={14} className="text-[var(--color-muted)]" fill="currentColor" />}
          {pct > 0 && (
            <div className="absolute bottom-0 inset-x-0 h-1 bg-black/50"><div className="h-full bg-[var(--color-primary-light)]" style={{ width: `${pct}%` }} /></div>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-[10px] font-bold tracking-wider text-[var(--color-primary-light)]">E{ep.seriesNumber}</p>
          <p className="text-sm font-semibold text-[var(--color-text)] leading-snug line-clamp-2">{name}</p>
          {seen && <p className="flex items-center gap-1 text-[11px] text-[var(--color-success)]"><Check size={11} /> Watched</p>}
        </div>
      </button>
      <div className="flex flex-col justify-center pr-1">
        <button
          type="button"
          onClick={() => { onTicked(); setEpisodeWatched(key, !seen) }}
          title={seen ? 'Mark as not watched' : 'Mark as watched'}
          aria-label={seen ? `Mark ${name} as not watched` : `Mark ${name} as watched`}
          aria-pressed={seen}
          className={cn('p-2 rounded-md hover:bg-[var(--color-surface-2)] transition-colors', seen ? 'text-[var(--color-success)]' : 'text-[var(--color-muted)] hover:text-[var(--color-text)]')}
        >
          {seen ? <CheckCircle2 size={16} /> : <Circle size={16} />}
        </button>
        <button
          type="button"
          onClick={() => onDownload(ep)}
          title="Download to server"
          aria-label={`Download ${name} to server`}
          className="p-2 rounded-md text-[var(--color-muted)] hover:text-[var(--color-primary-light)] hover:bg-[var(--color-surface-2)] transition-colors"
        >
          <Download size={14} />
        </button>
      </div>
    </li>
  )
}

/**
 * A title's page, over VOD: poster, TMDB's details (one call; the portal's own
 * when TMDB has none), what to play — a movie, or a show's episodes with
 * Continue — then cast and similar titles from the catalogue.
 */
export default function TitleDetails({ item, onClose, onPlayMovie, onPlayEpisode, onDownloadMovie, onDownloadEpisode, onDownloadSeason, onOpenItem }) {
  const series = isSeriesTitle(item)
  const kind = series ? 'series' : 'movie'

  const [info, setInfo] = useState({ loading: true, details: null, similar: [] })
  const [seasons, setSeasons] = useState(null)
  const [selectedSeason, setSelectedSeason] = useState(null)
  const [episodesBySeason, setEpisodesBySeason] = useState({})
  const [seasonErrors, setSeasonErrors] = useState({})
  const [error, setError] = useState('')
  const [continueFailed, setContinueFailed] = useState(false)
  const [watch, setWatch] = useState(() => getWatchState())
  const [allCast, setAllCast] = useState(false)
  const loadingSeasons = useRef(new Set())
  const picked = useRef(false)
  const castRef = useRef(null)

  useEffect(() => onWatchChange(setWatch), [])

  // Escape closes; the page behind stays where it was and doesn't scroll.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = overflow }
  }, [onClose])

  // TMDB's details: a failure or no match leaves the portal's own information.
  useEffect(() => {
    let live = true
    setInfo({ loading: true, details: null, similar: [] })
    getVodDetails(kind, item.id)
      .then((r) => { if (live) setInfo({ loading: false, details: r.details ?? null, similar: r.similar ?? [] }) })
      .catch(() => { if (live) setInfo({ loading: false, details: null, similar: [] }) })
    return () => { live = false }
  }, [kind, item.id])

  useEffect(() => {
    if (!series) return
    getVodSeasons(item.id)
      .then((r) => setSeasons(r.seasons || []))
      .catch((e) => setError(e.message))
  }, [series, item.id])

  const loadSeason = useCallback((seasonId, forContinue = false) => {
    if (!seasonId || loadingSeasons.current.has(seasonId)) return
    loadingSeasons.current.add(seasonId)
    setSeasonErrors((m) => { if (!(seasonId in m)) return m; const rest = { ...m }; delete rest[seasonId]; return rest })
    getVodEpisodes(item.id, seasonId)
      .then((r) => setEpisodesBySeason((m) => ({ ...m, [seasonId]: r.episodes || [] })))
      .catch((e) => {
        loadingSeasons.current.delete(seasonId)
        setSeasonErrors((m) => ({ ...m, [seasonId]: e.message || 'Could not load the episodes' }))
        if (forContinue) setContinueFailed(true)
      })
  }, [item.id])

  const target = seasons ? continueTarget({
    showId: item.id, seasons, episodesBySeason,
    history: watch.history, progress: watch.progress, watchedEpisodes: watch.watchedEpisodes,
  }) : null
  const needs = target?.needs
  useEffect(() => { if (needs) loadSeason(needs, true) }, [needs, loadSeason])
  const next = target && !target.needs && !continueFailed ? target : null
  const started = useMemo(() => hasWatchedShow({ showId: item.id, ...watch }), [item.id, watch])

  // Open at Continue's season for a show the viewer has started, else the first.
  useEffect(() => {
    if (!seasons?.length || picked.current) return
    if (next && started) setSelectedSeason(next.season)
    else if (!started) setSelectedSeason((s) => s ?? seasons[0])
  }, [seasons, next?.season?.id, next?.episode?.episodeId, started]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (selectedSeason && !episodesBySeason[selectedSeason.id]) loadSeason(selectedSeason.id)
  }, [selectedSeason, episodesBySeason, loadSeason])

  function openSeason(season) {
    picked.current = true
    setSelectedSeason(season)
  }

  const d = info.details
  const title = d?.title || item.name
  const poster = d?.posterUrl || item.screenshotUrl
  const overview = d?.overview || item.description
  const genres = d?.genres?.length ? d.genres : (item.genres ?? [])
  const cast = d?.cast?.length ? d.cast : castFromPortal(item.actors)
  const line = detailsLine({ item, details: d, seasons: seasons?.length, series })
  const trailer = trailerUrl(d?.trailer)

  const episodes = selectedSeason ? episodesBySeason[selectedSeason.id] : null
  const seasonError = selectedSeason ? seasonErrors[selectedSeason.id] : null

  // A movie resumes where it stopped (the player does the seeking); only the label differs.
  const point = !series ? getVodProgress(makeVodKey({ videoId: item.id })) : null
  const resumable = !!point && point.position >= VOD_RESUME_MIN_SECS && !(point.duration > 0 && point.position / point.duration >= VOD_DONE_FRACTION)
  const continueLabel = next && episodeLabel({ season: seasonNoOf(next.season), episode: next.episode.seriesNumber, name: next.episode.name })

  // Inline, not a portal on <body>: it fills the titles area it is placed in (pages/VodPage.jsx).
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto overscroll-contain bg-[var(--color-bg)]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="relative">
        {/* Hero */}
        {d?.backdropUrl && (
          <div className="absolute inset-x-0 top-0 h-[460px] sm:h-[520px] overflow-hidden pointer-events-none" aria-hidden="true">
            <img src={d.backdropUrl} alt="" className="w-full h-full object-cover object-top opacity-60" />
            <div className="absolute inset-0 bg-gradient-to-r from-[var(--color-bg)] via-[var(--color-bg)]/60 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[var(--color-bg)] via-transparent to-[var(--color-bg)]/40" />
          </div>
        )}
        <button type="button" onClick={onClose} aria-label="Back to the list" className="absolute top-3 left-4 z-10 flex items-center gap-1.5 rounded-full bg-black/50 py-1.5 pl-2.5 pr-3.5 text-sm font-medium text-white/80 transition-colors hover:bg-black/70 hover:text-white">
          <ArrowLeft size={16} /> Back
        </button>

        <div className="relative px-4 sm:px-8 lg:px-12 pt-12 sm:pt-14 pb-10 flex flex-col sm:flex-row gap-6 sm:gap-8">
          <div className="w-36 sm:w-48 shrink-0 aspect-[2/3] rounded-[var(--radius-md)] overflow-hidden bg-[var(--color-surface-2)] border border-[var(--color-border)] shadow-[var(--shadow-lg)] flex items-center justify-center">
            {poster ? <img src={poster} alt={title} className="w-full h-full object-cover" /> : <Film size={32} className="text-[var(--color-muted)] opacity-40" />}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold tracking-[0.3em] uppercase text-[var(--color-primary-light)]">{series ? 'Series' : 'Movie'}</p>
            <h1 className="mt-2 font-display text-3xl sm:text-5xl font-extrabold uppercase leading-[1.05] text-[var(--color-text)] break-words">{title}</h1>
            {d?.tagline && <p className="mt-2 text-sm italic text-[var(--color-muted)]">{d.tagline}</p>}

            {genres.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">
                {genres.map((g) => <li key={g} className="px-3 py-1 rounded-full text-xs bg-[var(--color-surface-2)] border border-[var(--color-border)] text-[var(--color-text)]">{g}</li>)}
              </ul>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-muted)]">
              {line.rating > 0 && (
                <span className="flex items-center gap-1 font-semibold text-amber-400"><Star size={14} fill="currentColor" />{line.rating.toFixed(1)}</span>
              )}
              {line.parts.map((p) => <span key={p}>{p}</span>)}
              {info.loading && <Loader2 size={14} className="animate-spin" aria-label="Loading details" />}
            </div>

            {d?.certification && (
              <p className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-[var(--color-surface-2)] border border-[var(--color-border)] text-[var(--color-text)]">
                <ShieldCheck size={13} />{d.certification}
              </p>
            )}

            {overview && <p className="mt-5 max-w-3xl text-sm sm:text-[15px] leading-relaxed text-[var(--color-text)]/90">{overview}</p>}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {!series && (
                <button type="button" onClick={() => onPlayMovie(item)} className="flex items-center gap-2 px-5 py-2.5 rounded-[var(--radius-sm)] fill-primary text-sm font-semibold hover:bg-[var(--color-primary-hover)] transition-colors">
                  <Play size={15} fill="currentColor" />{resumable ? 'Resume' : 'Play'}
                </button>
              )}
              {series && next && (
                <button type="button" onClick={() => onPlayEpisode(item, next.season, next.episode)} className="flex items-center gap-2 px-5 py-2.5 rounded-[var(--radius-sm)] fill-primary text-sm font-semibold hover:bg-[var(--color-primary-hover)] transition-colors max-w-full">
                  <Play size={15} fill="currentColor" className="shrink-0" />
                  <span className="truncate">{next.action === 'resume' ? 'Resume' : 'Play'} {continueLabel}</span>
                </button>
              )}
              {trailer && (
                <a href={trailer} target="_blank" rel="noopener noreferrer" className={ghost}><PlaySquare size={15} />Trailer</a>
              )}
              {cast.length > 0 && (
                <button type="button" className={ghost} onClick={() => castRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><User size={15} />Cast</button>
              )}
              <MyListButton item={item} />
              <CompletedButton item={item} />
              {!series && (
                <button type="button" className={ghost} onClick={() => onDownloadMovie(item)}><Download size={15} />Download</button>
              )}
            </div>
          </div>
        </div>

        <div className="relative px-4 sm:px-8 lg:px-12 pb-16 space-y-10">
          {series && (
            <section aria-label="Episodes">
              <SectionTitle right={selectedSeason && episodes?.length > 0 && (
                <button type="button" onClick={() => onDownloadSeason(item, selectedSeason, episodes)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium bg-[var(--color-surface-2)] text-[var(--color-muted)] hover:text-[var(--color-text)] transition-colors">
                  <Download size={13} />Download whole season
                </button>
              )}>Episodes</SectionTitle>
              {error && <p className="text-sm text-[var(--color-live)]">{error}</p>}
              {!error && !seasons && <Loader2 size={22} className="animate-spin text-[var(--color-primary-light)]" />}
              {seasons && seasons.length === 0 && <p className="text-sm text-[var(--color-muted)]">No seasons found.</p>}
              {seasons?.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-5">
                  {seasons.map((s) => (
                    <button key={s.id} type="button" onClick={() => openSeason(s)} aria-pressed={selectedSeason?.id === s.id}
                      className={cn('px-4 py-1.5 rounded-full text-sm font-semibold transition-colors',
                        selectedSeason?.id === s.id ? 'fill-primary' : 'bg-[var(--color-surface-2)] text-[var(--color-muted)] hover:text-[var(--color-text)]')}>
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
              {selectedSeason && seasonError && (
                <div className="space-y-2">
                  <p className="text-sm text-[var(--color-live)]">{seasonError}</p>
                  <button type="button" onClick={() => loadSeason(selectedSeason.id)} className="text-sm text-[var(--color-primary-light)] hover:underline">Try again</button>
                </div>
              )}
              {selectedSeason && !seasonError && !episodes && <Loader2 size={22} className="animate-spin text-[var(--color-primary-light)]" />}
              {selectedSeason && episodes?.length === 0 && <p className="text-sm text-[var(--color-muted)]">No episodes found.</p>}
              {selectedSeason && episodes?.length > 0 && (
                <ul className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(280px,1fr))]">
                  {episodes.map((ep) => (
                    <EpisodeCard
                      key={ep.episodeId}
                      showId={item.id}
                      season={selectedSeason}
                      ep={ep}
                      watch={watch}
                      highlighted={next?.season.id === selectedSeason.id && ep.episodeId === next.episode.episodeId}
                      onPlay={(e) => onPlayEpisode(item, selectedSeason, e)}
                      onDownload={(e) => onDownloadEpisode(item, selectedSeason, e)}
                      onTicked={() => { picked.current = true }}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}

          {cast.length > 0 && (
            <section ref={castRef} aria-label="Cast" className="scroll-mt-6">
              <SectionTitle right={cast.length > CAST_SHOWN && (
                <button type="button" onClick={() => setAllCast((v) => !v)} className="px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
                  {allCast ? 'Show less' : 'See all'}
                </button>
              )}>Cast</SectionTitle>
              <ul className={cn('flex gap-4', allCast ? 'flex-wrap' : 'overflow-x-auto pb-2')}>
                {(allCast ? cast : cast.slice(0, CAST_SHOWN)).map((p) => <Person key={p.name + p.character} person={p} />)}
              </ul>
            </section>
          )}

          {info.similar.length > 0 && (
            <section aria-label="More like this">
              <SectionTitle>More like this</SectionTitle>
              <ul className="flex gap-3 overflow-x-auto pb-2">
                {info.similar.map((s) => (
                  <li key={s.key} className="w-[150px] shrink-0">
                    <button type="button" onClick={() => onOpenItem(s)} className="w-full text-left" aria-label={`Open: ${s.name}`}>
                      <div className="aspect-[2/3] rounded-[var(--radius-sm)] overflow-hidden bg-[var(--color-surface-2)] flex items-center justify-center hover:ring-2 ring-[var(--color-primary-light)] transition-shadow">
                        {s.screenshotUrl ? <img src={s.screenshotUrl} alt="" className="w-full h-full object-cover" loading="lazy" /> : <Film size={24} className="text-[var(--color-muted)] opacity-40" />}
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-[var(--color-text)] truncate">{s.name}</p>
                      {s.year && <p className="text-[11px] text-[var(--color-muted)]">{s.year}</p>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
