package com.stalkerweb.android.data.api

import com.squareup.moshi.JsonClass

// VOD Home (backend routes/vodHome.js, vod/home/rows.js): the viewer's rows,
// one row's items, its search, and the saved row order - the same shapes the
// website gets. Every field is defaulted: an older server sends fewer.
@JsonClass(generateAdapter = false)
data class HomeRowRef(val id: String = "", val title: String = "")

@JsonClass(generateAdapter = false)
data class HomeRowsResponse(val rows: List<HomeRowRef> = emptyList())

@JsonClass(generateAdapter = false)
data class HomeItem(
    val key: String = "",
    val id: String = "",
    val type: String = "vod",
    val kind: String = "movie",
    val isSeries: Boolean = false,
    val name: String = "",
    val year: String = "",
    val isHD: Boolean = false,
    val rating: Double = 0.0,
    val genres: List<String> = emptyList(),
    val screenshotUrl: String? = null,
    val cmd: String = "",
    val categoryId: String = "",
    // The portal's episode numbers; Moshi reads numbers as strings too.
    val episodes: List<String> = emptyList(),
    val durationMin: Int = 0,
    val description: String = "",
    val director: String = "",
    val actors: String = "",
    val added: String = "",
    /** The line under the title: the episode ("S2 - E5"), or the row's own words. */
    val line: String? = null,
    /** A player link (Continue Watching, Recently Watched): the title opens by it. */
    val params: String? = null,
    val progress: Double? = null,
    val finished: Boolean = false,
) {
    fun toVodItem() = VodItem(
        id = id, name = name, description = description, year = year, durationMin = durationMin, isHD = isHD,
        isSeries = isSeries, screenshotUrl = screenshotUrl, cmd = cmd, genres = genres, rating = rating, added = added,
        episodes = episodes, director = director, actors = actors,
    )
}

@JsonClass(generateAdapter = false)
data class HomeRowResponse(val id: String = "", val title: String = "", val items: List<HomeItem> = emptyList())

@JsonClass(generateAdapter = false)
data class HomeSearchResponse(val items: List<HomeItem> = emptyList())

@JsonClass(generateAdapter = false)
data class HomeRowSetting(val id: String = "", val on: Boolean = true)

@JsonClass(generateAdapter = false)
data class HomeRowsRequest(val homeRows: List<HomeRowSetting>)

@JsonClass(generateAdapter = false)
data class TmdbStatus(val configured: Boolean = false, val ok: Boolean = false, val error: String? = null)
