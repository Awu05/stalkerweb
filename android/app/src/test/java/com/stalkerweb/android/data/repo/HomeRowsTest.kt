package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.HomeItem
import com.stalkerweb.android.data.api.HomeRowSetting
import com.stalkerweb.android.data.api.TmdbStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeRowsTest {
    private val order = listOf(HomeRowSetting("a", true), HomeRowSetting("b", true), HomeRowSetting("c", false))

    @Test fun `has the ten rows in order`() {
        assertEquals(12, HomeRows.TITLES.size)
        assertEquals("Continue Watching", HomeRows.TITLES.values.first())
        assertEquals("Recently Added", HomeRows.TITLES.values.last())
    }

    @Test fun `moves a row, not past the ends`() {
        assertEquals(listOf("b", "a", "c"), HomeRows.moveRow(order, "b", -1).map { it.id })
        assertEquals(listOf("a", "c", "b"), HomeRows.moveRow(order, "b", 1).map { it.id })
        assertEquals(order, HomeRows.moveRow(order, "a", -1))
        assertEquals(order, HomeRows.moveRow(order, "c", 1))
    }

    @Test fun `switches a row`() {
        assertTrue(HomeRows.toggleRow(order, "c").first { it.id == "c" }.on)
    }

    @Test fun `a saved order is completed with the rows it lacks`() {
        val o = HomeRows.completeOrder(listOf(HomeRowSetting("topRated", false), HomeRowSetting("recentlyWatched", true)))
        assertEquals(HomeRowSetting("topRated", false), o.first())
        assertEquals(12, o.size)
        assertFalse(o.any { it.id == "recentlyWatched" })
        assertEquals(12, HomeRows.completeOrder(null).size)
    }

    @Test fun `a watched entry opens by its link`() {
        assertTrue(HomeRows.opensAsHistory(HomeItem(params = "videoId=1")))
        assertFalse(HomeRows.opensAsHistory(HomeItem(params = null)))
    }

    @Test fun `the TMDB status says what to do`() {
        assertEquals("TMDB accepted the key.", HomeRows.tmdbLine(TmdbStatus(configured = true, ok = true)))
        assertEquals("TMDB refused the key (HTTP 401).", HomeRows.tmdbLine(TmdbStatus(configured = true, ok = false, error = "TMDB refused the key (HTTP 401).")))
        assertEquals("No key set - set it on the website (Settings → Playback). The Trending rows are hidden until then.", HomeRows.tmdbLine(TmdbStatus()))
    }
}
