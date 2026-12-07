package com.stalkerweb.android.ui.vod

import com.stalkerweb.android.ui.components.PlayerBufferBar
import com.stalkerweb.android.ui.components.TipIconButton

import com.stalkerweb.android.ui.components.StatsButton
import com.stalkerweb.android.ui.components.StreamStatsOverlay
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.foundation.layout.height
import android.app.Activity
import android.view.View
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.CastConnected
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.ClosedCaption
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Add
import com.stalkerweb.android.data.repo.SubtitleChoice
import androidx.compose.material.icons.filled.Forward30
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material3.Slider
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.DefaultTimeBar
import androidx.media3.ui.PlayerView
import com.stalkerweb.android.data.repo.PlayerParams
import com.stalkerweb.android.data.repo.myListKind
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.draw.drawBehind
import com.stalkerweb.android.cast.CastManager
import com.stalkerweb.android.cast.RemoteState
import com.stalkerweb.android.ui.components.CastButton
import com.stalkerweb.android.ui.components.Pill
import com.stalkerweb.android.ui.components.highlightControllerFocus
import com.stalkerweb.android.ui.components.tvFocus
import com.stalkerweb.android.ui.theme.SwColors
import com.stalkerweb.android.ui.utils.rememberIsTV
import androidx.compose.ui.focus.focusProperties
import com.stalkerweb.android.ui.utils.isOkKey
import com.stalkerweb.android.ui.utils.RemoteKeys
import android.view.KeyEvent as AndroidKeyEvent
import kotlinx.coroutines.delay

/** While casting: the TV's name, where it is in the title, and its controls. */
@Composable
private fun CastingControls(cast: CastManager, modifier: Modifier) {
    val device by cast.deviceName.collectAsStateWithLifecycle()
    val r: RemoteState by cast.remote.collectAsStateWithLifecycle()
    var dragging by remember { mutableStateOf<Float?>(null) }
    Column(modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(Icons.Default.CastConnected, null, tint = Color.White, modifier = Modifier.size(40.dp))
        Text("Playing on ${device ?: "TV"}", color = Color.White, style = MaterialTheme.typography.titleSmall)
        if (r.durationMs > 0) {
            Slider(
                value = dragging ?: (r.positionMs.toFloat() / r.durationMs).coerceIn(0f, 1f),
                onValueChange = { dragging = it },
                onValueChangeFinished = { dragging?.let { cast.seekTo((it * r.durationMs).toLong()) }; dragging = null },
                colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White),
                modifier = Modifier.widthIn(max = 520.dp),
            )
            Text("${clock(r.positionMs / 1000.0)} / ${clock(r.durationMs / 1000.0)}", color = SwColors.Muted, style = MaterialTheme.typography.labelMedium)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            TipIconButton(label = "Back 10 seconds", onClick = { cast.seekBy(-10_000) }) { Icon(Icons.Default.Replay10, "Back 10 seconds", tint = Color.White) }
            TipIconButton(label = if (r.playing) "Pause" else "Play", onClick = cast::togglePlay, size = 56.dp) {
                Icon(if (r.playing) Icons.Default.Pause else Icons.Default.PlayArrow, if (r.playing) "Pause" else "Play", tint = Color.White, modifier = Modifier.size(40.dp))
            }
            TipIconButton(label = "Forward 30 seconds", onClick = { cast.seekBy(30_000) }) { Icon(Icons.Default.Forward30, "Forward 30 seconds", tint = Color.White) }
        }
    }
}

private fun clock(secs: Double): String {
    val s = secs.toLong()
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s % 3600 / 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

/**
 * The VOD player (the web's VodPlayerPage): Media3's own controls (seek bar,
 * play/pause; the remote seeks with Left/Right), with a top bar shown alongside
 * them — Back, the title, My List, and for a show Episodes and Previous / Next —
 * a "Resumed from" banner, the episodes panel, and "Up next" after an episode.
 */
@OptIn(UnstableApi::class)
@Composable
fun VodPlayerScreen(params: PlayerParams, viewModel: VodPlayerViewModel, onBack: () -> Unit) {
    val activity = LocalContext.current as? Activity
    val player by viewModel.player.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val tunneling by viewModel.tunneling.collectAsStateWithLifecycle()
    val isTV = rememberIsTV()
    val wide = isTV || LocalConfiguration.current.screenWidthDp >= 600
    var controlsVisible by remember { mutableStateOf(true) }
    var panelOpen by remember { mutableStateOf(false) }
    var statsOpen by remember { mutableStateOf(false) }
    var subtitlesOpen by remember { mutableStateOf(false) }
    var gearOpen by remember { mutableStateOf(false) }
    val p = state.params ?: params
    val watchState by viewModel.watchState.collectAsStateWithLifecycle()
    val watchedKeys = remember(watchState.watchedEpisodes) { watchState.watchedEpisodes.toSet() }
    val progressByKey = remember(watchState.progress) { watchState.progress.associateBy { it.key } }
    val titleKind = if (p.isEpisode) "series" else "movie"
    val inMyList = watchState.list.any { it.id == p.videoId && it.item.myListKind == titleKind }
    val cast = viewModel.cast
    val casting = cast?.isCasting?.collectAsStateWithLifecycle()?.value == true
    val castContext = LocalContext.current
    LaunchedEffect(cast) {
        cast?.error?.collect { msg -> if (msg != null) { android.widget.Toast.makeText(castContext, msg, android.widget.Toast.LENGTH_LONG).show(); cast.clearError() } }
    }

    LaunchedEffect(Unit) { viewModel.init(params) }
    val toastContext = LocalContext.current
    LaunchedEffect(viewModel) { viewModel.messages.collect { android.widget.Toast.makeText(toastContext, it, android.widget.Toast.LENGTH_SHORT).show() } }
    // On a TV, Back stops "Next episode"'s countdown (phones have a ✕), and
    // closes the episodes panel (the remote's Back would otherwise leave the
    // player). The handler added last goes first, so an open panel closes first.
    val anyPanel = panelOpen || subtitlesOpen || gearOpen
    LaunchedEffect(anyPanel) { viewModel.setPanelOpen(anyPanel) }
    BackHandler(enabled = isTV && state.nextCountdown != null && !anyPanel) { viewModel.stopCountdown() }
    BackHandler(enabled = panelOpen) { panelOpen = false }
    BackHandler(enabled = subtitlesOpen) { subtitlesOpen = false }
    BackHandler(enabled = gearOpen) { gearOpen = false }
    // The panel open as another episode starts: its online list, asked for again.
    LaunchedEffect(subtitlesOpen, state.params?.key) { if (subtitlesOpen) viewModel.loadOnlineSubtitles() }
    DisposableEffect(activity) {
        activity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { activity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
    LaunchedEffect(state.resumedFrom) { if (state.resumedFrom > 0) { delay(8_000); viewModel.dismissResumed() } }

    // The remote's keys, before any view sees them (RemoteKeys, from
    // MainActivity) — so wherever the focus is: Media3 takes its buttons away
    // with its controls, and the focus can be left on nothing at all.
    //   OK, with nothing on screen but the video: the Skip button's skip (the
    //     button itself never takes the focus on a TV);
    //   Next / Previous (channel up / down): the next or previous episode —
    //     once per press, not once per auto-repeat;
    //   any other D-pad key, with nothing but the video on screen and the focus
    //     not on it: to the video, whose controls then show (as they would
    //     with the focus there).
    // A key used here keeps its repeats and its release too: Media3 would show
    // its controls on the release.
    var playerView by remember { mutableStateOf<PlayerView?>(null) }
    val used = remember { object { var key: Int? = null } }
    val onRemoteKey by rememberUpdatedState { e: AndroidKeyEvent ->
        val down = e.action == AndroidKeyEvent.ACTION_DOWN
        if (down && e.repeatCount == 0) used.key = null
        if (used.key == e.keyCode) {
            if (e.action == AndroidKeyEvent.ACTION_UP) used.key = null
            return@rememberUpdatedState true
        }
        if (!down) return@rememberUpdatedState false
        val videoOnly = !controlsVisible && !panelOpen && !subtitlesOpen && !gearOpen && state.upNext == null &&
            state.error == null && state.resumedFrom <= 0.0 && !casting
        val skipNow = state.skip
        val code = e.keyCode
        val handled = when {
            isOkKey(code) && videoOnly && skipNow != null -> {
                viewModel.skip(skipNow.kind == "next"); true
            }
            p.isEpisode && (code == AndroidKeyEvent.KEYCODE_MEDIA_NEXT || code == AndroidKeyEvent.KEYCODE_CHANNEL_UP) -> {
                if (e.repeatCount == 0) viewModel.playNext(); true
            }
            p.isEpisode && (code == AndroidKeyEvent.KEYCODE_MEDIA_PREVIOUS || code == AndroidKeyEvent.KEYCODE_CHANNEL_DOWN) -> {
                if (e.repeatCount == 0) viewModel.playPrevious(); true
            }
            else -> false
        }
        if (handled) { used.key = code; return@rememberUpdatedState true }
        val view = playerView
        val dpad = isOkKey(code) || code in AndroidKeyEvent.KEYCODE_DPAD_UP..AndroidKeyEvent.KEYCODE_DPAD_RIGHT
        if (dpad && videoOnly && view != null && !view.hasFocus()) view.dispatchKeyEvent(e) else false
    }
    if (isTV) {
        DisposableEffect(Unit) {
            val handler: (AndroidKeyEvent) -> Boolean = { onRemoteKey(it) }
            RemoteKeys.handler = handler
            onDispose { if (RemoteKeys.handler === handler) RemoteKeys.handler = null }
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (player != null) {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).also { playerView = it }.apply {
                        useController = true
                        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        // The default time bar already tracks the buffered
                        // position; these colours make that middle step clear
                        // against the played and unplayed parts. The same as
                        // PlayerBufferBar (shown once these controls hide) and
                        // the web's seek bar: played solid, loaded translucent white.
                        findViewById<DefaultTimeBar>(androidx.media3.ui.R.id.exo_progress)?.apply {
                            setPlayedColor(SwColors.PrimaryLight.toArgb())
                            setBufferedColor(Color.White.copy(alpha = 0.45f).toArgb())
                            setUnplayedColor(Color.White.copy(alpha = 0.2f).toArgb())
                            setScrubberColor(SwColors.PrimaryLight.toArgb())
                        }
                        setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { v -> controlsVisible = v == View.VISIBLE })
                        if (isTV) highlightControllerFocus()
                    }
                },
                update = {
                    it.player = player
                    // The top bar follows Media3's controls, but their listener
                    // only reports changes: when they never showed (the episode
                    // already loading as the view got the player), a "visible"
                    // kept from the start left the bar over the video. Start
                    // from their real state; the listener carries it on.
                    controlsVisible = it.controllerShown()
                },
                modifier = Modifier.fillMaxSize(),
            )
        }

        // On the TV: what's playing there, and its controls.
        if (casting && cast != null) CastingControls(cast, Modifier.align(Alignment.Center))

        if (state.loading && state.error == null && !casting) CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White)

        state.error?.let { msg ->
            Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Icons.Default.ErrorOutline, null, tint = SwColors.Live, modifier = Modifier.size(36.dp))
                Text(msg, color = Color.White)
                Button(onClick = viewModel::retry) { Text("Retry") }
            }
        }

        // Top bar, shown with the player's controls.
        if (controlsVisible || state.error != null || casting) {
            Row(
                Modifier.align(Alignment.TopStart).fillMaxWidth().background(Color.Black.copy(alpha = 0.55f)).statusBarsPadding().padding(4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                TipIconButton(label = "Back", onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White) }
                Column(Modifier.weight(1f)) {
                    Text(p.title, color = Color.White, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    // "S1 · E3 · The Light of Day"
                    val episodeName = if (p.isEpisode) com.stalkerweb.android.data.repo.episodeLabel(p.season, p.series, p.episodeTitle) else ""
                    if (episodeName.isNotEmpty()) Text(episodeName, color = SwColors.Muted, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (p.isEpisode) {
                    TipIconButton(label = "Previous episode", onClick = viewModel::playPrevious, enabled = state.neighbours.prev != null) { Icon(Icons.Default.SkipPrevious, "Previous episode", tint = Color.White) }
                    TipIconButton(label = "Next episode", onClick = viewModel::playNext, enabled = state.neighbours.next != null) { Icon(Icons.Default.SkipNext, "Next episode", tint = Color.White) }
                    TipIconButton(label = "Episodes", onClick = { panelOpen = !panelOpen; if (panelOpen) { subtitlesOpen = false; gearOpen = false } }) { Icon(Icons.AutoMirrored.Filled.List, "Episodes", tint = Color.White) }
                }
                TipIconButton(label = "Subtitles", lit = state.subtitles.choice.kind != "off" || subtitlesOpen, onClick = { if (!subtitlesOpen) viewModel.loadOnlineSubtitles(); subtitlesOpen = !subtitlesOpen; if (subtitlesOpen) { panelOpen = false; gearOpen = false } }) {
                    Icon(Icons.Default.ClosedCaption, "Subtitles", tint = Color.White)
                }
                TipIconButton(label = "Player settings", lit = gearOpen, onClick = { gearOpen = !gearOpen; if (gearOpen) { panelOpen = false; subtitlesOpen = false } }) {
                    Icon(Icons.Default.Settings, "Player settings", tint = Color.White)
                }
                StatsButton(statsOpen) { statsOpen = !statsOpen }
                // A recording is already on the server, and isn't a VOD title: no cast, download or My List (as on the web).
                if (!p.isRecording) {
                    if (!isTV && cast != null) CastButton(cast)
                    TipIconButton(label = "Download to server", onClick = viewModel::download) { Icon(Icons.Default.Download, "Download to server", tint = Color.White) }
                    TipIconButton(label = if (inMyList) "Remove from My List" else "Add to My List", onClick = viewModel::toggleMyList) {
                        Icon(if (inMyList) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                            if (inMyList) "Remove from My List" else "Add to My List", tint = Color.White)
                    }
                }
            }
        }

        if (statsOpen && !casting) {
            StreamStatsOverlay(viewModel.stats, "vod", p.key, Modifier.align(Alignment.TopStart).statusBarsPadding().padding(start = 12.dp, top = 64.dp, bottom = 12.dp))
        }

        // "Resumed from 12:34 · Start over"
        if (state.resumedFrom > 0 && state.error == null) {
            Surface(color = Color.Black.copy(alpha = 0.75f), shape = RoundedCornerShape(50),
                modifier = Modifier.align(Alignment.TopCenter).padding(top = 72.dp)) {
                Row(Modifier.padding(horizontal = 14.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Resumed from ${clock(state.resumedFrom)}", color = Color.White, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = viewModel::startOver) { Text("Start over") }
                    TipIconButton(label = "Dismiss", onClick = viewModel::dismissResumed, size = 28.dp) { Icon(Icons.Default.Close, "Dismiss", tint = Color.White, modifier = Modifier.size(14.dp)) }
                }
            }
        }

        // Episodes: a side panel on wide screens and TV, a bottom panel on phones.
        if (panelOpen && p.isEpisode) {
            EpisodesPanel(
                state = state, current = p, wide = wide,
                watched = watchedKeys, progress = progressByKey,
                onPick = { season, ep -> viewModel.playEpisode(season, ep) },
                onToggleWatched = viewModel::setEpisodeWatched,
                onSeason = viewModel::loadSeason,
                onClose = { panelOpen = false },
                modifier = if (wide) Modifier.align(Alignment.CenterEnd).width(340.dp).fillMaxHeight()
                           else Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f),
            )
        }

        if (subtitlesOpen && !casting) {
            SubtitlesPanel(
                subs = state.subtitles, wide = wide,
                onPick = viewModel::pickSubtitles,
                onDelay = viewModel::setSubtitleDelay,
                onClose = { subtitlesOpen = false },
                modifier = if (wide) Modifier.align(Alignment.CenterEnd).width(340.dp).fillMaxHeight()
                           else Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f),
            )
        }

        if (gearOpen && !casting) {
            PlayerSettingsPanel(
                audio = state.audio, settings = state.settings, wide = wide,
                onPickAudio = viewModel::pickAudio,
                onAudioLanguage = viewModel::setAudioLanguage,
                onSkipMode = viewModel::setSkipMode,
                onNextEpisodeDelay = viewModel::setNextEpisodeDelay,
                tunneling = tunneling,
                onToggleTunneling = viewModel::toggleTunneling,
                onClose = { gearOpen = false },
                modifier = if (wide) Modifier.align(Alignment.CenterEnd).width(340.dp).fillMaxHeight()
                           else Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f),
            )
        }

        state.skip?.takeIf { !casting && state.error == null }?.let { now ->
            val next = now.kind == "next"
            val countdown = state.nextCountdown.takeIf { next }
            // Above Media3's seek bar while its controls show. The ✕ is on the
            // button's left, so the button doesn't move under a second tap when it goes.
            Row(
                Modifier.align(Alignment.BottomEnd).padding(end = 24.dp, bottom = if (controlsVisible) 110.dp else 32.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (countdown != null && !isTV) {
                    TipIconButton(label = "Stay on this episode", onClick = viewModel::stopCountdown,
                        modifier = Modifier.background(Color.Black.copy(alpha = 0.7f), CircleShape)) {
                        Icon(Icons.Default.Close, "Stay on this episode", tint = Color.White)
                    }
                }
                SkipButton(
                    label = if (!next) now.label else if (countdown != null) "Next episode in ${countdown.left}" else "Next episode",
                    next = next,
                    // The remote's OK skips (above), and Back stays; the button says so.
                    hint = isTV && !controlsVisible && !anyPanel,
                    backHint = isTV && countdown != null && !anyPanel,
                    countdown = countdown,
                    onClick = { viewModel.skip(next) },
                    // On a TV, OK skips: the button never takes the focus (gone, it would leave it nowhere).
                    modifier = Modifier.focusProperties { canFocus = !isTV },
                )
            }
        }

        state.upNext?.let { next ->
            UpNextCard(
                title = com.stalkerweb.android.data.repo.episodeRowLabel(next.episode),
                // Stopped in the credits ("stay on this episode"): it waits for Play now.
                delaySecs = if (state.countdownStopped) -1 else state.settings?.nextEpisodeDelay ?: -1,
                onPlay = viewModel::playNext,
                onCancel = viewModel::cancelUpNext,
                modifier = Modifier.align(Alignment.BottomEnd).padding(24.dp),
            )
        }

        // With Media3's controls hidden, the slim bar keeps the buffer visible.
        if (!controlsVisible && !casting) {
            PlayerBufferBar(player, Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp))
        }
    }
}

@Composable
private fun EpisodesPanel(
    state: VodPlayerState, current: PlayerParams, wide: Boolean,
    watched: Set<String>, progress: Map<String, com.stalkerweb.android.data.api.ProgressEntry>,
    onPick: (com.stalkerweb.android.data.api.VodSeason, com.stalkerweb.android.data.api.VodEpisode) -> Unit,
    onToggleWatched: (key: String, watched: Boolean) -> Unit,
    onSeason: (String) -> Unit, onClose: () -> Unit, modifier: Modifier,
) {
    var seasonId by remember(current.seasonId) { mutableStateOf(current.seasonId) }
    LaunchedEffect(seasonId) { onSeason(seasonId) }
    val currentFocus = remember { FocusRequester() }
    Surface(color = SwColors.Surface.copy(alpha = 0.96f), shape = RoundedCornerShape(if (wide) 0.dp else 12.dp), modifier = modifier) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Episodes", style = MaterialTheme.typography.titleSmall, color = SwColors.Text, modifier = Modifier.weight(1f))
                TipIconButton(label = "Close episodes", onClick = onClose) { Icon(Icons.Default.Close, "Close episodes") }
            }
            val seasons = state.seasons.orEmpty()
            if (seasons.size > 1) {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(seasons, key = { it.id }) { s ->
                        Pill(s.name.ifBlank { "Season ${s.seasonNumber}" }, s.id == seasonId, { seasonId = s.id })
                    }
                }
            }
            val season = seasons.firstOrNull { it.id == seasonId }
            val eps = state.episodes[seasonId]
            when {
                state.seasons == null || eps == null -> CircularProgressIndicator(Modifier.size(22.dp))
                eps.isEmpty() -> Text("No episodes.", color = SwColors.Muted)
                else -> LazyColumn(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    items(eps, key = { it.episodeId }) { ep ->
                        val playing = ep.episodeId == current.episodeId && seasonId == current.seasonId
                        Row(
                            Modifier.fillMaxWidth()
                                .then(if (playing) Modifier.focusRequester(currentFocus) else Modifier)
                                .tvFocus(RoundedCornerShape(8.dp))
                                .background(if (playing) SwColors.Surface3 else Color.Transparent, RoundedCornerShape(8.dp))
                                .clickable(enabled = season != null) { season?.let { onPick(it, ep) } }
                                .padding(start = 10.dp, top = 2.dp, bottom = 2.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            val key = com.stalkerweb.android.data.repo.WatchRules.makeKey(current.videoId, seasonId, ep.episodeId)
                            val seen = key in watched
                            val frac = if (seen) null else progress[key]?.takeIf { it.duration > 0 }?.let { (it.position / it.duration).toFloat().coerceIn(0f, 1f) }
                            Column(Modifier.weight(1f)) {
                                Text(com.stalkerweb.android.data.repo.episodeRowLabel(ep), color = if (playing) SwColors.PrimaryLight else SwColors.Text,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (frac != null && frac > 0f) LinearProgressIndicator(progress = { frac }, modifier = Modifier.fillMaxWidth(0.6f).padding(top = 3.dp).height(2.dp),
                                    color = SwColors.Primary, trackColor = SwColors.Surface3)
                            }
                            // Tick by hand: one left in its credits before they counted, or not really watched.
                            TipIconButton(label = if (seen) "Mark as not watched" else "Mark as watched", onClick = { onToggleWatched(key, !seen) }) {
                                Icon(
                                    if (seen) Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked,
                                    if (seen) "Mark as not watched" else "Mark as watched",
                                    Modifier.size(18.dp),
                                    tint = if (seen) SwColors.Success else SwColors.Muted,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
    LaunchedEffect(state.episodes[seasonId]) { runCatching { currentFocus.requestFocus() } }
}

/**
 * Skip intro / recap / credits, over the video while one plays. On a TV the
 * remote's OK skips while the controls are hidden ([hint] says so).
 */
@Composable
private fun SkipButton(label: String, next: Boolean, hint: Boolean, onClick: () -> Unit, modifier: Modifier,
                       backHint: Boolean = false, countdown: CountdownUi? = null) {
    // How far the countdown has gone (0–1), filling the button from the left:
    // each second it runs to that second's end, at an even pace, so it's full at 0.
    val fill = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(countdown) {
        if (countdown == null) { fill.snapTo(0f); return@LaunchedEffect }
        if (!countdown.running) return@LaunchedEffect
        val target = ((countdown.total - countdown.left + 1f) / countdown.total).coerceAtMost(1f)
        val ms = ((target - fill.value) * countdown.total * 1000).toInt().coerceAtLeast(0)
        fill.animateTo(target, androidx.compose.animation.core.tween(ms, easing = androidx.compose.animation.core.LinearEasing))
    }
    OutlinedButton(
        onClick = onClick,
        colors = androidx.compose.material3.ButtonDefaults.outlinedButtonColors(containerColor = Color.Black.copy(alpha = 0.7f), contentColor = Color.White),
        border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.5f)),
        // The fill is drawn by the content, inside the button's own shape.
        contentPadding = PaddingValues(0.dp),
        modifier = modifier.tvFocus(RoundedCornerShape(50)),
    ) {
        Row(
            Modifier.heightIn(min = androidx.compose.material3.ButtonDefaults.MinHeight)
                .drawBehind { if (countdown != null) drawRect(Color.White.copy(alpha = 0.25f), size = size.copy(width = size.width * fill.value)) }
                .padding(androidx.compose.material3.ButtonDefaults.ContentPadding),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (next) Icons.Default.SkipNext else Icons.Default.FastForward, null, Modifier.size(18.dp))
            Text(" $label")
            if (hint) Text("  · OK", color = SwColors.Muted)
            if (backHint) Text("  · Back to stay", color = SwColors.Muted)
        }
    }
}

/**
 * The subtitles: Off, the video's own, or the online ones by language — with
 * the online ones' delay. A side panel on wide screens and TV, a bottom one on phones.
 */
@Composable
private fun SubtitlesPanel(
    subs: SubtitleState, wide: Boolean,
    onPick: (SubtitleChoice) -> Unit, onDelay: (Double) -> Unit, onClose: () -> Unit, modifier: Modifier,
) {
    val firstFocus = remember { FocusRequester() }
    val c = subs.choice
    Surface(color = SwColors.Surface.copy(alpha = 0.96f), shape = RoundedCornerShape(if (wide) 0.dp else 12.dp), modifier = modifier) {
        LazyColumn(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Subtitles", style = MaterialTheme.typography.titleSmall, color = SwColors.Text, modifier = Modifier.weight(1f))
                    TipIconButton(label = "Close subtitles", onClick = onClose) { Icon(Icons.Default.Close, "Close subtitles") }
                }
            }
            item { SubtitleRow("Off", null, c.kind == "off", Modifier.focusRequester(firstFocus)) { onPick(SubtitleChoice()) } }
            item { SubtitleHeading("In the video") }
            if (subs.embedded.isEmpty()) item { SubtitleNote("None in this video.") }
            items(subs.embedded, key = { "e${it.group}-${it.track}" }) { t ->
                val name = com.stalkerweb.android.data.repo.languageName(t.language)
                SubtitleRow(t.label.ifBlank { name }, if (t.label.isNotBlank() && t.language.isNotBlank()) name else null,
                    c.kind == "embedded" && c.group == t.group && c.track == t.track) {
                    onPick(SubtitleChoice("embedded", t.group, t.track, language = t.language))
                }
            }
            item { SubtitleHeading(subs.online?.provider?.takeIf { it.isNotBlank() }?.let { "Online · $it" } ?: "Online") }
            val online = subs.online
            when {
                subs.onlineLoading || online == null -> item { SubtitleNote("Looking…") }
                !online.configured -> item { SubtitleNote("Add a subtitles key in the website's Settings → Playback to look them up.") }
                online.error != null -> item { SubtitleNote(online.error, SwColors.Live) }
                online.results.isEmpty() -> item { SubtitleNote("None found in your languages.") }
            }
            if (online != null) com.stalkerweb.android.data.repo.byLanguage(online.results).forEach { (lang, list) ->
                item(key = "l$lang") { Text(com.stalkerweb.android.data.repo.languageName(lang), color = SwColors.Muted, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 6.dp, start = 8.dp)) }
                items(list, key = { "o${it.fileId}" }) { r ->
                    val sub = listOfNotNull(if (r.hearingImpaired) "SDH" else null, if (r.machine) "machine-translated" else null, "${r.downloads} downloads").joinToString(" · ")
                    SubtitleRow(r.label.ifBlank { "Subtitles" }, sub, c.kind == "online" && c.fileId == r.fileId) {
                        onPick(SubtitleChoice("online", fileId = r.fileId, language = r.language))
                    }
                }
            }
            if (c.kind == "online") item {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Delay", color = SwColors.Text, modifier = Modifier.weight(1f))
                    TipIconButton(label = "Show subtitles earlier", onClick = { onDelay(subs.delay - com.stalkerweb.android.data.repo.SUBTITLE_DELAY_STEP) }, modifier = Modifier.tvFocus(RoundedCornerShape(50))) { Icon(Icons.Default.Remove, "Show subtitles earlier") }
                    Text(com.stalkerweb.android.data.repo.delayLabel(subs.delay), color = SwColors.Text, modifier = Modifier.width(56.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    TipIconButton(label = "Show subtitles later", onClick = { onDelay(subs.delay + com.stalkerweb.android.data.repo.SUBTITLE_DELAY_STEP) }, modifier = Modifier.tvFocus(RoundedCornerShape(50))) { Icon(Icons.Default.Add, "Show subtitles later") }
                }
            }
        }
    }
    LaunchedEffect(Unit) { runCatching { firstFocus.requestFocus() } }
}

@Composable
internal fun SubtitleRow(label: String, sub: String?, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(
        modifier.fillMaxWidth().tvFocus(RoundedCornerShape(8.dp))
            .background(if (selected) SwColors.Surface3 else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(16.dp)) { if (selected) Icon(Icons.Default.Check, null, tint = SwColors.PrimaryLight, modifier = Modifier.size(16.dp)) }
        Column(Modifier.weight(1f)) {
            Text(label, color = if (selected) SwColors.PrimaryLight else SwColors.Text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, color = SwColors.Muted, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
internal fun SubtitleHeading(text: String) =
    Text(text.uppercase(), color = SwColors.Muted, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 10.dp, bottom = 2.dp, start = 8.dp))

@Composable
internal fun SubtitleNote(text: String, color: Color = SwColors.Muted) =
    Text(text, color = color, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))

/** "Up next" after an episode: plays the next one in 10 s unless cancelled. */
@Composable
private fun UpNextCard(title: String, delaySecs: Int, onPlay: () -> Unit, onCancel: () -> Unit, modifier: Modifier) {
    // After the viewer's delay (0 at once); with -1 it waits for Play now. A
    // delay changed meanwhile (the gear) starts it again with the new one.
    var left by remember { mutableIntStateOf(delaySecs) }
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { playFocus.requestFocus() } }
    LaunchedEffect(delaySecs) {
        left = delaySecs
        if (delaySecs < 0) return@LaunchedEffect
        while (left > 0) { delay(1_000); left -= 1 }
        onPlay()
    }
    Surface(color = SwColors.Surface, shape = RoundedCornerShape(12.dp), modifier = modifier.width(300.dp)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(if (delaySecs < 0) "Up next" else "Up next in $left s", style = MaterialTheme.typography.labelMedium, color = SwColors.Muted)
            Text(title, style = MaterialTheme.typography.titleSmall, color = SwColors.Text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onPlay, modifier = Modifier.focusRequester(playFocus)) { Text("Play now") }
                OutlinedButton(onClick = onCancel) { Text("Cancel") }
            }
        }
    }
}

/** Whether Media3's controls are on screen (fading in or out counts), as its visibility listener reports them. */
@OptIn(UnstableApi::class)
private fun PlayerView.controllerShown(): Boolean =
    findViewById<View>(androidx.media3.ui.R.id.exo_controller)?.visibility == View.VISIBLE
