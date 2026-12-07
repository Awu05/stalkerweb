package com.stalkerweb.android.data.repo

/**
 * Devices with at most this much memory get the light playback profile. Every
 * Fire TV Stick has 1-2 GB; an Nvidia Shield (3 GB) and most current phones
 * have more, and keep ExoPlayer's own settings.
 */
const val LIGHT_DEVICE_MAX_RAM_BYTES = 2_560L * 1024 * 1024

/** Whether this device gets the light playback profile ([playbackProfile]). */
fun isLightDevice(totalMemBytes: Long, lowRam: Boolean): Boolean =
    lowRam || totalMemBytes in 1..LIGHT_DEVICE_MAX_RAM_BYTES

/** How much the player keeps loaded, and how much before it plays. */
data class BufferPlan(
    val minBufferMs: Int,
    val maxBufferMs: Int,
    val bufferForPlaybackMs: Int,
    val bufferForPlaybackAfterRebufferMs: Int,
    val targetBufferBytes: Int,
)

/** The player's setup for a device. A null field keeps ExoPlayer's own value. */
data class PlaybackProfile(
    val light: Boolean,
    /** The first guess at the connection's speed, before anything is measured. */
    val initialBitrateEstimate: Long,
    val buffer: BufferPlan?,
    /** The largest picture a multi-quality stream is played at. */
    val maxVideoWidth: Int?,
    val maxVideoHeight: Int?,
)

// 20 Mb/s: room for a 1080p variant once ExoPlayer keeps its usual safety margin.
// ExoPlayer's own first guess (by country) opened channels blurry for their
// first ~10-20 s on a Fire TV; measured speeds still take over.
private const val STANDARD_INITIAL_BITRATE = 20_000_000L

// A Fire Stick's Wi-Fi often can't hold 20 Mb/s: starting at the top quality
// there means a stall, then a step down. 8 Mb/s still starts most 720p/1080p variants.
private const val LIGHT_INITIAL_BITRATE = 8_000_000L

/**
 * The light profile, for devices with little memory and a slow CPU:
 *  - a buffer capped at 32 MB (ExoPlayer's default can grow to ~128 MB on the
 *    Java heap, and the garbage collection that causes stutters the picture);
 *  - after a stall, 8 s loaded before playing on (not 5 s), so one stall
 *    doesn't turn into a run of them;
 *  - a lower first guess at the connection's speed;
 *  - multi-quality streams no larger than 1080p (a 4K stick plays 4K poorly).
 */
fun playbackProfile(light: Boolean): PlaybackProfile =
    if (light) PlaybackProfile(
        light = true,
        initialBitrateEstimate = LIGHT_INITIAL_BITRATE,
        buffer = BufferPlan(
            minBufferMs = 20_000,
            maxBufferMs = 40_000,
            bufferForPlaybackMs = 3_000,
            bufferForPlaybackAfterRebufferMs = 8_000,
            targetBufferBytes = 32 * 1024 * 1024,
        ),
        maxVideoWidth = 1920,
        maxVideoHeight = 1080,
    ) else PlaybackProfile(
        light = false,
        initialBitrateEstimate = STANDARD_INITIAL_BITRATE,
        buffer = null,
        maxVideoWidth = null,
        maxVideoHeight = null,
    )

/** The Stats panel's line for the player's setup. */
fun playbackSetupLabel(light: Boolean, tunneling: Boolean): String =
    (if (light) "Light" else "Standard") + if (tunneling) " · tunneled" else ""

/** What the player's gear says under its Tunneled playback toggle. */
const val TUNNELING_NOTE = "Smoother video on some TV sticks (Fire TV especially). Turn off if the picture or sound misbehaves."
