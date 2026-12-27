'use strict';

// One quality of an HLS stream, for FFmpeg. Given a master playlist FFmpeg opens
// every quality at once, and the provider's stream servers take one connection
// per link (routes/proxy.js): it would wait on itself for ever.

const { attrsOf, separateAudio } = require('../downloads/hlsConcat');

const TIMEOUT_MS = 12_000;   // the live buffer may take 10 s to answer first

/**
 * The smallest quality at least `height` tall, else the tallest; without sizes,
 * the best bandwidth. Null when its sound is a separate track, which FFmpeg
 * only finds through the master playlist.
 */
function pickVariant(text, height) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const variants = [];
  lines.forEach((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF')) return;
    const a = attrsOf(line);
    const uri = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
    if (uri) variants.push({ uri, audio: a.AUDIO, height: Number(a.RESOLUTION?.split('x')[1]) || 0, bandwidth: Number(a.BANDWIDTH) || 0 });
  });
  const enough = variants.filter((v) => v.height >= height);
  const best = enough.length
    ? enough.sort((a, b) => a.height - b.height || b.bandwidth - a.bandwidth)[0]
    : variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
  return best && !separateAudio(text, best.audio) ? best.uri : null;
}

/** The playlist at `url`, or null when something else is there. */
async function readPlaylist(url, headers, signal) {
  const res = await globalThis.fetch(url, { headers, signal });
  if (!res.ok || !/mpegurl/i.test(res.headers.get('content-type') || '')) {
    await res.body?.cancel();
    if (!res.ok) throw new Error(`the stream answered HTTP ${res.status}`);
    return null;
  }
  return res.text();
}

/**
 * The media playlist of one quality of the stream at `url`, as a URL. Null when
 * FFmpeg can't read the stream over one connection through /proxy: it isn't
 * HLS, its sound is a separate track, or its pieces are byte ranges, which
 * /proxy doesn't pass on. Throws when it can't be read, or `signal` aborts.
 */
async function oneVariant(url, headers, height, { signal, timeoutMs = TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort(signal?.reason);
  const timer = setTimeout(() => ctrl.abort(new Error('the stream did not answer in time')), timeoutMs);
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) stop();
  try {
    let text = await readPlaylist(url, headers, ctrl.signal);
    if (text?.includes('#EXT-X-STREAM-INF')) {
      const uri = pickVariant(text, height);
      if (!uri) return null;
      url = new URL(uri, url).href;
      text = await readPlaylist(url, headers, ctrl.signal);
    }
    return text && !text.includes('#EXT-X-BYTERANGE') ? url : null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

module.exports = { oneVariant, pickVariant };
