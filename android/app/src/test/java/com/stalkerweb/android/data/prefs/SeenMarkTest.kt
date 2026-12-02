package com.stalkerweb.android.data.prefs

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

// The newest refresh failure shown on this device — a toast (the app) or a
// notification (Solo's server service, another process): whichever shows it
// first moves the mark, and the other doesn't show it again.
class SeenMarkTest {
    private val file = File(Files.createTempDirectory("seen").toFile(), "refresh_error_seen")

    @Test fun `moves only forward, once per failure`() {
        val mark = SeenMark(file)
        assertEquals(0L, mark.get())
        assertTrue(mark.advance(5000))
        assertFalse(mark.advance(5000))     // the same failure: already shown
        assertFalse(mark.advance(3000))     // an older one: never shown again
        assertEquals(5000L, mark.get())
    }

    @Test fun `is shared through the file`() {
        assertTrue(SeenMark(file).advance(7000))
        assertFalse(SeenMark(file).advance(7000))
        assertEquals(7000L, SeenMark(file).get())
    }

    @Test fun `a damaged file counts as nothing shown`() {
        file.writeText("not a number")
        assertEquals(0L, SeenMark(file).get())
        assertTrue(SeenMark(file).advance(1))
    }
}
