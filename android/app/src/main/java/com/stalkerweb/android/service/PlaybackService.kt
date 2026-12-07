package com.stalkerweb.android.service

import android.app.ActivityManager
import android.content.Intent
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.common.Player
import com.stalkerweb.android.data.api.APP_USER_AGENT
import com.stalkerweb.android.data.prefs.AppPrefs
import com.stalkerweb.android.data.repo.SoloHold
import com.stalkerweb.android.data.repo.isLightDevice
import com.stalkerweb.android.data.repo.playbackProfile
import com.stalkerweb.android.solo.SoloServer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

class PlaybackService : MediaSessionService() {

    private var mediaSession: MediaSession? = null
    private var stopWatchingTunneling: (() -> Unit)? = null

    // Stop playback whenever the whole app leaves the foreground (backgrounded,
    // swiped from recents, force-closed, or screen off). This is a viewer, not a
    // music player, so it must not keep streaming in the background.
    //
    // ProcessLifecycleOwner is the reliable signal here: relying on the player
    // controller's teardown races (the pause command may never reach the service
    // before the controller disconnects), and a bound MediaSessionService doesn't
    // reliably receive onTaskRemoved. Picture-in-Picture is handled for free — a
    // PiP activity stays STARTED, so the app lifecycle never reaches onStop and
    // playback continues in the PiP window as expected.
    private val appLifecycleObserver = object : DefaultLifecycleObserver {
        override fun onStop(owner: LifecycleOwner) {
            mediaSession?.player?.run {
                stop()
                clearMediaItems()
            }
            stopSelf()
        }
    }

    // Solo: the server the streams come from is kept up while something plays
    // or is about to (a no-op in the remote apps).
    private val soloHold = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            val playing = player.playWhenReady && player.playbackState != Player.STATE_IDLE && player.playbackState != Player.STATE_ENDED
            if (playing) SoloServer.hold(SoloHold.PLAYING) else SoloServer.release(SoloHold.PLAYING)
        }
    }

    @OptIn(UnstableApi::class)
    override fun onCreate() {
        super.onCreate()
        // Streams fetched as the app (Settings → Activity names it), not as "Dalvik".
        val http = DefaultHttpDataSource.Factory().setUserAgent(APP_USER_AGENT)
        val renderers = DefaultRenderersFactory(this).setEnableDecoderFallback(true)
        // A Fire TV Stick (little memory, slow CPU) gets a smaller buffer, a
        // lower first guess at its speed and no more than 1080p (PlaybackTuning).
        val am = getSystemService(ActivityManager::class.java)
        val memory = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val profile = playbackProfile(isLightDevice(memory.totalMem, am.isLowRamDevice))
        // A stream with several qualities starts at the best the connection is
        // assumed to carry. Measured speeds still take over, and a slow
        // connection still steps down.
        val bandwidth = DefaultBandwidthMeter.Builder(this)
            .setInitialBitrateEstimate(profile.initialBitrateEstimate)
            .build()
        val prefs = AppPrefs(this)
        val tracks = DefaultTrackSelector(this).apply {
            setParameters(buildUponParameters().apply {
                if (profile.maxVideoWidth != null && profile.maxVideoHeight != null) setMaxVideoSize(profile.maxVideoWidth, profile.maxVideoHeight)
                setTunnelingEnabled(prefs.tunneledPlayback)
            })
        }
        val builder = ExoPlayer.Builder(this, renderers)
            .setBandwidthMeter(bandwidth)
            .setTrackSelector(tracks)
            // An online subtitle file that won't load never stops the movie (SubtitleSafeDataSource).
            .setMediaSourceFactory(DefaultMediaSourceFactory(SubtitleSafeDataSource.Factory(DefaultDataSource.Factory(this, http))))
        profile.buffer?.let { b ->
            builder.setLoadControl(
                DefaultLoadControl.Builder()
                    .setBufferDurationsMs(b.minBufferMs, b.maxBufferMs, b.bufferForPlaybackMs, b.bufferForPlaybackAfterRebufferMs)
                    .setTargetBufferBytes(b.targetBufferBytes)
                    // The memory cap wins over the durations: it's what keeps a small heap calm.
                    .setPrioritizeTimeOverSizeThresholds(false)
                    .build()
            )
        }
        val player = builder.build()
        PlaybackStats.attach(player)
        PlaybackStats.light = profile.light
        PlaybackStats.tunneling = prefs.tunneledPlayback
        // The player's settings toggle it while something plays: the tracks are
        // chosen again, and the picture comes back tunneled (where the device can).
        stopWatchingTunneling = prefs.onTunneledPlaybackChange { on ->
            tracks.setParameters(tracks.buildUponParameters().setTunnelingEnabled(on))
            PlaybackStats.tunneling = on
        }
        player.addListener(soloHold)
        mediaSession = MediaSession.Builder(this, player).build()
        ProcessLifecycleOwner.get().lifecycle.addObserver(appLifecycleObserver)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? =
        mediaSession

    // Backstop for the swipe-away case in case it is delivered before onStop.
    override fun onTaskRemoved(rootIntent: Intent?) {
        mediaSession?.player?.run {
            stop()
            clearMediaItems()
        }
        stopSelf()
    }

    override fun onDestroy() {
        ProcessLifecycleOwner.get().lifecycle.removeObserver(appLifecycleObserver)
        stopWatchingTunneling?.invoke()
        stopWatchingTunneling = null
        SoloServer.release(SoloHold.PLAYING)
        mediaSession?.run {
            (player as? ExoPlayer)?.let(PlaybackStats::detach)
            player.release()
            release()
        }
        mediaSession = null
        super.onDestroy()
    }
}
