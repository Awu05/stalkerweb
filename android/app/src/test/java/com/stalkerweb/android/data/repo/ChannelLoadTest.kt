package com.stalkerweb.android.data.repo

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

// While the server reads thousands of channels, the app asks the cheap progress
// and downloads the whole list at most every 10 s, and once at the end — not
// the whole list every 3 s.
class ChannelLoadTest {
    @Test fun `downloads the list the first time, then every 10 s while loading, and at the end`() {
        assertTrue(fetchListNow(lastFetchAt = 0, now = 500, loading = true))
        assertFalse(fetchListNow(lastFetchAt = 1000, now = 9000, loading = true))
        assertTrue(fetchListNow(lastFetchAt = 1000, now = 11_000, loading = true))
        assertTrue(fetchListNow(lastFetchAt = 1000, now = 1001, loading = false))
    }
}
