package com.stalkerweb.android.data.repo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BufferBarTest {
    @Test fun vodScalesToTheWholeTitle() {
        val f = bufferBarFractions(positionMs = 30_000, bufferedMs = 60_000, durationMs = 120_000)
        assertEquals(0.25f, f.played, 0.001f)
        assertEquals(0.5f, f.buffered, 0.001f)
        assertNull(f.playhead)
    }

    @Test fun vodClampsPastTheEnds() {
        val f = bufferBarFractions(positionMs = -1_000, bufferedMs = 200_000, durationMs = 100_000)
        assertEquals(0f, f.played, 0.001f)
        assertEquals(1f, f.buffered, 0.001f)
    }

    @Test fun liveShowsTheBufferedPartAheadOfThePlayhead() {
        val f = bufferBarFractions(positionMs = 100_000, bufferedMs = 130_000, durationMs = 0)
        // 5 s behind and 60 s ahead: the playhead sits 5/65 in, the 30 s ahead fills to 35/65.
        assertEquals(5f / 65f, f.played, 0.001f)
        assertEquals(35f / 65f, f.buffered, 0.001f)
        assertEquals(5f / 65f, f.playhead!!, 0.001f)
    }

    @Test fun liveWithoutBufferIsJustThePlayhead() {
        val f = bufferBarFractions(positionMs = 5_000, bufferedMs = 4_000, durationMs = 0)
        assertEquals(f.played, f.buffered, 0.001f)
        assertEquals(f.played, f.playhead!!, 0.001f)
    }
}
