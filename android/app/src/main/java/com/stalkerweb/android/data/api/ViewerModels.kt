package com.stalkerweb.android.data.api

import com.squareup.moshi.JsonClass

// The server's viewers (backend routes/viewers.js): a summary in lists, the
// details (with that viewer's filters) for the current one.
@JsonClass(generateAdapter = false)
data class ViewerSummary(
    val id: String,
    val name: String = "",
    val color: String? = null,
    /** The admin: may delete anyone's recordings, and can't be deleted (backend viewers/ViewersManager.js). */
    val admin: Boolean = false,
    /** The Default: what devices picking no viewer use — can't be deleted. */
    val isDefault: Boolean = false,
)

@JsonClass(generateAdapter = false)
data class ViewersResponse(
    val viewers: List<ViewerSummary> = emptyList(),
)

@JsonClass(generateAdapter = false)
data class ViewerDetails(
    val id: String,
    val name: String = "",
    val color: String? = null,
    val isDefault: Boolean = false,
    val disabledGenres: List<String> = emptyList(),
    val disabledLanguages: List<String> = emptyList(),
    val disabledVodCategories: List<String> = emptyList(),
    val showAdult: Boolean = false,
    /** Intro skipping: "off", "button" or "auto" (data/repo/SkipSegments.kt); null from an older server. */
    val skipMode: String? = null,
    /** An older server's on/off for skipping intros and recaps without asking. */
    val autoSkip: Boolean = false,
    /** The preferred audio language: two letters, or "" for the stream's own. */
    val audioLanguage: String = "",
    /** When the next episode plays by itself: seconds, 0 at once, -1 never; null from an older server. */
    val nextEpisodeDelay: Int? = null,
    /** The viewer's VOD Home rows, in their order (HomeRows.kt); empty from an older server. */
    val homeRows: List<HomeRowSetting> = emptyList(),
)

/** The player's settings gear (and Settings): only what's set is sent. */
@JsonClass(generateAdapter = false)
data class PlayerSettingsRequest(val skipMode: String? = null, val audioLanguage: String? = null, val nextEpisodeDelay: Int? = null)

@JsonClass(generateAdapter = false)
data class CreateViewerRequest(
    val name: String,
)
