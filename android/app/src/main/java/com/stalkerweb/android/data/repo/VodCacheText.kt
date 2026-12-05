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
    if (s.running) return "${if (s.mode == "retry") "Retrying" else "Refreshing"} ${s.done} of ${s.total} lists…"
    updating(s.refreshing)?.let { return it }
    val saved = "Saved: ${count(s.saved.movies)} movies, ${count(s.saved.series)} series titles, ${count(s.saved.channels)} channels"
    val last = s.lastRefreshAt
    val whenRefreshed = if (last == null) "not refreshed yet" else "refreshed ${span(now - last)} ago"
    val summary = "$saved · $whenRefreshed"
    if (!s.scheduleEnabled) return "$summary · automatic refresh off"
    if (last == null && s.nextAt == null) return summary
    val next = s.nextAt?.takeIf { it > now }?.let { "next in ${span(it - now)}" } ?: "due now"
    return "$summary · $next"
}

// Lists read again one by one, beyond a full pass: "Updating channels and 2 categories…".
private fun updating(r: com.stalkerweb.android.data.api.VodCacheRefreshing): String? {
    val cats = if (r.categories > 0) "${r.categories} ${if (r.categories == 1) "category" else "categories"}" else ""
    return when {
        r.channels && cats.isNotEmpty() -> "Updating channels and $cats…"
        r.channels -> "Updating channels…"
        cats.isNotEmpty() -> "Updating $cats…"
        else -> null
    }
}

/** The last refresh that failed, in one line — or null. */
fun vodCacheError(s: VodCacheStatus, now: Long): String? {
    val e = s.lastError ?: return null
    return "Last refresh failed ${span(maxOf(0, now - e.at))} ago: ${e.what}: ${e.message}"
}

/** The last failure, if this device hasn't shown it yet ([seenAt]: the newest it has). */
fun newRefreshError(s: VodCacheStatus, seenAt: Long): com.stalkerweb.android.data.api.VodCacheError? =
    s.lastError?.takeIf { it.at > seenAt }

/** The lists that failed and haven't read fine since, the first few by name, and why the newest did — or null. */
fun vodCacheFailed(s: VodCacheStatus): String? {
    if (s.failed.isEmpty()) return null
    val names = s.failed.take(3).joinToString(", ") { it.what }
    val more = if (s.failed.size > 3) " (+${s.failed.size - 3} more)" else ""
    val why = s.failed.last().message
    return "${s.failed.size} ${if (s.failed.size == 1) "list" else "lists"} failed: $names$more${if (why.isNotEmpty()) " — last: $why" else ""}"
}
