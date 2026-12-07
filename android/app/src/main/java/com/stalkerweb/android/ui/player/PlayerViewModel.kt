package com.stalkerweb.android.ui.player

import com.stalkerweb.android.data.prefs.AppPrefs
import com.stalkerweb.android.data.repo.StatsRepository
import android.app.Application
import android.content.ComponentName
import android.os.SystemClock
import android.widget.Toast
import androidx.annotation.OptIn
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import com.stalkerweb.android.cast.CastManager
import com.stalkerweb.android.cast.castMediaOf
import com.stalkerweb.android.data.api.Channel
import com.stalkerweb.android.data.api.EpgEvent
import com.stalkerweb.android.data.api.NowNextEntry
import com.stalkerweb.android.data.repo.StallAction
import com.stalkerweb.android.data.repo.StallState
import com.stalkerweb.android.data.repo.isLiveMediaId
import com.stalkerweb.android.data.repo.jumpTarget
import com.stalkerweb.android.data.repo.liveMediaId
import com.stalkerweb.android.data.repo.playerList
import com.stalkerweb.android.data.repo.stallTick
import com.stalkerweb.android.data.repo.LiveRepository
import com.stalkerweb.android.data.repo.RecordingsRepository
import com.stalkerweb.android.data.repo.endForChoice
import com.stalkerweb.android.data.repo.recordingOn
import com.stalkerweb.android.data.api.ApiError
import com.stalkerweb.android.data.api.toApiError
import com.stalkerweb.android.service.PlaybackService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class PlayerUiState(
    val channels: List<Channel>        = emptyList(),
    val logoMap: Map<String, String>   = emptyMap(),
    val favoriteIds: Set<String>       = emptySet(),
    val activeChannelId: String        = "",
    val showChannelList: Boolean       = false,
    val selectedGenre: String?         = null,
    val sleepTimerEndsAt: Long?        = null,
    val overrideSheetChannel: Channel? = null,
    val isCasting: Boolean             = false,
    val loadingStream: Boolean         = true,
    val playbackError: String?         = null,
    // The list's search and Favorites toggle (the web's channel list).
    val query: String                  = "",
    val favoritesOnly: Boolean         = false,
    // The playing channel's guide (null while loading), and now/next for the list rows.
    val showGuide: Boolean             = true,
    val guide: List<EpgEvent>?         = null,
    val nowNext: Map<String, NowNextEntry> = emptyMap(),
    /** A channel number being typed on the remote. */
    val jumpDigits: String             = "",
    /** The recording being made on the channel playing: (channel, recording id) — Record stops it. */
    val recording: Pair<String, String>? = null,
    /** Recording now would go past the provider's stream limit: asked first. */
    val recordAsk: RecordAsk?          = null,
) {
    val genres: List<String>
        get() = channels.mapNotNull { it.genre }.filter { it.isNotBlank() }.distinct().sorted()

    val displayedChannels: List<Channel>
        get() = playerList(channels, query, favoritesOnly, selectedGenre, favoriteIds)
}

/** "Record anyway?": the server's words, and the recording to start if so. */
data class RecordAsk(val message: String, val channelId: String, val channelName: String, val programme: EpgEvent?, val choice: String)

@OptIn(UnstableApi::class)
class PlayerViewModel(
    application: Application,
    private val live: LiveRepository,
    /** The Stats panel's questions for the server. */
    val stats: StatsRepository,
    /** Record (the server records, so it goes on with the player closed). */
    private val recordings: RecordingsRepository,
    /** Tunneled playback, a setting of this device (the player's gear). */
    private val prefs: AppPrefs,
) : AndroidViewModel(application) {

    private val _tunneling = MutableStateFlow(prefs.tunneledPlayback)
    val tunneling: StateFlow<Boolean> = _tunneling.asStateFlow()

    /** PlaybackService sees the change and applies it to what's playing. */
    fun toggleTunneling() { val on = !_tunneling.value; prefs.tunneledPlayback = on; _tunneling.value = on }

    private val _state = MutableStateFlow(PlayerUiState())
    val state: StateFlow<PlayerUiState> = _state.asStateFlow()

    private val _player = MutableStateFlow<Player?>(null)
    val player: StateFlow<Player?> = _player.asStateFlow()

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var sleepTimerJob: Job? = null

    // ── Auto-reconnect ───────────────────────────────────────────────────────
    // Live stream tokens expire mid-playback: the CDN starts answering 403 and
    // the backend proxy reports that as 410. ExoPlayer gives up after its own
    // short retries and raises onPlayerError — without this, playback just
    // stopped. Reloading the channel goes back through /api/stream, which calls
    // create_link for a fresh token. Mirrors the web player's recoverStream():
    // exponential backoff, capped, reset once media plays again.
    private var reconnectAttempts = 0
    private var reconnectJob: Job? = null
    private var loadJob: Job? = null
    private var loadedNo: Int? = null
    private var watchdogJob: Job? = null
    private var guideJob: Job? = null
    private var nowNextJob: Job? = null
    private var jumpJob: Job? = null

    private val playerListener = object : Player.Listener {
        override fun onPlayerError(error: PlaybackException) {
            if (!playingActiveChannel()) return
            android.util.Log.w("PlayerViewModel", "playback error (${error.errorCodeName}) — reconnecting", error)
            scheduleReconnect(error.message ?: "Playback error")
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying && playingActiveChannel()) {
                resetReconnect()
                _state.value = _state.value.copy(loadingStream = false, playbackError = null)
            }
        }

        // A live pipe closing shows up as the end of the stream: a drop, not the end (as on the web).
        override fun onPlaybackStateChanged(playbackState: Int) {
            if (!playingActiveChannel()) return
            when (playbackState) {
                Player.STATE_READY -> _state.value = _state.value.copy(loadingStream = false, playbackError = null)
                Player.STATE_ENDED -> scheduleReconnect("The live stream ended")
            }
        }
    }

    /** The shared player is on one of this player's live channels (not VOD). */
    private fun playingLive(): Boolean = isLiveMediaId(_player.value?.currentMediaItem?.mediaId)

    private fun playingActiveChannel(): Boolean =
        onScreen && loadedNo == loadNo &&
            _player.value?.currentMediaItem?.mediaId == liveMediaId(_state.value.activeChannelId)

    private fun isCurrentLoad(channelId: String, load: Int): Boolean =
        onScreen && !_state.value.isCasting && channelId == _state.value.activeChannelId && load == loadNo

    private fun scheduleReconnect(message: String) {
        val channelId = _state.value.activeChannelId
        val load = loadNo
        if (!isCurrentLoad(channelId, load) || channelId.isEmpty() ||
            reconnectJob?.isActive == true || _state.value.playbackError != null
        ) return
        if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            android.util.Log.e("PlayerViewModel", "giving up after $reconnectAttempts reconnect attempts")
            _state.value = _state.value.copy(loadingStream = false, playbackError = message)
            return
        }
        reconnectAttempts++
        _state.value = _state.value.copy(loadingStream = true, playbackError = null)
        val backoffMs = minOf(1_500L shl (reconnectAttempts - 1), 15_000L)
        reconnectJob = viewModelScope.launch {
            delay(backoffMs)
            reconnectJob = null
            if (isCurrentLoad(channelId, load)) loadStream(channelId)
        }
    }

    private fun resetReconnect() {
        reconnectJob?.cancel()
        reconnectJob = null
        reconnectAttempts = 0
    }

    val castManager: CastManager? = runCatching { CastManager.get(application) }.getOrNull()?.takeIf { it.available }

    init {
        // While casting, the TV plays the channel and the phone doesn't (two
        // pulls of one channel can end each other's portal link); once it
        // ends, the phone plays it again.
        castManager?.let { cm ->
            viewModelScope.launch {
                var was = cm.isCasting.value
                cm.isCasting.collect { casting ->
                    _state.value = _state.value.copy(isCasting = casting)
                    if (casting && !was) {
                        invalidateLoad()
                        _state.value = _state.value.copy(loadingStream = false, playbackError = null)
                        _player.value?.takeIf { playingLive() }?.let { it.stop(); it.clearMediaItems() }
                    }
                    if (!casting && was) {
                        castOnTv?.let { id -> viewModelScope.launch { live.stopCast(id) } }
                        castOnTv = null
                        if (onScreen) _state.value.activeChannelId.takeIf { it.isNotEmpty() }?.let(::loadStream)
                    }
                    was = casting
                }
            }
        }
    }

    private var castSourceNo = 0
    // The channel the TV plays, so the server can let go of it when the TV
    // moves on: its FFmpeg holds the channel's one portal connection.
    private var castOnTv: String? = null

    /** What the Cast button sends for [channelId]: the channel as HLS, from the server. */
    private fun castChannel(channelId: String) {
        val cm = castManager ?: return
        val name = _state.value.channels.find { it.uniqueId == channelId }?.name
        castSourceNo = cm.setSource {
            val media = castMediaOf(live.castLink(channelId), name)
            castOnTv?.takeIf { it != channelId }?.let { old -> viewModelScope.launch { live.stopCast(old) } }
            castOnTv = channelId
            media
        }
    }

    fun init(channelId: String) {
        // Seed from the on-disk cache so channel navigation/metadata work instantly
        // while the network refresh runs below.
        val cached = live.getCachedChannels()
        _state.value = _state.value.copy(
            activeChannelId = channelId,
            channels        = if (cached.isNotEmpty()) cached else _state.value.channels,
            logoMap         = live.getCachedLogoMap().ifEmpty { _state.value.logoMap },
        )
        startWatchdog()
        loadGuide(channelId)
        watchRecording(channelId)

        resetReconnect()
        loadStream(channelId)

        viewModelScope.launch {
            runCatching {
                // coroutineScope keeps an `async` failure (e.g. a 503 when no
                // portal is connected) inside runCatching's reach — without it the
                // failure propagates to the parent job and crashes the app.
                coroutineScope {
                    val channels = async { live.getChannels() }
                    val logos    = async { live.getLogoMap() }
                    val favs     = async { live.getFavoriteIds() }
                    Triple(channels.await(), logos.await(), favs.await())
                }
            }.onSuccess { (channels, logos, favs) ->
                _state.value = _state.value.copy(
                    channels      = channels,
                    logoMap       = logos,
                    favoriteIds   = favs,
                )
            }
        }
    }

    private fun connectPlayer() {
        if (controllerFuture != null && _player.value == null) return
        releaseController()
        val context = getApplication<Application>()
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        controllerFuture = future
        future.addListener({
            if (controllerFuture !== future || !onScreen) return@addListener
            runCatching { future.get() }.onSuccess { controller ->
                controller.addListener(playerListener)
                _player.value = controller
                loadStream(_state.value.activeChannelId)
            }.onFailure { error ->
                releaseController()
                android.util.Log.e("PlayerViewModel", "MediaController connect failed", error)
                scheduleReconnect("Could not connect to the player")
            }
        }, ContextCompat.getMainExecutor(context))
    }

    private fun releaseController() {
        _player.value?.removeListener(playerListener)
        _player.value = null
        val future = controllerFuture
        controllerFuture = null
        future?.let(MediaController::releaseFuture)
    }

    private fun loadStream(channelId: String) {
        if (!onScreen || channelId.isEmpty() || channelId != _state.value.activeChannelId) return
        reconnectJob?.cancel()
        reconnectJob = null
        loadJob?.cancel()
        val load = ++loadNo
        castChannel(channelId)
        val casting = castManager?.isCasting?.value == true
        _state.value = _state.value.copy(loadingStream = !casting, playbackError = null)
        if (casting) return
        val p = _player.value as? MediaController
        if (p?.isConnected != true) {
            connectPlayer()
            return
        }
        val channel = _state.value.channels.find { it.uniqueId == channelId }
        // Resolve via the backend so we know the engine type (hls/mpegts/native)
        // and feed ExoPlayer the correct MIME — assuming HLS for everything breaks
        // the raw-MPEG-TS channels the backend now serves.
        loadJob = viewModelScope.launch {
            runCatching {
                val info = live.resolveStream(channelId)
                if (!isCurrentLoad(channelId, load) || _player.value !== p) return@launch
                val mime = when (info.type) {
                    "hls"    -> MimeTypes.APPLICATION_M3U8
                    "mpegts" -> MimeTypes.VIDEO_MP2T
                    else     -> null   // native / unknown → let ExoPlayer infer from the container
                }
                val builder = MediaItem.Builder()
                    .setUri(info.url)
                    .setMediaId(liveMediaId(channelId))
                    .setMediaMetadata(MediaMetadata.Builder().setTitle(channel?.name).build())
                if (mime != null) builder.setMimeType(mime)
                loadedNo = load
                p.setMediaItem(builder.build())
                p.prepare()
                p.playWhenReady = true
                if (channel != null) {
                    live.pushWatched(channel, _state.value.logoMap[channelId])
                }
            }.onFailure { e ->
                if (e is CancellationException) throw e
                if (!isCurrentLoad(channelId, load)) return@launch
                android.util.Log.e("PlayerViewModel", "loadStream failed: ${e.message}")
                if (_player.value === p && !p.isConnected) releaseController()
                scheduleReconnect(e.toApiError().message ?: "Could not load channel")
            }
        }
    }

    fun retryPlayback() {
        resetReconnect()
        loadStream(_state.value.activeChannelId)
    }

    /** @param keepList leave the channel list open (TV and tablets, where it sits beside the picture). */
    fun selectChannel(channelId: String, keepList: Boolean = false) {
        _state.value = _state.value.copy(
            activeChannelId = channelId,
            showChannelList = keepList && _state.value.showChannelList,
        )
        resetReconnect()   // a deliberate zap starts a fresh backoff sequence
        loadStream(channelId)
        loadGuide(channelId)
        watchRecording(channelId)
    }

    /** The player screen closed: stop watching over the shared player (VOD may use it next). */
    // Each visit to the player screen is numbered: opening a channel from a
    // reminder starts the new screen before the old one is gone, and the old
    // one's leave() mustn't stop the new one.
    private var visit = 0
    // Whether a player screen is open, and the number of the latest loadStream().
    private var onScreen = false
    private var loadNo = 0

    private fun invalidateLoad() {
        loadNo++
        loadJob?.cancel()
        resetReconnect()
    }

    /** The player screen opened: its number, for [leave]. */
    fun enter(): Int { onScreen = true; return ++visit }

    /**
     * The player screen [closed] went away. Unless another opened since: stop
     * watching over the shared player, and stop the live stream itself — this
     * view model lives as long as the app, so nothing else would, and it kept
     * playing behind the next screen. (A movie or episode playing now is the
     * VOD player's; casting carries on on the TV.)
     */
    fun leave(closed: Int) {
        if (closed != visit) return
        onScreen = false
        invalidateLoad()
        if (_player.value == null) releaseController()
        watchdogJob?.cancel()
        guideJob?.cancel()
        nowNextJob?.cancel()
        cancelDigits()
        // A recording goes on in the server; the next visit finds it again.
        recordingJob?.cancel()
        _state.value = _state.value.copy(recording = null, recordAsk = null)
        castManager?.clearSource(castSourceNo)   // what's on the TV carries on
        _player.value?.takeIf { playingLive() }?.let { p ->
            p.stop()
            p.clearMediaItems()
        }
    }

    // ── Record (the web's RecordButton) ──────────────────────────────────────

    /**
     * Records [channelId] from now: until [programme] ends, for a while, or
     * until stopped ([choice], RECORD_CHOICES). With the provider's streams in
     * use the server asks first ([RecordAsk]); [force] is the answer.
     */
    fun record(channelId: String, channelName: String, programme: EpgEvent?, choice: String, force: Boolean = false) {
        val title = programme?.title?.takeIf { it.isNotBlank() } ?: channelName
        viewModelScope.launch {
            val now = System.currentTimeMillis()
            runCatching { recordings.recordNow(channelId, channelName, title, endForChoice(choice, now, programme?.endTime?.times(1000)), force) }
                .onSuccess { r ->
                    recordingChanged++
                    _state.value = _state.value.copy(recording = channelId to r.id, recordAsk = null)
                    toast("Recording \"$title\" — it's on the Recordings screen")
                }
                .onFailure { e ->
                    val err = e.toApiError()
                    if (err is ApiError.TakesStream && !force) {
                        _state.value = _state.value.copy(recordAsk = RecordAsk(err.message ?: "Record anyway?", channelId, channelName, programme, choice))
                    } else {
                        _state.value = _state.value.copy(recordAsk = null)
                        toast(err.message ?: "Couldn't start recording")
                    }
                }
        }
    }

    private var recordingJob: Job? = null
    private var recordingChanged = 0   // bumped by Record and Stop here: a look sent before can't undo them

    /**
     * On [channelId] (a moment after: not for each one zapped past), and every
     * 30 s: the recording being made on it — a guide booking that started, one
     * begun elsewhere (the web, another device); ended, stopped or failed, the
     * button is Record again (the web's RecordButton).
     */
    private fun watchRecording(channelId: String) {
        recordingJob?.cancel()
        _state.value = _state.value.copy(recording = null)
        recordingJob = viewModelScope.launch {
            delay(1_000)
            while (isActive) {
                val n = recordingChanged
                // Not answering for a moment: asked again next time.
                val list = runCatching { recordings.list(background = true) }.getOrNull()
                if (list != null && n == recordingChanged && _state.value.activeChannelId == channelId) {
                    _state.value = _state.value.copy(recording = recordingOn(list, channelId)?.let { channelId to it })
                }
                delay(30_000)
            }
        }
    }

    /** "Record anyway?" answered yes. */
    fun confirmRecord() {
        val ask = _state.value.recordAsk ?: return
        _state.value = _state.value.copy(recordAsk = null)
        record(ask.channelId, ask.channelName, ask.programme, ask.choice, force = true)
    }

    fun dismissRecordAsk() { _state.value = _state.value.copy(recordAsk = null) }

    /** Stops the recording being made on the channel playing (what it has is kept). */
    fun stopRecording() {
        val id = _state.value.recording?.second ?: return
        viewModelScope.launch {
            runCatching { recordings.stop(id) }
                .onSuccess { recordingChanged++; _state.value = _state.value.copy(recording = null); toast("Recording stopped — what it has is kept") }
                .onFailure { toast(it.toApiError().message ?: "Couldn't stop it") }
        }
    }

    private fun toast(message: String) = Toast.makeText(getApplication(), message, Toast.LENGTH_SHORT).show()

    fun closeChannelList() { _state.value = _state.value.copy(showChannelList = false) }
    fun setQuery(q: String) { _state.value = _state.value.copy(query = q) }
    fun toggleFavoritesOnly() { _state.value = _state.value.copy(favoritesOnly = !_state.value.favoritesOnly) }
    fun toggleGuide() { _state.value = _state.value.copy(showGuide = !_state.value.showGuide) }

    /** The playing channel in or out of favorites (the heart in the controls). */
    fun toggleActiveFavorite() {
        val s = _state.value
        s.channels.find { it.uniqueId == s.activeChannelId }?.let(::toggleFavorite)
    }

    // ── The playing channel's guide: loaded on a channel change and every 10 minutes ──
    private fun loadGuide(channelId: String) {
        guideJob?.cancel()
        _state.value = _state.value.copy(guide = null)
        guideJob = viewModelScope.launch {
            // The first ask is the zap; the 10-minute refresh is a timer's (ApiClient.kt Background).
            var again = false
            while (isActive) {
                val events = runCatching { live.channelGuide(channelId, background = again) }.getOrDefault(emptyList())
                if (_state.value.activeChannelId == channelId) _state.value = _state.value.copy(guide = events)
                again = true
                delay(10 * 60_000L)
            }
        }
        // The list rows' "now" for every channel: on its own clock, not on each
        // zap (holding Down through 30 channels fetched the whole map 30 times).
        if (nowNextJob?.isActive != true) {
            nowNextJob = viewModelScope.launch {
                var again = false
                while (isActive) {
                    val nowNext = runCatching { live.getNowNext(background = again) }.getOrDefault(emptyMap())
                    if (nowNext.isNotEmpty()) _state.value = _state.value.copy(nowNext = nowNext)
                    again = true
                    delay(10 * 60_000L)
                }
            }
        }
    }

    // ── A channel number typed on the remote: tuned 1.2 s after the last digit ──
    fun typeDigit(d: Char) {
        val digits = (_state.value.jumpDigits + d).takeLast(4)
        _state.value = _state.value.copy(jumpDigits = digits)
        jumpJob?.cancel()
        jumpJob = viewModelScope.launch {
            delay(1_200)
            jumpTarget(_state.value.channels, digits)?.let { selectChannel(it.uniqueId) }
            _state.value = _state.value.copy(jumpDigits = "")
        }
    }

    fun cancelDigits() {
        jumpJob?.cancel()
        _state.value = _state.value.copy(jumpDigits = "")
    }

    // ── Stall watchdog and keepalive ──────────────────────────────────────────
    // A frozen live picture often raises no error at all: nudge it once, then
    // reconnect (the web's stall watchdog). And ping the server every 10
    // minutes while playing, as the web does.
    private fun startWatchdog() {
        if (watchdogJob?.isActive == true) return
        watchdogJob = viewModelScope.launch {
            var lastKeepalive = SystemClock.elapsedRealtime()
            var stall = StallState(0, lastKeepalive, nudged = false)
            var stallLoad = loadedNo
            while (isActive) {
                delay(2_000)
                val p = _player.value
                val now = SystemClock.elapsedRealtime()
                // Each load gets its own freeze timer: a channel switched to between
                // ticks mustn't inherit the last one's time without progress.
                if (stallLoad != loadedNo) {
                    stallLoad = loadedNo
                    stall = StallState(p?.currentPosition ?: 0, now, nudged = false)
                }
                val idle = p == null || _state.value.isCasting || !p.playWhenReady || !playingActiveChannel() ||
                    p.playbackState == Player.STATE_IDLE || reconnectJob?.isActive == true
                val canSeek = p?.isCurrentMediaItemSeekable == true && p.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                val (next, action) = stallTick(stall, now, p?.currentPosition ?: 0, p?.bufferedPosition ?: 0, idle, canSeek)
                stall = next
                when (action) {
                    is StallAction.Nudge -> p?.seekTo(action.toMs)
                    StallAction.Reconnect -> {
                        android.util.Log.w("PlayerViewModel", "picture frozen — reconnecting")
                        stall = StallState(0, now, nudged = false)
                        scheduleReconnect("The live stream froze")
                    }
                    null -> {}
                }
                if (!idle && p.isPlaying && now - lastKeepalive >= 10 * 60_000L) {
                    lastKeepalive = now
                    launch { live.keepalive() }
                }
            }
        }
    }

    fun toggleChannelList() {
        _state.value = _state.value.copy(showChannelList = !_state.value.showChannelList)
    }

    fun setGenre(genre: String?) {
        _state.value = _state.value.copy(selectedGenre = genre)
    }

    fun toggleFavorite(channel: Channel) {
        val id    = channel.uniqueId
        val isFav = id in _state.value.favoriteIds
        _state.value = _state.value.copy(
            favoriteIds = if (isFav) _state.value.favoriteIds - id
                          else _state.value.favoriteIds + id,
        )
        viewModelScope.launch {
            runCatching {
                if (isFav) live.removeFavorite(id) else live.addFavorite(id)
            }.onSuccess {
                Toast.makeText(getApplication(), if (isFav) "Removed ${channel.name} from favorites" else "Added ${channel.name} to favorites", Toast.LENGTH_SHORT).show()
            }.onFailure {
                _state.value = _state.value.copy(
                    favoriteIds = if (isFav) _state.value.favoriteIds + id
                                  else _state.value.favoriteIds - id,
                )
            }
        }
    }

    // Cycle over the full channel list, not `displayedChannels` — that's
    // pre-filtered to a single genre for the portrait genre-tab UI, so the
    // active channel is often just not in it, silently no-opping up/down.
    fun previousChannel(): Boolean {
        val channels = _state.value.channels
        val idx = channels.indexOfFirst { it.uniqueId == _state.value.activeChannelId }
        if (idx > 0) { selectChannel(channels[idx - 1].uniqueId); return true }
        return false
    }

    fun nextChannel(): Boolean {
        val channels = _state.value.channels
        val idx = channels.indexOfFirst { it.uniqueId == _state.value.activeChannelId }
        if (idx >= 0 && idx < channels.size - 1) { selectChannel(channels[idx + 1].uniqueId); return true }
        return false
    }

    // ── Sleep timer ───────────────────────────────────────────────────────────

    fun setSleepTimer(minutes: Int) {
        sleepTimerJob?.cancel()
        val endsAt = System.currentTimeMillis() + minutes * 60_000L
        _state.value = _state.value.copy(sleepTimerEndsAt = endsAt)
        sleepTimerJob = viewModelScope.launch {
            delay(minutes * 60_000L)
            _player.value?.pause()
            _state.value = _state.value.copy(sleepTimerEndsAt = null)
        }
    }

    fun cancelSleepTimer() {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        _state.value = _state.value.copy(sleepTimerEndsAt = null)
    }

    // ── Stream URL override sheet ─────────────────────────────────────────────

    fun showOverrideSheet(channel: Channel) {
        _state.value = _state.value.copy(overrideSheetChannel = channel)
    }

    fun dismissOverrideSheet() {
        _state.value = _state.value.copy(overrideSheetChannel = null)
    }

    fun saveStreamOverride(channelId: String, url: String?) {
        live.setStreamOverride(channelId, url)
        _state.value = _state.value.copy(overrideSheetChannel = null)
        // Reload stream with new URL if it's the active channel
        if (channelId == _state.value.activeChannelId) retryPlayback()
    }

    fun getStreamOverride(channelId: String): String? = live.getStreamOverride(channelId)

    fun getDefaultStreamUrl(channelId: String): String = live.defaultStreamUrl(channelId)

    private companion object {
        const val MAX_RECONNECT_ATTEMPTS = 8
    }

    override fun onCleared() {
        sleepTimerJob?.cancel()
        onScreen = false
        invalidateLoad()
        watchdogJob?.cancel()
        guideJob?.cancel()
        jumpJob?.cancel()
        castManager?.clearSource(castSourceNo)
        releaseController()
        super.onCleared()
    }
}
