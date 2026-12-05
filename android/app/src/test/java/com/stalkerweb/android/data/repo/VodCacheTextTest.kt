package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.VodCacheSaved
import com.stalkerweb.android.data.api.VodCacheError
import com.stalkerweb.android.data.api.VodCacheFailure
import com.stalkerweb.android.data.api.VodCacheRefreshing
import com.stalkerweb.android.data.api.VodCacheStatus
import org.junit.Assert.assertEquals
import org.junit.Test

// Settings → Connection → Movies & series; the cases of frontend/src/lib/vodCache.test.js.
class VodCacheTextTest {

    @Test fun saysWhenAutomaticRefreshIsOff() {
        val status = VodCacheStatus(lastRefreshAt = now - hour, scheduleEnabled = false, saved = saved)
        assertEquals("Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 1 h ago · automatic refresh off", vodCacheLine(status, now))
    }
    private val hour = 60 * 60 * 1000L
    private val now = 1_800_000_000_000L
    private val saved = VodCacheSaved(movies = 12340, series = 6921, channels = 3210)

    @Test fun `while refreshing, says how far it has got`() {
        assertEquals("Refreshing 12 of 40 lists…", vodCacheLine(VodCacheStatus(running = true, done = 12, total = 40, saved = saved), now))
    }

    @Test fun `says what is saved, when it was refreshed, and when it will be again`() {
        assertEquals("Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 3 h ago · next in 21 h",
            vodCacheLine(VodCacheStatus(lastRefreshAt = now - 3 * hour, nextAt = now + 21 * hour, saved = saved), now))
    }

    @Test fun `says when it has never been refreshed`() {
        assertEquals("Saved: 0 movies, 0 series titles, 0 channels · not refreshed yet", vodCacheLine(VodCacheStatus(), now))
    }

    @Test fun `says when a refresh is due`() {
        assertEquals("Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 1 d ago · due now",
            vodCacheLine(VodCacheStatus(lastRefreshAt = now - 26 * hour, nextAt = now - 2 * hour, saved = saved), now))
    }

    // Lists read again one by one, and the last failure (frontend/src/lib/vodCache.test.js).
    @Test fun `says how many categories are being updated`() {
        assertEquals("Updating 2 categories…", vodCacheLine(VodCacheStatus(refreshing = VodCacheRefreshing(categories = 2), saved = saved), now))
        assertEquals("Updating channels and 1 category…", vodCacheLine(VodCacheStatus(refreshing = VodCacheRefreshing(channels = true, categories = 1), saved = saved), now))
        assertEquals("Updating channels…", vodCacheLine(VodCacheStatus(refreshing = VodCacheRefreshing(channels = true), saved = saved), now))
    }

    @Test fun `says what failed, when and why`() {
        val failed = VodCacheStatus(lastError = VodCacheError(at = now - 2 * hour, what = "Series → Reality", message = "portal timeout"))
        assertEquals("Last refresh failed 2 h ago: Series → Reality: portal timeout", vodCacheError(failed, now))
        assertEquals(null, vodCacheError(VodCacheStatus(), now))
    }

    @Test fun `a failure is new only if this device has not shown it yet`() {
        val e = VodCacheError(at = 5000, what = "Channels", message = "some pages failed")
        assertEquals(e, newRefreshError(VodCacheStatus(lastError = e), seenAt = 4000))
        assertEquals(null, newRefreshError(VodCacheStatus(lastError = e), seenAt = 5000))
        assertEquals(null, newRefreshError(VodCacheStatus(), seenAt = 0))
    }

    // Retry failed (frontend/src/lib/vodCache.test.js).
    @Test fun `names the first few lists that failed`() {
        val failed = listOf("Series → A", "Series → B", "Series → C", "Series → D", "Movies → E").map { VodCacheFailure(it, "HTTP 429") }
        assertEquals("5 lists failed: Series → A, Series → B, Series → C (+2 more) — last: HTTP 429", vodCacheFailed(VodCacheStatus(failed = failed)))
        assertEquals("2 lists failed: Series → A, Series → B — last: portal timeout",
            vodCacheFailed(VodCacheStatus(failed = listOf(failed[0], VodCacheFailure("Series → B", "portal timeout")))))
        assertEquals("1 list failed: Series → A — last: HTTP 429", vodCacheFailed(VodCacheStatus(failed = failed.take(1))))
        assertEquals(null, vodCacheFailed(VodCacheStatus()))
    }

    @Test fun `says a retry as a retry`() {
        assertEquals("Retrying 3 of 12 lists…", vodCacheLine(VodCacheStatus(running = true, mode = "retry", done = 3, total = 12, saved = saved), now))
    }

    @Test fun `counts minutes for a recent refresh`() {
        assertEquals("Saved: 12,340 movies, 6,921 series titles, 3,210 channels · refreshed 5 min ago · next in 23 h",
            vodCacheLine(VodCacheStatus(lastRefreshAt = now - 5 * 60 * 1000L, nextAt = now + 23 * hour, saved = saved), now))
    }
}
