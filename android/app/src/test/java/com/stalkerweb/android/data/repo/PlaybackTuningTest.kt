package com.stalkerweb.android.data.repo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackTuningTest {
    private val gib = 1024L * 1024 * 1024

    @Test fun fireSticksAreLight() {
        assertTrue(isLightDevice(totalMemBytes = 1 * gib, lowRam = false))       // Fire TV Stick Lite / 3rd gen
        assertTrue(isLightDevice(totalMemBytes = 2 * gib, lowRam = false))       // Fire TV Stick 4K Max
    }

    @Test fun aShieldIsNot() {
        assertFalse(isLightDevice(totalMemBytes = 3 * gib, lowRam = false))
    }

    @Test fun aLowRamDeviceIsLightWhateverItReports() {
        assertTrue(isLightDevice(totalMemBytes = 4 * gib, lowRam = true))
    }

    @Test fun anUnknownAmountOfMemoryIsNotLight() {
        assertFalse(isLightDevice(totalMemBytes = 0, lowRam = false))
    }

    @Test fun theLightProfileCapsTheBufferAndThePicture() {
        val p = playbackProfile(light = true)
        assertNotNull(p.buffer)
        val b = p.buffer!!
        assertEquals(32 * 1024 * 1024, b.targetBufferBytes)
        assertTrue(b.bufferForPlaybackAfterRebufferMs > 5_000)                   // more than ExoPlayer's 5 s
        assertTrue(b.bufferForPlaybackMs <= b.bufferForPlaybackAfterRebufferMs)
        assertTrue(b.minBufferMs <= b.maxBufferMs)
        assertEquals(1080, p.maxVideoHeight)
        assertTrue(p.initialBitrateEstimate < playbackProfile(light = false).initialBitrateEstimate)
    }

    @Test fun theStandardProfileKeepsExoPlayersOwnSettings() {
        val p = playbackProfile(light = false)
        assertNull(p.buffer)
        assertNull(p.maxVideoHeight)
        assertEquals(20_000_000L, p.initialBitrateEstimate)
    }

    @Test fun theSetupLabel() {
        assertEquals("Light · tunneled", playbackSetupLabel(light = true, tunneling = true))
        assertEquals("Standard", playbackSetupLabel(light = false, tunneling = false))
    }
}
