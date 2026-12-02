package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.VodCacheStatus
import java.util.Locale

// Settings → Connection → Movies & series: the server's saved lists in one
// line, said as the web says it (frontend/src/lib/vodCache.js).

private const val MIN = 60 * 1000L
private const val HOUR = 60 * MIN
private const val DAY = 24 * HOUR

private fun span(ms: Long): String = when {
    ms < HOUR -> "${maxOf(1, ms / MIN)} min"
    ms < DAY -> "${ms / HOUR} h"
    else -> "${ms / DAY} d"
}

private fun count(n: Int) = String.format(Locale.US, "%,d", n)

fun vodCacheLine(s: VodCacheStatus, now: Long): String {
    if (s.running) return "Refreshing ${s.done} of ${s.total} categories…"
    val saved = "Saved: ${count(s.saved.movies)} movies, ${count(s.saved.series)} series titles, ${count(s.saved.channels)} channels"
    val last = s.lastRefreshAt ?: return "$saved · not refreshed yet"
    val next = s.nextAt?.takeIf { it > now }?.let { "next in ${span(it - now)}" } ?: "due now"
    return "$saved · refreshed ${span(now - last)} ago · $next"
}
