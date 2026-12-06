package com.stalkerweb.android.data.api

import retrofit2.http.*

interface StalkerApi {

    // Every call a timer or poll can make takes a Background tag (ApiClient.kt): it never wakes the server.
    @GET("api/auth/status")
    suspend fun getStatus(@Tag background: Background? = null): StatusResponse

    @GET("api/channels")
    suspend fun getChannels(@Tag background: Background? = null): ChannelsResponse

    @GET("api/logos/map")
    suspend fun getLogoMap(): Map<String, String>

    @GET("api/channels/groups/all")
    suspend fun getGroups(): GroupsResponse

    @GET("api/favorites")
    suspend fun getFavorites(): FavoritesResponse

    @POST("api/favorites/channels")
    suspend fun addFavorite(@Body body: AddFavoriteRequest)

    @DELETE("api/favorites/channels/{id}")
    suspend fun removeFavorite(@Path("id") id: String)

    @POST("api/favorites/groups")
    suspend fun createFavoriteGroup(@Body body: NameRequest)

    @PUT("api/favorites/groups/{id}")
    suspend fun renameFavoriteGroup(@Path("id") id: String, @Body body: NameRequest)

    @DELETE("api/favorites/groups/{id}")
    suspend fun deleteFavoriteGroup(@Path("id") id: String)

    @POST("api/favorites/groups/{id}/channels")
    suspend fun addToFavoriteGroup(@Path("id") id: String, @Body body: AddFavoriteRequest)

    @DELETE("api/favorites/groups/{id}/channels/{chId}")
    suspend fun removeFromFavoriteGroup(@Path("id") id: String, @Path("chId") chId: String)

    @PUT("api/favorites/channels/order")
    suspend fun reorderFavorites(@Body body: OrderRequest)

    @PUT("api/favorites/groups/order")
    suspend fun reorderFavoriteGroups(@Body body: OrderRequest)

    @GET("api/channels/health")
    suspend fun getChannelHealth(@Tag background: Background? = null): Map<String, ChannelHealth>

    @GET("api/logos/check")
    suspend fun checkLogo(@Query("name") name: String): LogoCheck

    @POST("api/logos")
    suspend fun setLogoOverride(@Body body: LogoOverrideRequest)

    @GET("api/epg/now")
    suspend fun getNowNext(@Tag background: Background? = null): Map<String, NowNextEntry>

    // Resolves a channel to its proxy stream URL + engine hint (hls/mpegts/native).
    @GET("api/stream/{channelId}")
    suspend fun getStream(@Path("channelId") channelId: String): StreamResponse

    // A cast device's link for a channel: HLS, under the playback-only token.
    @GET("api/stream/{channelId}/cast")
    suspend fun getChannelCastLink(@Path("channelId") channelId: String): CastLink

    @DELETE("api/stream/{channelId}/cast")
    suspend fun stopChannelCast(@Path("channelId") channelId: String): retrofit2.Response<Unit>

    @GET("api/settings")
    suspend fun getSettings(): SettingsResponse

    // What's playing through the server now, whose, and on what (Settings → Activity).
    @GET("api/activity")
    suspend fun getActivity(@Tag background: Background? = null): ActivityResponse

    /** How the server sends this stream to this device (the player's Stats). */
    @GET("api/activity/delivery")
    suspend fun getStreamDelivery(@Query("kind") kind: String, @Query("id") id: String, @Tag background: Background? = null): DeliveryResponse

    /** The server answering at all — the player's Stats times it. */
    @GET("api/health")
    suspend fun health(@Tag background: Background? = null): retrofit2.Response<Unit>

    // ── Portal connect / disconnect ───────────────────────────────────────────
    @POST("api/auth/connect")
    suspend fun connectPortal(@Body body: PortalConnectRequest): PortalActionResponse

    @DELETE("api/auth/disconnect")
    suspend fun disconnectPortal(): PortalActionResponse

    @POST("api/auth/reconnect")
    suspend fun reconnectPortal(): PortalActionResponse

    @GET("api/auth/config")
    suspend fun getPortalConfig(): PortalConfigResponse

    // ── Portal profiles ────────────────────────────────────────────────────────
    @GET("api/profiles")
    suspend fun getProfiles(): ProfilesResponse

    @PUT("api/profiles/active")
    suspend fun setActiveProfile(@Body body: SetActiveProfileRequest)

    // ── Viewers ───────────────────────────────────────────────────────────────
    @GET("api/viewers")
    suspend fun getViewers(): ViewersResponse

    @POST("api/viewers")
    suspend fun createViewer(@Body body: CreateViewerRequest): ViewerSummary

    @GET("api/viewers/me")
    suspend fun getMyViewer(): ViewerDetails

    // ── VOD ───────────────────────────────────────────────────────────────────
    // How far the server has got reading its channel list: cheap, for following a load.
    @GET("api/channels/progress")
    suspend fun getChannelProgress(@Tag background: Background? = null): ChannelProgress

    // The server's saved movie & series lists (Settings → Connection), and Refresh now.
    @GET("api/vod/cache")
    suspend fun getVodCache(@Tag background: Background? = null): VodCacheStatus

    @POST("api/vod/cache/refresh")
    suspend fun refreshVodCache(): VodCacheStatus

    // Retry failed: only the lists that failed, the rest left as they are.
    @POST("api/vod/cache/retry")
    suspend fun retryVodCache(): VodCacheStatus

    // VOD Home (backend routes/vodHome.js): the viewer's rows, one row's items,
    // its search, and the TMDB status; Settings saves the row order here too.
    @GET("api/vod/home")
    suspend fun getVodHome(@Tag background: Background? = null): HomeRowsResponse

    @GET("api/vod/home/rows/{id}")
    suspend fun getVodHomeRow(@Path("id") id: String, @Tag background: Background? = null): HomeRowResponse

    @GET("api/vod/home/search")
    suspend fun searchVodHome(@Query("q") q: String, @Tag background: Background? = null): HomeSearchResponse

    @GET("api/vod/home/tmdb")
    suspend fun getTmdbStatus(): TmdbStatus

    @PUT("api/viewers/me/filters")
    suspend fun saveHomeRows(@Header("X-Viewer") viewerId: String, @Body body: HomeRowsRequest): ViewerDetails

    @GET("api/vod/categories")
    suspend fun getVodCategories(@Query("type") type: String): VodCategoriesResponse

    @GET("api/vod/items")
    suspend fun getVodItems(
        @Query("type") type: String,
        @Query("category") category: String,
        @Query("page") page: Int = 1,
        @Query("search") search: String = "",
        @Query("sort") sort: String = "name",
    ): VodItemsResponse

    @GET("api/vod/listing")
    suspend fun getVodListing(
        @Query("type") type: String,
        @Query("category") category: String,
        @Query("from") from: Int = 0,
    ): ListingResponse

    @GET("api/vod/seasons/{showId}")
    suspend fun getVodSeasons(@Path("showId") showId: String): VodSeasonsResponse

    @GET("api/vod/episodes/{showId}/{seasonId}")
    suspend fun getVodEpisodes(
        @Path("showId") showId: String,
        @Path("seasonId") seasonId: String,
    ): VodEpisodesResponse

    @GET("api/vod/stream")
    suspend fun getVodStream(
        @Query("videoId") videoId: String,
        @Query("cmd") cmd: String = "",
        @Query("series") series: String = "",
        @Query("seasonId") seasonId: String = "",
        @Query("episodeId") episodeId: String = "",
    ): VodStreamResponse

    // Skip intro / recap / credits (backend lib/skipSegments.js): [name] the
    // movie's or show's title; season and episode numbers for an episode.
    @GET("api/vod/skip")
    suspend fun getVodSkip(
        @Query("videoId") videoId: String,
        @Query("name") name: String,
        @Query("year") year: String = "",
        @Query("season") season: String = "",
        @Query("episode") episode: String = "",
        @Query("movie") movie: String = "",
    ): SkipResponse

    // OpenSubtitles' subtitles for a movie or episode (the same query as api/vod/skip).
    @GET("api/vod/subtitles")
    suspend fun getVodSubtitles(
        @Query("videoId") videoId: String,
        @Query("name") name: String,
        @Query("year") year: String = "",
        @Query("season") season: String = "",
        @Query("episode") episode: String = "",
        @Query("movie") movie: String = "",
    ): SubtitlesResponse

    // An online subtitle file, as the player will fetch it (fetched first, to see it loads).
    @GET("api/vod/subtitles/file/{file}")
    suspend fun getSubtitleFile(@Path("file") file: String, @Query("offset") offset: String? = null): okhttp3.ResponseBody

    @PUT("api/viewers/me/filters")
    suspend fun savePlayerSettings(@Body body: PlayerSettingsRequest): ViewerDetails

    // A cast device's link for a movie or episode (as api/vod/stream).
    @GET("api/vod/cast")
    suspend fun getVodCastLink(
        @Query("videoId") videoId: String,
        @Query("cmd") cmd: String = "",
        @Query("series") series: String = "",
        @Query("seasonId") seasonId: String = "",
        @Query("episodeId") episodeId: String = "",
        // The poster (the server's own /api/logos/render?… path): back as imageUrl, a link the TV can load.
        @Query("image") image: String? = null,
    ): CastLink

    // ── What the viewer watched (per viewer and portal) ────────────────────────
    @GET("api/vod/watch")
    suspend fun getWatch(): WatchState

    @PUT("api/vod/watch")
    suspend fun saveWatch(@Body body: SaveWatchRequest): WatchState

    @DELETE("api/vod/watch/history/{id}")
    suspend fun removeWatchTitle(@Path("id") id: String): WatchState

    @DELETE("api/vod/watch/history")
    suspend fun clearWatchHistory(): WatchState

    @PUT("api/vod/watch/list")
    suspend fun addToWatchList(@Body item: VodItem): WatchState

    @DELETE("api/vod/watch/list/{id}")
    suspend fun removeFromWatchList(@Path("id") id: String, @Query("kind") kind: String): WatchState

    @PUT("api/vod/watch/list/{id}/completed")
    suspend fun setWatchListCompleted(@Path("id") id: String, @Body body: CompletedRequest, @Query("kind") kind: String): WatchState

    @PUT("api/vod/watch/episodes/{key}")
    suspend fun setEpisodeWatched(@Path("key") key: String, @Body body: EpisodeWatchedRequest): WatchState

    // ── The live player ───────────────────────────────────────────────────────
    @GET("api/epg/{channelId}")
    suspend fun getChannelEpg(@Path("channelId") channelId: String, @Query("period") period: Int = 6, @Tag background: Background? = null): ChannelEpgResponse

    /** Keeps the portal session awake while watching (the web pings it every 10 minutes). */
    @GET("api/stream/keepalive")
    suspend fun streamKeepalive(@Tag background: Background? = null)

    // ── Part 4: guide, downloads, settings ────────────────────────────────────
    @GET("api/epg")
    suspend fun getEpg(@Query("period") period: Int = 24): EpgResponse

    @GET("api/downloads")
    suspend fun getDownloads(@Tag background: Background? = null): DownloadsResponse

    @POST("api/downloads")
    suspend fun enqueueDownloads(@Body body: DownloadRequest)

    @DELETE("api/downloads/{id}")
    suspend fun removeDownload(@Path("id") id: String)

    @POST("api/settings")
    suspend fun saveSettings(@Body body: SettingsUpdate)

    // ── Live TV recordings (backend routes/recordings.js) ─────────────────────
    /** [all] = "1": every viewer's, each with viewerName (the Recordings screen's "Everyone's recordings"). */
    @GET("api/recordings")
    suspend fun getRecordings(@Query("all") all: String? = null, @Tag background: Background? = null): RecordingsResponse

    /** A guide programme booked; 409 (with clash) when it overlaps past the provider's limit. */
    @POST("api/recordings")
    suspend fun scheduleRecording(@Body body: ScheduleRecordingRequest): Recording

    /** The channel recorded from now; 409 with takesStream when the limit is in use (ask, then force). */
    @POST("api/recordings/now")
    suspend fun recordNow(@Body body: RecordNowRequest): Recording

    /** Stops one recording (what it has is kept), or cancels one not started. */
    @POST("api/recordings/{id}/stop")
    suspend fun stopRecording(@Path("id") id: String, @Body body: Map<String, String> = emptyMap()): Recording

    /** Stops it if it's running, then deletes it and its file. */
    @DELETE("api/recordings/{id}")
    suspend fun deleteRecording(@Path("id") id: String): DeletedResponse

    @PUT("api/viewers/{id}")
    suspend fun updateViewer(@Path("id") id: String, @Body body: ViewerUpdate): ViewerSummary

    @DELETE("api/viewers/{id}")
    suspend fun deleteViewer(@Path("id") id: String)

    /** Makes it the admin — asked by the admin (this device's X-Viewer). */
    @PUT("api/viewers/{id}/admin")
    suspend fun makeViewerAdmin(@Path("id") id: String, @Body body: Map<String, String> = emptyMap())

    @PUT("api/viewers/me/filters")
    suspend fun saveMyFilters(@Header("X-Viewer") viewerId: String, @Body body: ViewerFiltersRequest): ViewerDetails

    @GET("api/vod/categories")
    suspend fun getPortalVodCategories(@Query("type") type: String, @Query("all") all: String = "1"): VodCategoriesResponse

    @POST("api/profiles")
    suspend fun createProfile(@Body body: Profile)

    @PUT("api/profiles/{id}")
    suspend fun updateProfile(@Path("id") id: String, @Body body: Profile)

    @DELETE("api/profiles/{id}")
    suspend fun deleteProfile(@Path("id") id: String)

    @GET("api/logos")
    suspend fun getLogos(): LogosInfo

    @POST("api/logos/refresh")
    suspend fun refreshLogos()

    @DELETE("api/logos/{name}")
    suspend fun deleteLogoOverride(@Path("name") name: String)

    @GET("api/logos/strip")
    suspend fun getStripWords(): StripWordsResponse

    @POST("api/logos/strip")
    suspend fun addStripWord(@Body body: WordRequest)

    @DELETE("api/logos/strip/{word}")
    suspend fun deleteStripWord(@Path("word") word: String)

    companion object {
        /** A client for [baseUrl] with a fixed [accessKey] and no viewer — for testing a server in Setup. */
        fun create(baseUrl: String, accessKey: String? = null): StalkerApi =
            ApiClient.create(baseUrl, ApiClient.httpClient({ baseUrl }, { accessKey }, { null }, guard = null, events = null))
    }
}
