package com.stalkerweb.android.data.repo

/**
 * What a buffer bar fills: the played part, the buffered part, and (on live,
 * where there is no duration to scale against) the playhead's place in a
 * rolling window.
 */
data class BufferBarFractions(val played: Float, val buffered: Float, val playhead: Float? = null)

/** Live's rolling window: a little behind the playhead, mostly ahead. */
private const val LIVE_BEHIND_MS = 5_000L
private const val LIVE_AHEAD_MS = 60_000L
private const val LIVE_SPAN_MS = LIVE_BEHIND_MS + LIVE_AHEAD_MS

/**
 * The fractions for a player's buffer bar. A title with a duration uses the
 * whole title; a live stream (no duration) uses [LIVE_BEHIND_MS] behind and
 * [LIVE_AHEAD_MS] ahead, with the buffered part after the playhead.
 */
fun bufferBarFractions(positionMs: Long, bufferedMs: Long, durationMs: Long): BufferBarFractions {
    val position = positionMs.coerceAtLeast(0L)
    val buffered = bufferedMs.coerceAtLeast(position)
    if (durationMs > 0L) {
        return BufferBarFractions(
            played = (position.toFloat() / durationMs).coerceIn(0f, 1f),
            buffered = (buffered.toFloat() / durationMs).coerceIn(0f, 1f),
        )
    }
    val playhead = LIVE_BEHIND_MS.toFloat() / LIVE_SPAN_MS
    val ahead = (buffered - position).coerceAtLeast(0L).toFloat() / LIVE_SPAN_MS
    return BufferBarFractions(
        played = playhead,
        buffered = (playhead + ahead).coerceIn(0f, 1f),
        playhead = playhead,
    )
}
