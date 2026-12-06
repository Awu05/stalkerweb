package com.stalkerweb.android.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.stalkerweb.android.data.api.ActivityResponse
import com.stalkerweb.android.data.api.HomeRowSetting
import com.stalkerweb.android.data.api.LogosInfo
import com.stalkerweb.android.data.api.Profile
import com.stalkerweb.android.data.api.ProfilesResponse
import com.stalkerweb.android.data.api.SettingsResponse
import com.stalkerweb.android.data.api.SettingsUpdate
import com.stalkerweb.android.data.api.StatusResponse
import com.stalkerweb.android.data.api.TmdbStatus
import com.stalkerweb.android.data.api.ViewerDetails
import com.stalkerweb.android.data.api.ViewerSummary
import com.stalkerweb.android.data.api.VodCacheStatus
import com.stalkerweb.android.data.api.toApiError
import com.stalkerweb.android.data.prefs.AppPrefs
import com.stalkerweb.android.data.repo.HomeRows
import com.stalkerweb.android.data.repo.ServerRepository
import com.stalkerweb.android.data.repo.SettingsRepository
import com.stalkerweb.android.data.repo.ViewerRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

val SETTINGS_TABS = listOf("viewers" to "Viewers", "connection" to "Connection", "links" to "Links", "playback" to "Playback", "logos" to "Logos", "activity" to "Activity", "app" to "App")

data class SettingsState(
    val tab: String = "viewers",
    val settings: SettingsResponse? = null,
    val viewers: List<ViewerSummary> = emptyList(),
    val genres: List<String> = emptyList(),          // every channel genre
    val movieCategories: List<String> = emptyList(),
    val seriesCategories: List<String> = emptyList(),
    val profiles: ProfilesResponse = ProfilesResponse(),
    val status: StatusResponse? = null,
    val logos: LogosInfo? = null,
    val stripWords: List<String> = emptyList(),
    val activity: ActivityResponse? = null,
    val activityError: String? = null,
    val vodCache: VodCacheStatus? = null,            // Movies & series (connection tab)
    val tmdb: TmdbStatus? = null,                    // Playback tab: the server's key status
    val tmdbError: String? = null,                   // ...or why it couldn't be asked
    val busy: Boolean = false,
)

/** The Settings tabs, as on the web (pages/SetupPage.jsx). */
class SettingsViewModel(
    private val settings: SettingsRepository,
    private val server: ServerRepository,
    val viewers: ViewerRepository,
    private val prefs: AppPrefs,
) : ViewModel() {
    private val _state = MutableStateFlow(SettingsState(tab = prefs.settingsTab))
    val state: StateFlow<SettingsState> = _state.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val messages: SharedFlow<String> = _messages.asSharedFlow()

    // Settings > Viewers > My VOD home: optimistic, saved on every change.
    private val _homeRows = MutableStateFlow<List<HomeRowSetting>>(emptyList())
    val homeRows: StateFlow<List<HomeRowSetting>> = _homeRows.asStateFlow()
    private var savedHomeRows: List<HomeRowSetting> = emptyList()
    private val homeRowsSaves = Mutex()
    private var homeRowsViewer: String? = null
    private var homeRowsVersion = 0
    private var savingHomeRows = false

    private class FilterSession(val target: FilterTarget, val edits: FilterEdits) {
        var lastSaved: ViewerDetails? = null
    }
    private var filterSession: FilterSession? = null
    private var filterSaveJob: Job? = null
    private val _filterDraft = MutableStateFlow<ViewerFilterDraft?>(null)
    internal val filterDraft: StateFlow<ViewerFilterDraft?> = _filterDraft.asStateFlow()

    init {
        load()
        viewModelScope.launch {
            viewers.current.collect {
                showHomeRows(it)
                syncFilterDraft(it)
            }
        }
    }

    fun setTab(tab: String) { prefs.settingsTab = tab; _state.value = _state.value.copy(tab = tab); load() }

    // Settings → Activity: refreshed every 5 s while the tab is on screen (and only then).
    private var activityJob: Job? = null
    fun watchActivity(on: Boolean) {
        activityJob?.cancel()
        if (!on) return
        activityJob = viewModelScope.launch {
            while (isActive) {
                try {
                    val a = settings.activity()
                    _state.value = _state.value.copy(activity = a, activityError = null)
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e   // the tab left the screen: not an error
                } catch (e: Exception) {
                    _state.value = _state.value.copy(activityError = e.toApiError().message ?: "Could not load the activity")
                }
                delay(5_000)
            }
        }
    }

    /** What the open tab needs. */
    fun load() {
        viewModelScope.launch {
            val s = _state.value
            runCatching {
                when (s.tab) {
                    // Each list on its own: with no portal connected the checklists fail, the viewers don't.
                    "viewers" -> {
                        _state.value = _state.value.copy(viewers = viewers.list())
                        val details = viewers.current.value ?: viewers.refresh()
                        showHomeRows(details)
                        runCatching { settings.allGenres().map { it.name }.distinct() }.onSuccess { _state.value = _state.value.copy(genres = it) }
                        runCatching { settings.portalCategories("vod") }.onSuccess { _state.value = _state.value.copy(movieCategories = it) }
                        runCatching { settings.portalCategories("series") }.onSuccess { _state.value = _state.value.copy(seriesCategories = it) }
                    }
                    "connection" -> {
                        watchVodCache()   // on its own: the card works with the portal asleep
                        _state.value = _state.value.copy(profiles = server.getProfiles(), status = server.testConnection(), settings = settings.settings())
                    }
                    "links" -> _state.value = _state.value.copy(settings = settings.settings())
                    "playback" -> {
                        _state.value = _state.value.copy(settings = settings.settings())
                        runCatching { settings.tmdbStatus() }
                            .onSuccess { _state.value = _state.value.copy(tmdb = it, tmdbError = null) }
                            .onFailure { _state.value = _state.value.copy(tmdb = null, tmdbError = it.toApiError().message ?: "Couldn't ask the server.") }
                    }
                    "logos" -> _state.value = _state.value.copy(logos = settings.logos(), stripWords = settings.stripWords())
                }
            }.onFailure { say(it) }
        }
    }

    private fun say(e: Throwable) { _messages.tryEmit(e.toApiError().message ?: "Something went wrong") }

    // ── Movies & series: the server's saved lists ────────────────────────────
    private var vodCacheJob: Job? = null

    /** Reads the status, and again every 2 s while a refresh runs (on this tab). */
    private fun watchVodCache() {
        vodCacheJob?.cancel()
        vodCacheJob = viewModelScope.launch {
            while (isActive) {
                val s = runCatching { settings.vodCache() }.getOrNull() ?: return@launch
                _state.value = _state.value.copy(vodCache = s)
                val busy = s.running || s.refreshing.channels || s.refreshing.categories > 0
                if (!busy || _state.value.tab != "connection") return@launch
                delay(2000)
            }
        }
    }

    fun refreshVodCache() = startVodCache { settings.refreshVodCache() }

    /** Retry failed: only the lists that failed, the rest left as they are. */
    fun retryVodCache() = startVodCache { settings.retryVodCache() }

    private fun startVodCache(call: suspend () -> VodCacheStatus) {
        viewModelScope.launch {
            runCatching { call() }
                .onSuccess { _state.value = _state.value.copy(vodCache = it); watchVodCache() }
                .onFailure(::say)
        }
    }

    private fun act(done: String? = null, call: suspend () -> Unit) {
        viewModelScope.launch {
            _state.value = _state.value.copy(busy = true)
            runCatching { call() }.onSuccess { done?.let(_messages::tryEmit); load() }.onFailure(::say)
            _state.value = _state.value.copy(busy = false)
        }
    }

    // Viewers
    fun rename(v: ViewerSummary, name: String) = act { settings.renameViewer(v.id, name); viewers.refresh() }
    fun recolor(v: ViewerSummary, color: String) = act { settings.recolorViewer(v.id, color); viewers.refresh() }
    fun addViewer(name: String) = act("Added $name") { settings.createViewer(name) }
    /** Deletes a viewer; [onOwnDeleted] when it was this device's (the picker asks again). */
    fun deleteViewer(v: ViewerSummary, onOwnDeleted: () -> Unit) = act("Deleted ${v.name}") {
        settings.deleteViewer(v.id)
        if (v.id == viewers.savedViewerId()) { viewers.forget(); onOwnDeleted() }
    }
    /** The viewer this device sends (null: none saved — the server then gives the Default, without its rights). */
    fun savedViewerId(): String? = viewers.savedViewerId()
    fun makeAdmin(v: ViewerSummary) = act("${v.name} is the admin now") { settings.makeAdmin(v.id); viewers.refresh() }
    private fun filterTarget(viewer: ViewerDetails? = viewers.current.value): FilterTarget? {
        val id = viewer?.id ?: return null
        val serverUrl = prefs.serverUrl ?: return null
        val selected = viewers.savedViewerId()
        if (selected != null && selected != id) return null
        return FilterTarget(serverUrl, selected, id)
    }

    private fun syncFilterDraft(viewer: ViewerDetails?) {
        val target = filterTarget(viewer)
        if (viewer == null || target == null) {
            if (viewer == null && filterSession?.target?.let(::isCurrentFilterTarget) == true) return
            filterSession = null
            _filterDraft.value = null
            return
        }
        val saved = ChannelFilterDraft(viewer)
        val session = filterSession?.takeIf { it.target == target } ?: FilterSession(target, FilterEdits(saved))
        filterSession = session
        session.edits.refresh(saved)
        showFilterDraft(session)
    }

    private fun showFilterDraft(session: FilterSession) {
        _filterDraft.value = ViewerFilterDraft(session.target, session.edits.draft)
    }

    private fun isCurrentFilterTarget(target: FilterTarget): Boolean =
        target.serverUrl == prefs.serverUrl && target.selectedViewerId == viewers.savedViewerId() &&
            (viewers.current.value?.id ?: target.viewerId) == target.viewerId

    internal fun setFilterVisibility(
        target: FilterTarget, vod: Boolean, show: Boolean, name: String? = null,
    ) {
        val snapshot = _state.value
        val categories = (snapshot.movieCategories + snapshot.seriesCategories).distinct()
        if (name != null && name !in (if (vod) categories else snapshot.genres)) return
        changeFilters(target) { it.changeVisibility(snapshot.genres, categories, vod, name, show) }
    }

    internal fun showFilterLanguage(target: FilterTarget, language: String) =
        changeFilters(target) { it.showLanguage(language) }

    internal fun setFilterAdult(target: FilterTarget, show: Boolean) =
        changeFilters(target) { it.copy(showAdult = show) }

    private fun changeFilters(target: FilterTarget, edit: (ChannelFilterDraft) -> ChannelFilterDraft) {
        val session = filterSession?.takeIf { it.target == target && isCurrentFilterTarget(target) } ?: return
        if (!session.edits.edit(edit)) return
        showFilterDraft(session)
        if (filterSaveJob?.isActive != true) filterSaveJob = viewModelScope.launch { saveFilterEdits() }
    }

    private suspend fun saveFilterEdits() {
        while (true) {
            val session = filterSession?.takeIf { isCurrentFilterTarget(it.target) } ?: return
            val update = session.edits.next()
            if (update == null) {
                val saved = session.lastSaved
                session.lastSaved = null
                if (saved != null) viewers.noteFilters(saved)
                return
            }
            val saved = try {
                settings.saveFilters(session.target.viewerId, update).also {
                    check(it.id == session.target.viewerId) { "The server returned a different viewer" }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                if (session === filterSession && isCurrentFilterTarget(session.target)) {
                    _messages.tryEmit("Could not save your channel filters: ${e.toApiError().message ?: "try again"}")
                }
                null
            }
            session.edits.finish(saved?.let(::ChannelFilterDraft))
            if (session !== filterSession || !isCurrentFilterTarget(session.target)) continue
            if (saved != null) session.lastSaved = saved
            showFilterDraft(session)
        }
    }

    // The viewer's player settings (the VOD player's gear has the same).
    fun setSkipMode(mode: String) = act("Saved") { viewers.savePlayerSettings(skipMode = mode) }
    fun setAudioLanguage(code: String) = act("Saved") { viewers.savePlayerSettings(audioLanguage = code) }
    fun setNextEpisodeDelay(secs: Int) = act("Saved") { viewers.savePlayerSettings(nextEpisodeDelay = secs) }

    // The viewer's VOD Home rows: optimistic, then saved; a failure puts them back.
    fun moveHomeRow(id: String, delta: Int) = changeHomeRows(HomeRows.moveRow(_homeRows.value, id, delta))
    fun toggleHomeRow(id: String) = changeHomeRows(HomeRows.toggleRow(_homeRows.value, id))

    private fun showHomeRows(details: ViewerDetails?) {
        val id = viewers.savedViewerId()
        if (details != null && details.id != id) return
        if (id != homeRowsViewer) {
            homeRowsViewer = id
            homeRowsVersion++
            savingHomeRows = false
            savedHomeRows = emptyList()
            _homeRows.value = emptyList()
        }
        if (details == null || savingHomeRows) return
        val order = HomeRows.completeOrder(details.homeRows)
        _homeRows.value = order
        savedHomeRows = order
    }

    private fun changeHomeRows(next: List<HomeRowSetting>) {
        val id = homeRowsViewer ?: return
        if (id != viewers.savedViewerId() || next == _homeRows.value) return
        val version = ++homeRowsVersion
        savingHomeRows = true
        _homeRows.value = next
        viewModelScope.launch {
            homeRowsSaves.withLock {
                if (homeRowsViewer != id || viewers.savedViewerId() != id) return@withLock
                try {
                    val saved = settings.saveHomeRows(id, next)
                    if (homeRowsViewer == id) savedHomeRows = HomeRows.completeOrder(saved.homeRows)
                    viewers.noteHomeRows(saved)
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (homeRowsViewer == id && homeRowsVersion == version) {
                        _homeRows.value = savedHomeRows
                        _messages.tryEmit("Could not save: ${e.toApiError().message ?: "try again"}")
                    }
                } finally {
                    if (homeRowsViewer == id && homeRowsVersion == version) savingHomeRows = false
                }
            }
        }
    }

    // Connection
    // A portal change reloads Channels, VOD and the Guide (as the Portal screen does on Back).
    fun connect(p: Profile) = act { val r = server.connectProfile(p); viewers.sectionsChanged(); if (!r.success) throw IllegalStateException(r.error ?: "Couldn't connect") }
    fun disconnect() = act("Disconnected") { server.disconnectPortal(); viewers.sectionsChanged() }
    fun reconnect() = act { val r = server.reconnectPortal(); viewers.sectionsChanged(); if (!r.success) throw IllegalStateException(r.error ?: "Couldn't reconnect") }
    fun saveProfile(p: Profile) = act("Saved") { if (p.id.isBlank()) settings.createProfile(p) else settings.updateProfile(p) }
    fun deleteProfile(p: Profile) = act("Deleted") { settings.deleteProfile(p.id) }

    // Playback
    fun savePlayback(update: SettingsUpdate) = act("Saved") {
        val before = _state.value.settings
        settings.save(update)
        // VOD or the Guide switched: the shell shows or hides its section.
        if (update.vodEnabled != before?.vodEnabled || update.epgEnabled != before?.epgEnabled) viewers.sectionsChanged()
    }

    /** The recordings card: the provider's stream limit and the padding (shared by every viewer). */
    fun saveRecordings(update: SettingsUpdate) = act("Saved — applies to recordings booked from now on.") { settings.save(update) }

    // Logos
    fun refreshLogos() = act("Logo database refreshed") { settings.refreshLogos() }
    fun addOverride(name: String, url: String) = act { settings.addOverride(name, url) }
    fun removeOverride(name: String) = act { settings.removeOverride(name) }
    fun addStripWord(w: String) = act { settings.addStripWord(w) }
    fun removeStripWord(w: String) = act { settings.removeStripWord(w) }
}
