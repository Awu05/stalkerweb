package com.stalkerweb.android.data.prefs

import android.content.Context
import android.content.SharedPreferences
import com.stalkerweb.android.data.api.Channel
import org.json.JSONArray
import org.json.JSONObject

data class WatchedChannel(
    val uniqueId: String,
    val name: String,
    val logoUrl: String?,
    val watchedAt: Long,
)

class AppPrefs(context: Context) {
    private val prefs = context.getSharedPreferences("stalkerweb_prefs", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = prefs.getString(KEY_SERVER_URL, null)
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value).apply()

    // The server's ACCESS_KEY, if it has one — sent as an Authorization header.
    var accessKey: String?
        get() = prefs.getString(KEY_ACCESS_KEY, null)
        set(value) = prefs.edit().putString(KEY_ACCESS_KEY, value).apply()

    // The server's playback-only token, put in stream and image links (players
    // and cast devices can't send the header). Fetched from the server.
    var shareToken: String?
        get() = prefs.getString(KEY_SHARE_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_SHARE_TOKEN, value).apply()

    // The newest saved-list refresh failure this device has shown (a toast, or
    // Solo's notification from its server's process): each one is said once.
    val refreshErrorMark = SeenMark(java.io.File(context.filesDir, SeenMark.FILE))

    // The viewer this device watches as (Settings → Viewers on the web), sent as
    // X-Viewer. Cleared when the server or access key changes, or the viewer is
    // deleted — then "Who's watching?" asks again.
    var viewerId: String?
        get() = prefs.getString(KEY_VIEWER_ID, null)
        set(value) = prefs.edit().putString(KEY_VIEWER_ID, value).apply()

    // The server's message when it last refused the saved access key (or locked
    // this address out), until a key is saved again — see AccessGuard. Kept
    // across restarts so a relaunch goes to Setup instead of trying the key again.
    var accessRejectedMessage: String?
        get() = prefs.getString(KEY_ACCESS_REJECTED, null)
        set(value) = prefs.edit().putString(KEY_ACCESS_REJECTED, value).apply()

    // Whose channel list the channel cache holds: lists are filtered per viewer.
    var channelsCacheViewer: String?
        get() = prefs.getString(KEY_CHANNELS_VIEWER, null)
        set(value) = prefs.edit().putString(KEY_CHANNELS_VIEWER, value).apply()

    // VOD title order: "name" (A-Z) or "added" (newest first), remembered on this device.
    var vodSort: String
        get() = prefs.getString(KEY_VOD_SORT, null) ?: "name"
        set(value) = prefs.edit().putString(KEY_VOD_SORT, value).apply()

    // The VOD tab last opened: "home" | "vod" | "series", remembered on this device.
    var vodTab: String
        get() = prefs.getString(KEY_VOD_TAB, null)?.takeIf { it in setOf("home", "vod", "series") } ?: "home"
        set(value) = prefs.edit().putString(KEY_VOD_TAB, value).apply()

    // Whether the Channels page's Favorites section is open, remembered on this device.
    var favoritesOpen: Boolean
        get() = prefs.getBoolean(KEY_FAVORITES_OPEN, true)
        set(value) = prefs.edit().putBoolean(KEY_FAVORITES_OPEN, value).apply()

    /** The Recordings screen shows every viewer's recordings, not just this one's. */
    var recordingsEveryone: Boolean
        get() = prefs.getBoolean(KEY_RECORDINGS_EVERYONE, false)
        set(value) = prefs.edit().putBoolean(KEY_RECORDINGS_EVERYONE, value).apply()

    // Solo: the downloads already copied to the Downloads folder (by job id), so each is saved once.
    var publishedDownloads: Set<String>
        get() = prefs.getStringSet(KEY_PUBLISHED_DOWNLOADS, null)?.toSet() ?: emptySet()
        set(value) = prefs.edit().putStringSet(KEY_PUBLISHED_DOWNLOADS, value).apply()

    // Solo: the recordings already copied to the Downloads folder (by id), so each is saved once.
    var publishedRecordings: Set<String>
        get() = prefs.getStringSet(KEY_PUBLISHED_RECORDINGS, null)?.toSet() ?: emptySet()
        set(value) = prefs.edit().putStringSet(KEY_PUBLISHED_RECORDINGS, value).apply()

    // Where each recording was left (seconds), on this device — a recording
    // isn't a VOD title, so not in the server's Continue Watching (the web keeps its own).
    fun recordingPosition(id: String): Double? =
        prefs.getFloat("$KEY_RECORDING_POSITION_PREFIX$id", -1f).toDouble().takeIf { it > 0 }

    // Solo: each recording's copy in Downloads/StalkerWeb (a content:// URI, or
    // file:// on Android 8-9) — the only copy once it's saved: the app plays it
    // from there, and deletes it with the recording.
    fun recordingCopy(id: String): String? = prefs.getString("$KEY_RECORDING_COPY_PREFIX$id", null)

    fun setRecordingCopy(id: String, uri: String?) {
        if (uri == null) prefs.edit().remove("$KEY_RECORDING_COPY_PREFIX$id").apply()
        else prefs.edit().putString("$KEY_RECORDING_COPY_PREFIX$id", uri).apply()
    }

    /** Keeps [position], or forgets it with null (finished). */
    fun setRecordingPosition(id: String, position: Double?) {
        val editor = prefs.edit()
        if (position == null || position <= 0) editor.remove("$KEY_RECORDING_POSITION_PREFIX$id")
        else editor.putFloat("$KEY_RECORDING_POSITION_PREFIX$id", position.toFloat())
        editor.apply()
    }

    // Guide reminders on this device (the web keeps its own).
    var reminders: List<com.stalkerweb.android.data.repo.Reminder>
        get() = runCatching {
            val arr = JSONArray(prefs.getString(KEY_REMINDERS, null) ?: "[]")
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                com.stalkerweb.android.data.repo.Reminder(o.getString("id"), o.getString("channelId"), o.getString("channelName"), o.getString("title"), o.getLong("startTime"), o.optString("portal"))
            }
        }.getOrDefault(emptyList())
        set(value) {
            val arr = JSONArray()
            value.forEach { r -> arr.put(JSONObject().put("id", r.id).put("channelId", r.channelId).put("channelName", r.channelName).put("title", r.title).put("startTime", r.startTime).put("portal", r.portal)) }
            prefs.edit().putString(KEY_REMINDERS, arr.toString()).apply()
        }

    // The portal last seen connected (reminders belong to it).
    var activePortal: String?
        get() = prefs.getString(KEY_ACTIVE_PORTAL, null)
        set(value) = prefs.edit().putString(KEY_ACTIVE_PORTAL, value).apply()

    /** The playback-only token for links — kept only while an access key is in use. */
    fun keepShareToken(token: String?) { if (!accessKey.isNullOrBlank()) shareToken = token }

    // The VOD player's subtitles on this device: what was picked last ("off",
    // "embedded" or "online", and its language) and the online ones' delay.
    var subtitleChoice: String
        get() = prefs.getString(KEY_SUBTITLE_CHOICE, null) ?: "off|"
        set(value) = prefs.edit().putString(KEY_SUBTITLE_CHOICE, value).apply()
    var subtitleDelay: Double
        get() = prefs.getFloat(KEY_SUBTITLE_DELAY, 0f).toDouble()
        set(value) = prefs.edit().putFloat(KEY_SUBTITLE_DELAY, value.toFloat()).apply()

    // Tunneled playback on this device (the player's settings): the TV's own
    // hardware keeps picture and sound in step. Smoother on some TV sticks
    // (Fire TV especially), off by default as a few streams misbehave with it.
    var tunneledPlayback: Boolean
        get() = prefs.getBoolean(KEY_TUNNELED_PLAYBACK, false)
        set(value) = prefs.edit().putBoolean(KEY_TUNNELED_PLAYBACK, value).apply()

    /** Calls [onChange] (main thread) when [tunneledPlayback] changes; returns the way to stop. */
    fun onTunneledPlaybackChange(onChange: (Boolean) -> Unit): () -> Unit {
        // Held by the returned lambda: SharedPreferences keeps its listeners weakly.
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == KEY_TUNNELED_PLAYBACK) onChange(tunneledPlayback)
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        return { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }

    // The Settings tab last open.
    var settingsTab: String
        get() = prefs.getString(KEY_SETTINGS_TAB, null) ?: "viewers"
        set(value) = prefs.edit().putString(KEY_SETTINGS_TAB, value).apply()

    fun removeWatchedChannel(uniqueId: String) {
        val list = getWatchedChannels().filter { it.uniqueId != uniqueId }
        prefs.edit().putString(KEY_WATCH_HISTORY, historyToJson(list)).apply()
    }

    /** Forgets the logos saved with watch history — after a key change their links may carry the old token. */
    fun clearWatchedLogos() {
        val list = getWatchedChannels()
        if (list.any { it.logoUrl != null }) {
            prefs.edit().putString(KEY_WATCH_HISTORY, historyToJson(list.map { it.copy(logoUrl = null) })).apply()
        }
    }

    // ── Watch history ─────────────────────────────────────────────────────────

    fun pushWatchedChannel(uniqueId: String, name: String, logoUrl: String?) {
        val list = getWatchedChannels().toMutableList()
        list.removeAll { it.uniqueId == uniqueId }
        list.add(0, WatchedChannel(uniqueId, name, logoUrl, System.currentTimeMillis()))
        prefs.edit().putString(KEY_WATCH_HISTORY, historyToJson(list.take(MAX_HISTORY))).apply()
    }

    private fun historyToJson(list: List<WatchedChannel>): String {
        val arr = JSONArray()
        list.forEach { ch ->
            arr.put(JSONObject().apply {
                put("uniqueId", ch.uniqueId)
                put("name", ch.name)
                if (ch.logoUrl != null) put("logoUrl", ch.logoUrl)
                put("watchedAt", ch.watchedAt)
            })
        }
        return arr.toString()
    }

    fun getWatchedChannels(): List<WatchedChannel> {
        val raw = prefs.getString(KEY_WATCH_HISTORY, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                WatchedChannel(
                    uniqueId  = o.getString("uniqueId"),
                    name      = o.getString("name"),
                    logoUrl   = if (o.has("logoUrl")) o.getString("logoUrl") else null,
                    watchedAt = o.getLong("watchedAt"),
                )
            }
        }.getOrDefault(emptyList())
    }

    // ── Channel list + logo cache ─────────────────────────────────────────────
    // Lets the channel/player UI render instantly on cold start (and survive a
    // briefly-unreachable backend) while a fresh copy loads in the background.

    fun cacheChannels(channels: List<Channel>) {
        val arr = JSONArray()
        channels.forEach { ch ->
            arr.put(JSONObject().apply {
                put("uniqueId", ch.uniqueId)
                put("number", ch.number)
                put("name", ch.name)
                if (ch.logo != null) put("logo", ch.logo)
                if (ch.genre != null) put("genre", ch.genre)
                if (ch.genreId != null) put("genreId", ch.genreId)
            })
        }
        prefs.edit().putString(KEY_CHANNEL_CACHE, arr.toString()).apply()
    }

    fun getCachedChannels(): List<Channel> {
        val raw = prefs.getString(KEY_CHANNEL_CACHE, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                Channel(
                    uniqueId = o.getString("uniqueId"),
                    number   = o.optInt("number", 0),
                    name     = o.getString("name"),
                    logo     = if (o.has("logo")) o.getString("logo") else null,
                    genre    = if (o.has("genre")) o.getString("genre") else null,
                    genreId  = if (o.has("genreId")) o.getString("genreId") else null,
                )
            }
            // The lists that render these key by uniqueId, and a LazyColumn throws
            // on a duplicate key. De-duplicating only on fetch isn't enough: a cache
            // written by an earlier build is already on disk and is rendered first,
            // so it would crash before the network refresh could replace it.
            .distinctBy { it.uniqueId }
        }.getOrDefault(emptyList())
    }

    fun cacheLogoMap(map: Map<String, String>) {
        val obj = JSONObject()
        map.forEach { (k, v) -> obj.put(k, v) }
        prefs.edit().putString(KEY_LOGO_CACHE, obj.toString()).apply()
    }

    fun getCachedLogoMap(): Map<String, String> {
        val raw = prefs.getString(KEY_LOGO_CACHE, null) ?: return emptyMap()
        return runCatching {
            val obj = JSONObject(raw)
            buildMap { obj.keys().forEach { k -> put(k, obj.getString(k)) } }
        }.getOrDefault(emptyMap())
    }

    fun clearChannelCache() {
        prefs.edit().remove(KEY_CHANNEL_CACHE).remove(KEY_LOGO_CACHE).apply()
    }

    // ── Legacy channel-id migration ───────────────────────────────────────────

    /**
     * One-shot: moves locally-keyed data from the old channel-id scheme (a hash
     * of name+number) onto the portal's own ids.
     *
     * The backend tolerates a legacy id on lookup, but data keyed by id *here*
     * needs rewriting rather than tolerance: a stream override is found by
     * building a key from the channel's current uniqueId, so an override stored
     * under the old id would simply never be found again, and watch history
     * would stop matching the channel list.
     *
     * No-ops against a backend too old to send legacyId, and re-runs on a later
     * load in that case rather than burning the flag.
     */
    fun migrateLegacyChannelIds(channels: List<Channel>) {
        if (prefs.getBoolean(KEY_LEGACY_IDS_MIGRATED, false)) return

        val legacyToCurrent = channels.mapNotNull { ch ->
            val legacy = ch.legacyId
            if (legacy.isNullOrBlank() || legacy == ch.uniqueId) null else legacy to ch.uniqueId
        }.toMap()
        // Older backend (or a portal whose ids never changed) — nothing to do,
        // and nothing proven, so leave the flag unset and try again next load.
        if (legacyToCurrent.isEmpty()) return

        val editor = prefs.edit()

        for ((legacy, current) in legacyToCurrent) {
            val stored = prefs.getString("$KEY_OVERRIDE_PREFIX$legacy", null) ?: continue
            // Don't clobber an override already set against the new id.
            if (prefs.getString("$KEY_OVERRIDE_PREFIX$current", null) == null) {
                editor.putString("$KEY_OVERRIDE_PREFIX$current", stored)
            }
            editor.remove("$KEY_OVERRIDE_PREFIX$legacy")
        }

        val history = getWatchedChannels()
        val remapped = history.map { w ->
            legacyToCurrent[w.uniqueId]?.let { w.copy(uniqueId = it) } ?: w
        }
        if (remapped != history) editor.putString(KEY_WATCH_HISTORY, historyToJson(remapped))

        editor.putBoolean(KEY_LEGACY_IDS_MIGRATED, true)
        editor.apply()
    }

    // ── Per-channel stream URL overrides ─────────────────────────────────────

    fun getStreamOverride(uniqueId: String): String? =
        prefs.getString("$KEY_OVERRIDE_PREFIX$uniqueId", null)
            ?.takeIf { it.isNotBlank() }

    fun setStreamOverride(uniqueId: String, url: String?) {
        val editor = prefs.edit()
        if (url.isNullOrBlank()) editor.remove("$KEY_OVERRIDE_PREFIX$uniqueId")
        else editor.putString("$KEY_OVERRIDE_PREFIX$uniqueId", url.trim())
        editor.apply()
    }

    companion object {
        private const val KEY_SERVER_URL      = "server_url"
        private const val KEY_ACCESS_KEY      = "access_key"
        private const val KEY_SHARE_TOKEN     = "share_token"
        private const val KEY_VIEWER_ID       = "viewer_id"
        private const val KEY_ACCESS_REJECTED = "access_rejected_message"
        private const val KEY_CHANNELS_VIEWER = "channel_cache_viewer"
        private const val KEY_VOD_SORT        = "vod_sort"
        private const val KEY_VOD_TAB         = "vod_tab"
        private const val KEY_FAVORITES_OPEN  = "favorites_open"
        private const val KEY_RECORDINGS_EVERYONE = "recordings_everyone"
        private const val KEY_PUBLISHED_DOWNLOADS = "published_downloads"
        private const val KEY_PUBLISHED_RECORDINGS = "published_recordings"
        private const val KEY_RECORDING_POSITION_PREFIX = "recording_position_"
        private const val KEY_RECORDING_COPY_PREFIX = "recording_copy_"
        private const val KEY_REMINDERS = "guide_reminders"
        private const val KEY_SETTINGS_TAB = "settings_tab"
        private const val KEY_SUBTITLE_CHOICE = "subtitle_choice"
        private const val KEY_SUBTITLE_DELAY = "subtitle_delay"
        private const val KEY_TUNNELED_PLAYBACK = "tunneled_playback"
        private const val KEY_ACTIVE_PORTAL = "active_portal"
        private const val KEY_WATCH_HISTORY   = "watch_history"
        private const val KEY_OVERRIDE_PREFIX = "stream_override_"
        private const val KEY_CHANNEL_CACHE   = "channel_cache"
        private const val KEY_LOGO_CACHE      = "logo_cache"
        private const val MAX_HISTORY         = 10
        private const val KEY_LEGACY_IDS_MIGRATED = "legacy_channel_ids_migrated"
    }
}
