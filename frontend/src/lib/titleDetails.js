// What a title's details page says about it: TMDB's details where it has them,
// the portal's own fields where it doesn't.

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function runtimeLabel(minutes) {
  const m = Math.round(Number(minutes) || 0);
  if (m <= 0) return '';
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

/** The star rating and the facts after it (year, runtime or seasons and episodes, status). */
export function detailsLine({ item, details, seasons = 0, series }) {
  const parts = [];
  const year = details?.year || item.year;
  if (year) parts.push(String(year));
  if (series) {
    const s = details?.seasons || seasons;
    const e = details?.episodes || item.episodes?.length || 0;
    if (s) parts.push(plural(s, 'Season'));
    if (e) parts.push(plural(e, 'Episode'));
    if (details?.status) parts.push(details.status);
    else if (!s && !e) parts.push('');
  } else {
    const t = runtimeLabel(details?.runtime || item.durationMin);
    if (t) parts.push(t);
  }
  return { rating: Number(details?.rating || item.rating) || 0, parts: parts.filter(Boolean) };
}

/** The portal's "A, B, C" actors as cast entries without photos. */
export function castFromPortal(actors) {
  return String(actors ?? '').split(',').map((n) => n.trim()).filter(Boolean)
    .map((name) => ({ name, character: '', photoUrl: null }));
}

/** A watch link for TMDB's trailer, null when it has none. */
export function trailerUrl(trailer) {
  return trailer?.site === 'YouTube' && trailer.key
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(trailer.key)}`
    : null;
}
