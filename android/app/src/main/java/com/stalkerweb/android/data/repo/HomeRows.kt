package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.HomeItem
import com.stalkerweb.android.data.api.HomeRowSetting
import com.stalkerweb.android.data.api.TmdbStatus

/**
 * VOD Home's rows: the same order and rules as the website's lib/vodHome.js and
 * the server's rowOrderOf (backend/vod/home/rows.js). Pure Kotlin, so JUnit
 * tests it without Android.
 */
object HomeRows {
    /** The rows in the default order. */
    val TITLES: LinkedHashMap<String, String> = linkedMapOf(
        "continue" to "Continue Watching",
        "mylist" to "My List",
        "newEpisodes" to "New Episodes",
        "recommended" to "Recommended for You",
        "trendingMovies" to "Trending Movies",
        "trendingSeries" to "Trending Series",
        "recommendedAnime" to "Recommended Anime",
        "trendingAnime" to "Trending Anime",
        "trendingKdrama" to "Trending K-Drama",
        "trendingKvariety" to "Trending Korean Variety & Reality",
        "topRated" to "Top Rated",
        "recentlyAdded" to "Recently Added",
    )

    /**
     * The viewer's saved order, completed with every row it lacks. Unknown ids
     * and repeats are dropped; rows added since the order was saved go last
     * and on.
     */
    fun completeOrder(saved: List<HomeRowSetting>?): List<HomeRowSetting> {
        val order = mutableListOf<HomeRowSetting>()
        val seen = mutableSetOf<String>()
        for (row in saved.orEmpty()) {
            if (row.id !in TITLES || !seen.add(row.id)) continue
            order.add(row)
        }
        for (id in TITLES.keys) {
            if (id !in seen) order.add(HomeRowSetting(id, true))
        }
        return order
    }

    /** Move a row by [delta] places; nothing happens at either end. */
    fun moveRow(order: List<HomeRowSetting>, id: String, delta: Int): List<HomeRowSetting> {
        val from = order.indexOfFirst { it.id == id }
        val to = from + delta
        if (from < 0 || to < 0 || to >= order.size) return order
        val next = order.toMutableList()
        next.removeAt(from)
        next.add(to, order[from])
        return next
    }

    fun toggleRow(order: List<HomeRowSetting>, id: String): List<HomeRowSetting> =
        order.map { if (it.id == id) it.copy(on = !it.on) else it }

    /** A watched entry opens by its link; anything else as a title. */
    fun opensAsHistory(item: HomeItem): Boolean = !item.params.isNullOrEmpty()

    /** Settings' TMDB line: whether the saved key works, or what to do about it. */
    fun tmdbLine(s: TmdbStatus): String = when {
        !s.configured -> "No key set - set it on the website (Settings → Playback). The Trending rows are hidden until then."
        s.ok -> "TMDB accepted the key."
        else -> s.error?.takeIf { it.isNotBlank() } ?: "TMDB didn't accept the key."
    }
}
