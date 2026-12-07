package com.stalkerweb.android.ui.player

import com.stalkerweb.android.data.repo.TUNNELING_NOTE
import com.stalkerweb.android.ui.components.PlayerBufferBar
import com.stalkerweb.android.ui.components.TipIconButton
import com.stalkerweb.android.ui.components.rememberTvTyping
import com.stalkerweb.android.ui.components.tvKeyboardOptions
import com.stalkerweb.android.ui.theme.SwColors

import com.stalkerweb.android.data.repo.StatsRepository
import com.stalkerweb.android.ui.components.StatsButton
import com.stalkerweb.android.ui.components.StreamStatsOverlay
import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.text.format.DateFormat
import android.view.KeyEvent as AndroidKeyEvent
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.stalkerweb.android.ui.components.CastButton
import androidx.compose.material.icons.filled.CastConnected
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import com.stalkerweb.android.data.api.Channel
import com.stalkerweb.android.data.api.EpgEvent
import com.stalkerweb.android.data.api.NowNextEntry
import com.stalkerweb.android.data.repo.RECORD_CHOICES
import com.stalkerweb.android.data.repo.RecordChoice
import com.stalkerweb.android.data.repo.recordChoices
import com.stalkerweb.android.data.repo.nowPlaying
import com.stalkerweb.android.data.repo.eventAt
import com.stalkerweb.android.data.repo.progressAt
import com.stalkerweb.android.data.repo.progressOf
import com.stalkerweb.android.ui.utils.LiveFocus
import com.stalkerweb.android.ui.utils.LiveKey
import com.stalkerweb.android.ui.utils.RemoteKeys
import com.stalkerweb.android.ui.utils.UsedKeys
import com.stalkerweb.android.ui.utils.liveAnywhereKey
import com.stalkerweb.android.ui.utils.livePictureKey
import com.stalkerweb.android.ui.utils.rememberIsTV
import kotlinx.coroutines.delay
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/** One audio or subtitle track the stream offers. */
private data class TrackOption(val label: String, val group: Tracks.Group, val index: Int, val selected: Boolean)

@OptIn(UnstableApi::class)
private fun trackOptions(tracks: Tracks, type: Int): List<TrackOption> =
    tracks.groups.filter { it.type == type && it.isSupported }.flatMap { g ->
        (0 until g.length).filter { g.isTrackSupported(it) }.map { i ->
            val f = g.getTrackFormat(i)
            val lang = f.language?.takeIf { it.isNotBlank() && it != C.LANGUAGE_UNDETERMINED }
                ?.let { Locale.forLanguageTag(it).displayLanguage.ifBlank { it } }
            TrackOption(f.label?.takeIf { it.isNotBlank() } ?: lang ?: "Track ${i + 1}", g, i, g.isTrackSelected(i))
        }
    }

/** The live player's state the controls need, gathered in one place. */
private class LiveControls(
    val state: PlayerUiState,
    val player: Player?,
    val displayName: String,
    val activeId: String,
    val isPlaying: Boolean,
    val isBuffering: Boolean,
    val castingTo: String? = null,   // the TV it plays on, while casting
    val playerError: String?,
    val showControls: Boolean,
    val nowSecs: Long,
    val audio: List<TrackOption>,
    val subtitles: List<TrackOption>,
    val isTV: Boolean,
    val statsOpen: Boolean = false,   // the Stats panel over the video
    val stats: StatsRepository? = null,
    val recordingHere: Boolean = false,   // this player is recording the channel playing (Record stops it)
    val recordWhat: String = "",          // what Record would record: the programme on now, or the channel
    val recordChoices: List<RecordChoice> = RECORD_CHOICES,   // its lengths — no "until the programme ends" without a guide end
    val tunneling: Boolean = false,        // tunneled playback (the gear), a setting of this device
)

/** What the controls can do. */
private class LiveActions(
    val onBack: () -> Unit,
    val onToggleControls: () -> Unit,
    val onShowControls: () -> Unit,
    val onTogglePlayPause: () -> Unit,
    val onRetry: () -> Unit,
    val onSleepTimer: () -> Unit,
    val onToggleChannelList: () -> Unit,
    val onCloseChannelList: () -> Unit,
    val onSelectChannel: (Channel) -> Unit,
    val onLongClickChannel: (Channel) -> Unit,
    val onToggleFavorite: (Channel) -> Unit,
    val onToggleActiveFavorite: () -> Unit,
    val onToggleGuide: () -> Unit,
    val onQuery: (String) -> Unit,
    val onToggleFavoritesOnly: () -> Unit,
    val onSelectGenre: (String?) -> Unit,
    val onPreviousChannel: () -> Unit,
    val onNextChannel: () -> Unit,
    val onDigit: (Char) -> Unit,
    val onPickTrack: (TrackOption) -> Unit,
    val onSubtitlesOff: () -> Unit,
    val onExitFullscreen: () -> Unit,
    val onToggleStats: () -> Unit,
    val onGoFullscreen: () -> Unit,
    val onHideControls: () -> Unit,
    val onRecord: (String) -> Unit,       // a length from RECORD_CHOICES
    val onStopRecording: () -> Unit,
    val onToggleTunneling: () -> Unit,
)

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(
    channelId: String,
    channelName: String,
    viewModel: PlayerViewModel,
    isInPipMode: Boolean = false,
    onSetPipEnabled: (Boolean) -> Unit = {},
    onBack: () -> Unit,
) {
    val context       = LocalContext.current
    val activity      = context as? Activity
    val configuration = LocalConfiguration.current
    val isLandscape   = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    val isTV          = rememberIsTV()
    // TV and tablets: the list sits beside the picture and stays open while you choose.
    // (The narrow side, so a phone turned sideways — often 900dp wide — isn't one.)
    val wide          = isTV || configuration.smallestScreenWidthDp >= 600
    val state         by viewModel.state.collectAsStateWithLifecycle()
    val player        by viewModel.player.collectAsStateWithLifecycle()
    val tunneling     by viewModel.tunneling.collectAsStateWithLifecycle()
    val castDevice    = viewModel.castManager?.deviceName?.collectAsStateWithLifecycle()?.value
    LaunchedEffect(viewModel.castManager) {
        val cm = viewModel.castManager ?: return@LaunchedEffect
        cm.error.collect { msg -> if (msg != null) { android.widget.Toast.makeText(context, msg, android.widget.Toast.LENGTH_LONG).show(); cm.clearError() } }
    }

    var showControls by remember { mutableStateOf(true) }
    var isPlaying    by remember { mutableStateOf(false) }
    var isBuffering  by remember { mutableStateOf(true) }
    var showSleepTimer by remember { mutableStateOf(false) }
    var tracks       by remember { mutableStateOf(Tracks.EMPTY) }

    val activeId = state.activeChannelId.ifBlank { channelId }

    // "Now" for the guide's progress and the list's now/next, every 15 s (as on the web).
    var nowSecs by remember { mutableLongStateOf(System.currentTimeMillis() / 1000) }
    LaunchedEffect(Unit) { while (true) { delay(15_000); nowSecs = System.currentTimeMillis() / 1000 } }

    // Playback errors are retried by the view model (tied to the load that
    // failed); the screen only shows its loading and error state.
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) { isPlaying = playing }
            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING ||
                              playbackState == Player.STATE_IDLE
            }
            override fun onTracksChanged(newTracks: Tracks) { tracks = newTracks }
        }
        player?.addListener(listener)
        player?.let { tracks = it.currentTracks }
        onDispose { player?.removeListener(listener) }
    }

    DisposableEffect(Unit) {
        val visit = viewModel.enter()
        viewModel.init(channelId)
        // PIP is a touch/phone convenience (shrink to a floating window while
        // multitasking) — meaningless on a TV where there's no home-screen
        // multitasking gesture to trigger it usefully, and it just gets in the way.
        if (!isTV) onSetPipEnabled(true)
        onDispose {
            viewModel.leave(visit)
            onSetPipEnabled(false)
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    // Keep the screen awake while video is actually playing so Android's display
    // timeout doesn't sleep the device mid-stream. The flag is cleared on pause and
    // when leaving the player, so normal idle timeout resumes.
    DisposableEffect(activity, isPlaying) {
        val window = activity?.window
        if (isPlaying) window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }

    // Back: first a number being typed, then the list, then out of the player.
    // (The list is only on screen in landscape and on TV; portrait shows its own.)
    BackHandler(enabled = state.jumpDigits.isNotEmpty() || (state.showChannelList && (isLandscape || isTV))) {
        if (state.jumpDigits.isNotEmpty()) viewModel.cancelDigits() else viewModel.closeChannelList()
    }

    val displayName = state.channels.find { it.uniqueId == activeId }?.name ?: channelName

    // Sleep timer dialog
    if (showSleepTimer) {
        SleepTimerDialog(
            currentEndsAt = state.sleepTimerEndsAt,
            onSet         = { viewModel.setSleepTimer(it) },
            onCancel      = { viewModel.cancelSleepTimer() },
            onDismiss     = { showSleepTimer = false },
        )
    }

    // Stream override sheet
    state.overrideSheetChannel?.let { ch ->
        StreamOverrideSheet(
            channel         = ch,
            currentOverride = viewModel.getStreamOverride(ch.uniqueId),
            defaultUrl      = viewModel.getDefaultStreamUrl(ch.uniqueId),
            onSave          = { url -> viewModel.saveStreamOverride(ch.uniqueId, url) },
            onDismiss       = { viewModel.dismissOverrideSheet() },
        )
    }

    // Record anyway? (the provider's stream limit in use) — asked before recording.
    state.recordAsk?.let { ask -> RecordAskDialog(ask.message, onYes = viewModel::confirmRecord, onNo = viewModel::dismissRecordAsk) }
    // What Record records: the channel playing, from now; the programme on now gives the title and the end.
    val programmeNow = state.guide?.let { eventAt(it, nowSecs) }

    // Above the Picture-in-Picture return, so a trip there keeps it open.
    var statsOpen by remember { mutableStateOf(false) }
    if (isInPipMode) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            ExoPlayerSurface(player = player, modifier = Modifier.fillMaxSize())
        }
        return
    }

    val controls = LiveControls(
        state = state, player = player, displayName = displayName, activeId = activeId,
        castingTo = if (state.isCasting) castDevice ?: "TV" else null,
        isPlaying = isPlaying, isBuffering = isBuffering || state.loadingStream,
        playerError = state.playbackError, showControls = showControls,
        nowSecs = nowSecs, audio = trackOptions(tracks, C.TRACK_TYPE_AUDIO), subtitles = trackOptions(tracks, C.TRACK_TYPE_TEXT),
        isTV = isTV, statsOpen = statsOpen, stats = viewModel.stats,
        recordingHere = state.recording?.first == activeId,
        recordWhat = programmeNow?.title?.takeIf { it.isNotBlank() }?.let { "\"$it\"" } ?: displayName,
        recordChoices = recordChoices(programmeNow?.endTime?.times(1000), nowSecs * 1000),
        tunneling = tunneling,
    )
    val actions = LiveActions(
        onBack                 = onBack,
        onToggleControls       = { showControls = !showControls },
        onShowControls         = { showControls = true },
        onHideControls         = { showControls = false },
        onTogglePlayPause      = { if (isPlaying) player?.pause() else player?.play() },
        onRetry                = viewModel::retryPlayback,
        onSleepTimer           = { showSleepTimer = true },
        onToggleChannelList    = { viewModel.toggleChannelList(); showControls = true },
        onCloseChannelList     = viewModel::closeChannelList,
        onSelectChannel        = { viewModel.selectChannel(it.uniqueId, keepList = wide) },
        onLongClickChannel     = { viewModel.showOverrideSheet(it) },
        onToggleFavorite       = { viewModel.toggleFavorite(it) },
        onToggleActiveFavorite = viewModel::toggleActiveFavorite,
        onToggleGuide          = viewModel::toggleGuide,
        onQuery                = viewModel::setQuery,
        onToggleFavoritesOnly  = viewModel::toggleFavoritesOnly,
        onSelectGenre          = viewModel::setGenre,
        onPreviousChannel      = { viewModel.previousChannel() },
        onNextChannel          = { viewModel.nextChannel() },
        onDigit                = viewModel::typeDigit,
        onPickTrack            = { opt ->
            player?.let { p ->
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
                    .setTrackTypeDisabled(opt.group.type, false)
                    .setOverrideForType(TrackSelectionOverride(opt.group.mediaTrackGroup, opt.index))
                    .build()
            }
        },
        onSubtitlesOff         = {
            player?.let { p ->
                p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
            }
        },
        onExitFullscreen       = { if (!isTV) activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT },
        onToggleStats          = { statsOpen = !statsOpen },
        onGoFullscreen         = { activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE },
        onRecord               = { choice -> viewModel.record(activeId, displayName, programmeNow, choice) },
        onStopRecording        = viewModel::stopRecording,
        onToggleTunneling      = viewModel::toggleTunneling,
    )

    if (isLandscape || isTV) LandscapePlayer(controls, actions, viewModel.castManager)
    else PortraitPlayer(controls, actions, viewModel.castManager)
}

// ── Landscape / fullscreen layout ─────────────────────────────────────────────

@OptIn(UnstableApi::class)
@Composable
private fun LandscapePlayer(c: LiveControls, a: LiveActions, castManager: com.stalkerweb.android.cast.CastManager?) {
    val s = c.state
    val playerFocusRequester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        try { playerFocusRequester.requestFocus() } catch (_: Exception) {}
    }
    // Back on the picture when the list closes (TV: focus was in the list).
    LaunchedEffect(s.showChannelList) {
        if (!s.showChannelList) runCatching { playerFocusRequester.requestFocus() }
    }
    val isFav = c.activeId in s.favoriteIds

    // Where the remote's focus is (ui/utils/LiveKeys): on the picture, on
    // something over it (a control, Retry), in the channel list — or nowhere,
    // when its button went away (Subtitles with the old stream, Retry at play).
    var onPicture by remember { mutableStateOf(false) }
    var inPicture by remember { mutableStateOf(false) }   // the picture or anything over it
    var inList by remember { mutableStateOf(false) }
    fun focusNow() = when {
        onPicture -> LiveFocus.Picture
        inList    -> LiveFocus.List
        inPicture -> LiveFocus.Control
        else      -> LiveFocus.Nothing
    }
    val focus = focusNow()
    // Nothing in focus on a TV: the remote back on the picture — or no key
    // would reach it. Not while a menu or a dialog has the window.
    val windowFocused = LocalWindowInfo.current.isWindowFocused
    if (c.isTV) {
        LaunchedEffect(focus == LiveFocus.Nothing, windowFocused) {
            if (focus == LiveFocus.Nothing && windowFocused) {
                withFrameNanos { }
                runCatching { playerFocusRequester.requestFocus() }
            }
        }
    }

    val playPauseFocus = remember { FocusRequester() }
    var focusControls by remember { mutableStateOf(false) }
    // OK on the picture: the controls come up with Play/Pause in focus, once they're on screen.
    LaunchedEffect(focusControls, c.showControls) {
        if (focusControls && c.showControls) {
            withFrameNanos { }
            runCatching { playPauseFocus.requestFocus() }
            focusControls = false
        }
    }
    // The controls gone (timed out, Back): the remote back on the picture, and
    // no Play/Pause focus left waiting for the next time they come up.
    LaunchedEffect(c.showControls) {
        if (!c.showControls) {
            focusControls = false
            if (!s.showChannelList) runCatching { playerFocusRequester.requestFocus() }
        }
    }
    val onControl = c.showControls && focus == LiveFocus.Control && !s.showChannelList
    // The controls hide after 3 s of playing — but not while the channel list is
    // open (it covers their List button, and nothing else would close it), nor
    // while the remote is on one of them.
    val hideControls by rememberUpdatedState(a.onHideControls)
    LaunchedEffect(c.showControls, c.isPlaying, s.showChannelList, onControl) {
        if (c.showControls && c.isPlaying && !s.showChannelList && !onControl) {
            delay(3_000)
            hideControls()
        }
    }
    // Back on a control: the controls go, the remote is on the picture again.
    BackHandler(enabled = onControl) { a.onHideControls() }

    val listLeftEdge = remember { ListLeftEdge() }
    val usedKeys = remember { UsedKeys() }
    // A remote key, as LiveKeys reads it, done. True: the player used it.
    fun act(key: LiveKey): Boolean {
        when (key) {
            LiveKey.PlayPause       -> a.onTogglePlayPause()
            LiveKey.Play            -> c.player?.play()
            LiveKey.Pause           -> c.player?.pause()
            LiveKey.PreviousChannel -> a.onPreviousChannel()
            LiveKey.NextChannel     -> a.onNextChannel()
            is LiveKey.Digit        -> a.onDigit(key.digit)
            LiveKey.OpenControls    -> focusControls = true
            LiveKey.OpenList        -> a.onToggleChannelList()
            LiveKey.CloseList       -> a.onCloseChannelList()
            LiveKey.Guide           -> a.onToggleGuide()
            LiveKey.Stats           -> a.onToggleStats()
            LiveKey.FocusPicture    -> runCatching { playerFocusRequester.requestFocus() }
            LiveKey.Ignore          -> {}
            LiveKey.Pass            -> return false
        }
        return true
    }
    // On a TV, the keys that work wherever the focus is (RemoteKeys, before any
    // button sees them): play/pause, CH+/CH−, the numbers, Guide/Info, ≡ — and,
    // with nothing in focus, the D-pad and OK back to the picture. A key the
    // player used keeps its repeats and its release, here or on the picture: a
    // held OK brings the controls up, and the rest of it mustn't press Play/Pause.
    val onRemoteKey by rememberUpdatedState { e: AndroidKeyEvent ->
        val down = e.action == AndroidKeyEvent.ACTION_DOWN
        if (usedKeys.swallow(e.keyCode, down, e.repeatCount)) return@rememberUpdatedState true
        if (!down) return@rememberUpdatedState false
        val key = liveAnywhereKey(e.keyCode, focusNow(), s.showChannelList)
        if (key == LiveKey.Pass) return@rememberUpdatedState false
        a.onShowControls()
        act(key)
        usedKeys.use(e.keyCode)
        true
    }
    if (c.isTV) {
        DisposableEffect(Unit) {
            val handler: (AndroidKeyEvent) -> Boolean = { onRemoteKey(it) }
            RemoteKeys.handler = handler
            onDispose { if (RemoteKeys.handler === handler) RemoteKeys.handler = null }
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .focusRequester(playerFocusRequester)
            .onFocusChanged { onPicture = it.isFocused; inPicture = it.hasFocus }
            .focusable()
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                a.onShowControls()
                val code = event.nativeKeyEvent.keyCode
                val now = focusNow()
                // On a TV the keys that work anywhere were RemoteKeys' already; here
                // they're for a phone's keyboard. Then the picture's own D-pad and OK.
                val key = liveAnywhereKey(code, now, s.showChannelList).takeIf { it != LiveKey.Pass }
                    ?: livePictureKey(code, now, s.showChannelList,
                        canMoveLeft = now == LiveFocus.Control || (now == LiveFocus.List && !listLeftEdge.focused))
                act(key).also { if (it) usedKeys.use(code) }
            }
            .clickable(
                indication        = null,
                interactionSource = remember { MutableInteractionSource() },
            ) { a.onToggleControls() }
    ) {
        ExoPlayerSurface(player = c.player, modifier = Modifier.fillMaxSize())

        PlaybackOverlay(isBuffering = c.isBuffering, playerError = c.playerError, onRetry = a.onRetry, castingTo = c.castingTo)

        JumpBubble(s.jumpDigits, Modifier.align(Alignment.TopCenter).padding(top = 72.dp))

        if (c.statsOpen && c.castingTo == null && c.stats != null) {
            StreamStatsOverlay(c.stats, "live", c.activeId.ifEmpty { null }, Modifier.align(Alignment.TopStart).statusBarsPadding().padding(start = 12.dp, top = 64.dp, bottom = 12.dp))
        }

        // Top bar
        AnimatedVisibility(
            visible  = c.showControls,
            enter    = fadeIn() + slideInVertically { -it },
            exit     = fadeOut() + slideOutVertically { -it },
            modifier = Modifier.align(Alignment.TopStart),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.55f))
                    .statusBarsPadding()
                    .padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TipIconButton(label = "Back", onClick = a.onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White)
                }
                Text(
                    text     = c.displayName,
                    style    = MaterialTheme.typography.titleMedium,
                    color    = Color.White,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                SleepTimerChip(s.sleepTimerEndsAt)
                LiveBadge()
                Spacer(Modifier.width(4.dp))
                StatsButton(c.statsOpen, a.onToggleStats)
                PlayerSettingsButton(c.tunneling, a.onToggleTunneling)
                TipIconButton(label = "Sleep timer", onClick = a.onSleepTimer) {
                    Icon(Icons.Default.Bedtime, "Sleep timer", tint = if (s.sleepTimerEndsAt != null) MaterialTheme.colorScheme.primary else Color.White)
                }
                if (!c.isTV && castManager != null) {
                    CastButton(castManager)
                }
                TipIconButton(label = "Channel list", onClick = a.onToggleChannelList) {
                    Icon(Icons.AutoMirrored.Filled.List, "Channel list", tint = Color.White)
                }
            }
        }

        // Bottom: the playing channel's guide, then the controls
        AnimatedVisibility(
            visible  = c.showControls,
            enter    = fadeIn() + slideInVertically { it },
            exit     = fadeOut() + slideOutVertically { it },
            modifier = Modifier.align(Alignment.BottomStart),
        ) {
            Column(Modifier.fillMaxWidth()) {
                // Casting: the local player is idle, so its buffer means nothing.
                if (c.castingTo == null) PlayerBufferBar(c.player, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp))
                if (s.showGuide) NowPlayingGuide(s.guide, c.nowSecs, dark = true, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color.Black.copy(alpha = 0.55f))
                        .navigationBarsPadding()
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TipIconButton(label = "Play/Pause", onClick = a.onTogglePlayPause, modifier = Modifier.focusRequester(playPauseFocus)) {
                        Icon(
                            if (c.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            "Play/Pause", tint = Color.White,
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    TrackButtons(c.audio, c.subtitles, a)
                    RecordButton(c.recordingHere, c.recordWhat, c.recordChoices, Color.White, a.onRecord, a.onStopRecording)
                    TipIconButton(label = if (isFav) "Remove from favorites" else "Add to favorites", onClick = a.onToggleActiveFavorite) {
                        Icon(
                            if (isFav) Icons.Default.Favorite else Icons.Default.FavoriteBorder,
                            if (isFav) "Remove from favorites" else "Add to favorites",
                            tint = if (isFav) MaterialTheme.colorScheme.error else Color.White,
                        )
                    }
                    TipIconButton(label = if (s.showGuide) "Hide programme guide" else "Show programme guide", onClick = a.onToggleGuide) {
                        Icon(Icons.Default.Info, if (s.showGuide) "Hide programme guide" else "Show programme guide",
                            tint = if (s.showGuide) MaterialTheme.colorScheme.primary else Color.White)
                    }
                    if (!c.isTV) {
                        TipIconButton(label = "Exit fullscreen", onClick = a.onExitFullscreen) {
                            Icon(Icons.Default.FullscreenExit, "Exit fullscreen", tint = Color.White)
                        }
                    }
                }
            }
        }

        // With the list open, a tap on the picture closes it (as on the web).
        if (s.showChannelList) {
            Box(
                Modifier.fillMaxSize().clickable(
                    indication        = null,
                    interactionSource = remember { MutableInteractionSource() },
                ) { a.onCloseChannelList() },
            )
        }

        // Channel list panel slides from right
        AnimatedVisibility(
            visible  = s.showChannelList,
            enter    = slideInHorizontally { it },
            exit     = slideOutHorizontally { it },
            modifier = Modifier.align(Alignment.CenterEnd).onFocusChanged { inList = it.hasFocus },
        ) {
            ChannelListPanel(c, a, dark = true, onClose = a.onCloseChannelList, leftEdge = listLeftEdge)
        }
    }
}

// ── Portrait / YouTube-style layout ──────────────────────────────────────────

@OptIn(UnstableApi::class)
@Composable
private fun PortraitPlayer(c: LiveControls, a: LiveActions, castManager: com.stalkerweb.android.cast.CastManager?) {
    val s = c.state
    val isFav = c.activeId in s.favoriteIds
    Column(
        Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .background(MaterialTheme.colorScheme.background)
    ) {
        // 16:9 video box
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .background(Color.Black)
                .clickable(
                    indication        = null,
                    interactionSource = remember { MutableInteractionSource() },
                ) { a.onToggleControls() }
        ) {
            ExoPlayerSurface(player = c.player, modifier = Modifier.fillMaxSize())

            PlaybackOverlay(isBuffering = c.isBuffering, playerError = c.playerError, onRetry = a.onRetry, castingTo = c.castingTo)

            // Clear of the back button, and as tall as the small portrait picture allows (it scrolls).
            if (c.statsOpen && c.castingTo == null && c.stats != null) {
                StreamStatsOverlay(c.stats, "live", c.activeId.ifEmpty { null }, Modifier.align(Alignment.TopStart).padding(start = 56.dp, top = 8.dp, bottom = 8.dp))
            }

            if (c.showControls) {
                Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.35f))) {
                    TipIconButton(label = "Back", onClick  = a.onBack,
                        modifier = Modifier.align(Alignment.TopStart).padding(4.dp),) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White)
                    }
                    Row(
                        modifier = Modifier.align(Alignment.TopEnd).padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(0.dp),
                    ) {
                        TrackButtons(c.audio, c.subtitles, a)
                        StatsButton(c.statsOpen, a.onToggleStats)
                        PlayerSettingsButton(c.tunneling, a.onToggleTunneling)
                        TipIconButton(label = "Sleep timer", onClick = a.onSleepTimer) {
                            Icon(
                                Icons.Default.Bedtime, "Sleep timer",
                                tint = if (s.sleepTimerEndsAt != null) MaterialTheme.colorScheme.primary else Color.White,
                            )
                        }
                        if (castManager != null) CastButton(castManager)
                        TipIconButton(label = "Fullscreen", onClick = a.onGoFullscreen) {
                            Icon(Icons.Default.Fullscreen, "Fullscreen", tint = Color.White)
                        }
                    }
                    TipIconButton(label = "Play/Pause", onClick  = a.onTogglePlayPause,
                        size = 52.dp, modifier = Modifier.align(Alignment.Center),) {
                        Icon(
                            if (c.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            "Play/Pause", tint = Color.White, modifier = Modifier.size(40.dp),
                        )
                    }
                }
            }
        }

        if (c.castingTo == null) PlayerBufferBar(c.player, Modifier.fillMaxWidth().background(Color.Black).padding(horizontal = 12.dp, vertical = 4.dp))

        // Info strip: the channel, its heart and the guide toggle
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surface)
                .padding(start = 12.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text     = c.displayName,
                style    = MaterialTheme.typography.titleSmall,
                color    = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(8.dp))
            SleepTimerChip(s.sleepTimerEndsAt)
            Spacer(Modifier.width(4.dp))
            LiveBadge()
            RecordButton(c.recordingHere, c.recordWhat, c.recordChoices, MaterialTheme.colorScheme.onSurface, a.onRecord, a.onStopRecording)
            TipIconButton(label = if (isFav) "Remove from favorites" else "Add to favorites", onClick = a.onToggleActiveFavorite) {
                Icon(
                    if (isFav) Icons.Default.Favorite else Icons.Default.FavoriteBorder,
                    if (isFav) "Remove from favorites" else "Add to favorites",
                    tint = if (isFav) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
            }
            TipIconButton(label = if (s.showGuide) "Hide programme guide" else "Show programme guide", onClick = a.onToggleGuide) {
                Icon(Icons.Default.Info, if (s.showGuide) "Hide programme guide" else "Show programme guide",
                    tint = if (s.showGuide) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
            }
        }
        if (s.showGuide) NowPlayingGuide(s.guide, c.nowSecs, dark = false, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))

        HorizontalDivider()

        // Genre filter chips
        val genres = remember(s.channels) { s.genres }
        if (genres.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                FilterChip(
                    selected = s.selectedGenre == null,
                    onClick  = { a.onSelectGenre(null) },
                    label    = { Text("All", style = MaterialTheme.typography.labelSmall) },
                )
                genres.forEach { genre ->
                    FilterChip(
                        selected = s.selectedGenre == genre,
                        onClick  = { a.onSelectGenre(genre) },
                        label    = { Text(genre, style = MaterialTheme.typography.labelSmall) },
                    )
                }
            }
            HorizontalDivider()
        }

        ChannelListPanel(c, a, dark = false, onClose = null)
    }
}

// ── The playing channel's guide (the web's NowPlayingGuide) ──────────────────

@Composable
private fun NowPlayingGuide(events: List<EpgEvent>?, nowSecs: Long, dark: Boolean, modifier: Modifier = Modifier) {
    if (events == null) return
    val context = LocalContext.current
    val clock = remember { DateFormat.getTimeFormat(context) }
    fun at(secs: Long) = clock.format(Date(secs * 1000))
    val np = nowPlaying(events, nowSecs)
    val text = if (dark) Color.White else MaterialTheme.colorScheme.onSurface
    val muted = if (dark) Color.White.copy(alpha = 0.6f) else MaterialTheme.colorScheme.onSurfaceVariant
    Surface(
        color = if (dark) Color.Black.copy(alpha = 0.6f) else MaterialTheme.colorScheme.surfaceVariant,
        shape = RoundedCornerShape(10.dp),
        modifier = modifier.fillMaxWidth(),
    ) {
        if (np.now == null && np.later.isEmpty()) {
            Text("No guide information for this channel.", color = muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(10.dp))
            return@Surface
        }
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            np.now?.let { cur ->
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("NOW", color = MaterialTheme.colorScheme.error, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                        Spacer(Modifier.width(8.dp))
                        Text("${at(cur.startTime)} – ${at(cur.endTime)}", color = muted, style = MaterialTheme.typography.labelSmall)
                    }
                    Text(cur.title.ifBlank { "Untitled" }, color = text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (cur.description.isNotBlank()) {
                        Text(cur.description, color = muted, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    LinearProgressIndicator(
                        progress = { progressOf(cur, nowSecs) },
                        modifier = Modifier.fillMaxWidth().padding(top = 6.dp).height(3.dp),
                    )
                }
            }
            if (np.later.isNotEmpty()) {
                Column(Modifier.widthIn(max = 240.dp).then(if (np.now == null) Modifier.weight(1f) else Modifier), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    np.later.forEachIndexed { i, e ->
                        Column {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(if (i == 0) "NEXT" else "LATER", color = muted, fontSize = 10.sp, fontWeight = FontWeight.SemiBold)
                                Spacer(Modifier.width(8.dp))
                                Text(at(e.startTime), color = muted, style = MaterialTheme.typography.labelSmall)
                            }
                            Text(e.title.ifBlank { "Untitled" }, color = text, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }
}

// ── Audio and subtitle tracks ────────────────────────────────────────────────

@Composable
private fun TrackButtons(audio: List<TrackOption>, subtitles: List<TrackOption>, a: LiveActions) {
    // Audio only when there's a choice; subtitles whenever the stream has any.
    if (audio.size > 1) {
        var open by remember { mutableStateOf(false) }
        Box {
            TipIconButton(label = "Audio track", onClick = { open = true }) { Icon(Icons.Default.Audiotrack, "Audio track", tint = Color.White) }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                audio.forEach { t ->
                    DropdownMenuItem(
                        text = { Text(t.label) },
                        leadingIcon = { if (t.selected) Icon(Icons.Default.Check, null) },
                        onClick = { open = false; a.onPickTrack(t) },
                    )
                }
            }
        }
    }
    if (subtitles.isNotEmpty()) {
        var open by remember { mutableStateOf(false) }
        val anyOn = subtitles.any { it.selected }
        Box {
            TipIconButton(label = "Subtitles", onClick = { open = true }) {
                Icon(Icons.Default.Subtitles, "Subtitles", tint = if (anyOn) MaterialTheme.colorScheme.primary else Color.White)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                DropdownMenuItem(
                    text = { Text("Off") },
                    leadingIcon = { if (!anyOn) Icon(Icons.Default.Check, null) },
                    onClick = { open = false; a.onSubtitlesOff() },
                )
                subtitles.forEach { t ->
                    DropdownMenuItem(
                        text = { Text(t.label) },
                        leadingIcon = { if (t.selected) Icon(Icons.Default.Check, null) },
                        onClick = { open = false; a.onPickTrack(t) },
                    )
                }
            }
        }
    }
}

// ── Player settings (the gear) ───────────────────────────────────────────────

/** The live player's settings: tunneled playback, a setting of this device (as in the VOD player's gear). */
@Composable
private fun PlayerSettingsButton(tunneling: Boolean, onToggleTunneling: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TipIconButton(label = "Player settings", onClick = { open = true }) { Icon(Icons.Default.Settings, "Player settings", tint = Color.White) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = {
                    Column {
                        Text("Tunneled playback")
                        Text(TUNNELING_NOTE, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.widthIn(max = 260.dp))
                    }
                },
                leadingIcon = { Icon(if (tunneling) Icons.Default.CheckBox else Icons.Default.CheckBoxOutlineBlank, null) },
                // Stays open, so the change shows on the picture behind it.
                onClick = onToggleTunneling,
            )
        }
    }
}

// ── Shared small composables ──────────────────────────────────────────────────

/** The channel number being typed on the remote. */
@Composable
private fun JumpBubble(digits: String, modifier: Modifier) {
    if (digits.isEmpty()) return
    Surface(color = Color.Black.copy(alpha = 0.75f), shape = RoundedCornerShape(12.dp), modifier = modifier) {
        Text(digits, color = Color.White, fontSize = 40.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun ExoPlayerSurface(player: Player?, modifier: Modifier) {
    AndroidView(
        factory = { ctx ->
            PlayerView(ctx).apply {
                this.player = player
                useController = false
                resizeMode    = AspectRatioFrameLayout.RESIZE_MODE_FIT
            }
        },
        update  = { view -> view.player = player },
        modifier = modifier,
    )
}

@Composable
private fun SleepTimerChip(endsAt: Long?) {
    if (endsAt == null) return
    var remaining by remember { mutableLongStateOf(0L) }
    LaunchedEffect(endsAt) {
        while (true) {
            remaining = ((endsAt - System.currentTimeMillis()) / 1000L).coerceAtLeast(0)
            if (remaining == 0L) break
            delay(1_000)
        }
    }
    val mins = TimeUnit.SECONDS.toMinutes(remaining)
    val secs = remaining % 60
    Surface(
        color  = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f),
        shape  = MaterialTheme.shapes.extraSmall,
    ) {
        Text(
            "%d:%02d".format(mins, secs),
            style    = MaterialTheme.typography.labelSmall,
            color    = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun PlaybackOverlay(isBuffering: Boolean, playerError: String?, onRetry: () -> Unit, castingTo: String? = null) {
    if (castingTo != null) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Default.CastConnected, null, tint = Color.White, modifier = Modifier.size(40.dp))
                Text("Playing on $castingTo", color = Color.White, style = MaterialTheme.typography.bodyMedium)
            }
        }
        return
    }
    if (isBuffering && playerError == null) {
        Box(Modifier.fillMaxSize()) {
            CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White)
        }
    }
    if (playerError != null) {
        Box(Modifier.fillMaxSize()) {
            Column(
                modifier            = Modifier.align(Alignment.Center),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(Icons.Default.ErrorOutline, null, tint = Color.Red, modifier = Modifier.size(36.dp))
                Text(playerError, color = Color.White, style = MaterialTheme.typography.bodySmall)
                Button(onClick = onRetry) { Text("Retry") }
            }
        }
    }
}

@Composable
private fun LiveBadge() {
    Surface(color = SwColors.LiveFill, shape = MaterialTheme.shapes.extraSmall) {
        Text(
            "LIVE",
            style    = MaterialTheme.typography.labelSmall,
            color    = SwColors.OnLive,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

// ── The channel list (the web's ChannelList): search, Favorites, genre, now/next ──

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun ChannelListPanel(c: LiveControls, a: LiveActions, dark: Boolean, onClose: (() -> Unit)?, leftEdge: ListLeftEdge? = null) {
    val s        = c.state
    // Worked out when its inputs change, not on every 15 s tick (thousands of channels).
    val channels = remember(s.channels, s.query, s.favoritesOnly, s.selectedGenre, s.favoriteIds) { s.displayedChannels }
    val genres   = remember(s.channels) { s.genres }
    val activeIdx = channels.indexOfFirst { it.uniqueId == c.activeId }
    val bg       = if (dark) Color.Black.copy(alpha = 0.9f) else Color.Transparent
    val textCol  = if (dark) Color.White.copy(alpha = 0.85f) else MaterialTheme.colorScheme.onSurface
    val mutedCol = if (dark) Color.White.copy(alpha = 0.45f) else MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)
    val divCol   = if (dark) Color.White.copy(alpha = 0.06f) else MaterialTheme.colorScheme.outlineVariant

    // Opens on the playing channel; on TV the highlight starts there too.
    val listState = rememberLazyListState()
    // The playing channel, or the first row when a filter leaves it out.
    val activeFocus = remember { FocusRequester() }
    // Left goes where it's drawn to go: from a button to the one before it,
    // never out to a control under the list (a row, the search and the genre
    // are the leftmost: Left there closes the list — leftEdge).
    val searchFocus = remember { FocusRequester() }
    val favoritesFocus = remember { FocusRequester() }
    DisposableEffect(leftEdge) { onDispose { leftEdge?.clear() } }
    LaunchedEffect(channels.isNotEmpty()) {
        if (channels.isEmpty()) return@LaunchedEffect
        listState.scrollToItem((activeIdx - 3).coerceAtLeast(0))
        if (c.isTV && dark) runCatching { delay(50); activeFocus.requestFocus() }
    }

    Surface(
        modifier = if (dark) Modifier.fillMaxHeight().width(320.dp) else Modifier.fillMaxSize(),
        color    = bg,
    ) {
        Column(if (dark) Modifier.statusBarsPadding().navigationBarsPadding() else Modifier) {
            // Search, Favorites only, and (beside the picture) close
            Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp, top = 6.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.weight(1f).background(if (dark) Color.White.copy(alpha = 0.08f) else MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(8.dp))
                        .padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Default.Search, null, tint = mutedCol, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Box(Modifier.weight(1f)) {
                        if (s.query.isEmpty()) Text("Search channels", color = mutedCol, style = MaterialTheme.typography.bodySmall)
                        val tvTyping = rememberTvTyping(onType = { a.onQuery(s.query + it) })
                        BasicTextField(
                            value = s.query,
                            onValueChange = a.onQuery,
                            readOnly = tvTyping.readOnly,
                            singleLine = true,
                            textStyle = MaterialTheme.typography.bodySmall.copy(color = textCol),
                            cursorBrush = SolidColor(textCol),
                            // On a TV, OK opens the keyboard (rememberTvTyping).
                            keyboardOptions = tvKeyboardOptions(KeyboardOptions(imeAction = ImeAction.Search)),
                            modifier = Modifier.fillMaxWidth().focusRequester(searchFocus)
                                .onFocusChanged { leftEdge?.track("search", it.hasFocus) }.then(tvTyping.modifier),
                        )
                    }
                    if (s.query.isNotEmpty()) {
                        Icon(Icons.Default.Close, "Clear search", tint = mutedCol,
                            modifier = Modifier.size(16.dp).focusProperties { left = searchFocus }.clickable { a.onQuery("") })
                    }
                }
                TipIconButton(label = if (s.favoritesOnly) "Show all channels" else "Show favorites only", onClick = a.onToggleFavoritesOnly,
                    modifier = Modifier.focusRequester(favoritesFocus).focusProperties { left = searchFocus }) {
                    Icon(
                        if (s.favoritesOnly) Icons.Default.Favorite else Icons.Default.FavoriteBorder,
                        if (s.favoritesOnly) "Show all channels" else "Show favorites only",
                        tint = if (s.favoritesOnly) MaterialTheme.colorScheme.error else mutedCol,
                    )
                }
                if (onClose != null) {
                    TipIconButton(label = "Close channel list", onClick = onClose, modifier = Modifier.focusProperties { left = favoritesFocus }) { Icon(Icons.Default.Close, "Close channel list", tint = textCol) }
                }
            }
            // Beside the picture, the genre is a picker (on a phone's portrait list it's the chips above).
            if (dark && genres.isNotEmpty()) {
                var open by remember { mutableStateOf(false) }
                Box(Modifier.padding(horizontal = 10.dp, vertical = 2.dp)) {
                    Row(
                        Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.08f), RoundedCornerShape(8.dp))
                            .onFocusChanged { leftEdge?.track("genre", it.isFocused) }.clickable { open = true }
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(s.selectedGenre ?: "All genres", color = textCol, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f),
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(Icons.Default.ArrowDropDown, null, tint = mutedCol)
                    }
                    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                        DropdownMenuItem(text = { Text("All genres") }, onClick = { open = false; a.onSelectGenre(null) })
                        genres.forEach { g -> DropdownMenuItem(text = { Text(g) }, onClick = { open = false; a.onSelectGenre(g) }) }
                    }
                }
            }

            if (channels.isEmpty()) {
                Text(if (s.favoritesOnly) "No favorites here." else "No channels match.", color = mutedCol,
                    style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp))
            }
            LazyColumn(state = listState) {
                itemsIndexed(channels, key = { _, ch -> ch.uniqueId }) { index, ch ->
                    val isActive = ch.uniqueId == c.activeId
                    val isFav    = ch.uniqueId in s.favoriteIds
                    var focused  by remember { mutableStateOf(false) }
                    val rowFocus = remember { FocusRequester() }
                    // A row scrolled away or filtered out with the focus on it: no longer the edge.
                    DisposableEffect(ch.uniqueId) { onDispose { leftEdge?.track("channel:${ch.uniqueId}", false) } }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .then(if (isActive || (activeIdx < 0 && index == 0)) Modifier.focusRequester(activeFocus) else Modifier)
                            .focusRequester(rowFocus)
                            .onFocusChanged { focused = it.isFocused; leftEdge?.track("channel:${ch.uniqueId}", it.isFocused) }
                            .border(
                                width = if (focused) 2.dp else 0.dp,
                                color = if (focused) MaterialTheme.colorScheme.primary else Color.Transparent,
                                shape = RoundedCornerShape(4.dp),
                            )
                            .background(
                                if (isActive) MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)
                                else if (focused) MaterialTheme.colorScheme.primary.copy(alpha = 0.10f)
                                else Color.Transparent
                            )
                            .combinedClickable(
                                onClick     = { a.onSelectChannel(ch) },
                                onLongClick = { a.onLongClickChannel(ch) },
                            )
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        // Number bubble
                        Text(
                            if (ch.number > 0) ch.number.toString() else "",
                            color = mutedCol, style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.width(34.dp), maxLines = 1,
                        )
                        val logoUrl = s.logoMap[ch.uniqueId]
                        if (!logoUrl.isNullOrBlank()) {
                            AsyncImage(
                                model              = logoUrl,
                                contentDescription = ch.name,
                                contentScale       = ContentScale.Fit,
                                modifier           = Modifier.size(28.dp),
                            )
                        } else {
                            Icon(Icons.Default.Tv, null, Modifier.size(28.dp), tint = mutedCol)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                text     = ch.name,
                                color    = if (isActive) MaterialTheme.colorScheme.primary else textCol,
                                style    = MaterialTheme.typography.bodySmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            NowLine(s.nowNext[ch.uniqueId], c.nowSecs, mutedCol)
                        }
                        TipIconButton(label = if (isFav) "Remove ${ch.name} from favorites" else "Add ${ch.name} to favorites", onClick = { a.onToggleFavorite(ch) }, size = 32.dp,
                            modifier = Modifier.focusProperties { left = rowFocus }) {
                            Icon(
                                imageVector        = if (isFav) Icons.Default.Favorite else Icons.Default.FavoriteBorder,
                                contentDescription = if (isFav) "Remove ${ch.name} from favorites" else "Add ${ch.name} to favorites",
                                tint               = if (isFav) MaterialTheme.colorScheme.error else mutedCol,
                                modifier           = Modifier.size(16.dp),
                            )
                        }
                    }
                    HorizontalDivider(thickness = 0.5.dp, color = divCol)
                }
            }
        }
    }
}

/**
 * Which of the channel list's leftmost things (a row, the search, the genre)
 * has the remote's focus: Left from one of them closes the list.
 */
private class ListLeftEdge {
    private var on: String? = null
    val focused: Boolean get() = on != null
    fun track(id: String, has: Boolean) { if (has) on = id else if (on == id) on = null }
    fun clear() { on = null }
}

/** What's on a row's channel now, with how far through it is. */
@Composable
private fun NowLine(entry: NowNextEntry?, nowSecs: Long, muted: Color) {
    val now = entry?.now ?: return
    if (now.title.isBlank()) return
    Text(now.title, color = muted, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    if (now.endTime > now.startTime) {
        val p = progressAt(now.startTime, now.endTime, nowSecs)
        LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth().padding(top = 3.dp).height(2.dp))
    }
}
