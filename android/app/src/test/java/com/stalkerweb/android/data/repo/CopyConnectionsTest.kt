package com.stalkerweb.android.data.repo

import com.squareup.moshi.JsonDataException
import com.stalkerweb.android.data.api.Profile
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import java.net.ConnectException

// Solo copies IPTV connections from a StalkerWeb server (the owner's Docker
// one) into its own: what it copies, what it skips, and what it says.
class CopyConnectionsTest {
    private fun httpError(code: Int, body: String) =
        HttpException(Response.error<Any>(code, body.toResponseBody("application/json".toMediaType())))

    @Test fun `an address gets http and loses trailing slashes`() {
        assertEquals("http://192.168.1.5:8983", serverAddress(" 192.168.1.5:8983/ "))
        assertEquals("https://tv.example.com", serverAddress("https://tv.example.com//"))
    }

    @Test fun `copies everything but the id and the viewer filters`() {
        val p = Profile(
            id = "prof_1", name = "IPTV 2", portal = "http://a.tv/c/", mac = "00:1A:79:00:00:01", login = "u", password = "pw",
            deviceId = "D1", deviceIdSource = "mac", sendDeviceId = false, uid = "U",
            disabledGenres = listOf("X"), disabledLanguages = listOf("Y"),
        )
        assertEquals(p.copy(id = "", disabledGenres = emptyList(), disabledLanguages = emptyList()), forCopy(p))
    }

    @Test fun `skips what Solo already has, and source duplicates, by portal and MAC`() {
        val here = Profile(id = "s1", portal = "http://a.tv/c/", mac = "00:1a:79:00:00:01")
        val same = Profile(id = "d1", portal = "http://a.tv", mac = "00:1A:79:00:00:01")
        val new1 = Profile(id = "d2", portal = "http://b.tv/c/", mac = "00:1A:79:00:00:02")
        val new1Again = Profile(id = "d3", portal = "http://b.tv/", mac = "00:1a:79:00:00:02")
        val c = connectionsToCopy(listOf(same, new1, new1Again), listOf(here))
        assertEquals(listOf(new1), c.toCopy)
        assertEquals(listOf(same, new1Again), c.alreadyHere)
    }

    @Test fun `a save that fails partway reports what was copied`() = runBlocking {
        var n = 0
        val saved = mutableListOf<Profile>()
        val o = copyConnections(listOf(Profile("a"), Profile("b"), Profile("c")), skipped = 1) {
            if (++n == 2) throw IOException("closed")
            saved += it
        }
        assertEquals(CopyOutcome(copied = 1, skipped = 1, error = "Couldn't reach Solo's server: closed"), o)
        assertEquals(listOf(Profile("")), saved)   // saved for copying: no id
        assertEquals("Copied 1, skipped 1 already here. Stopped: Couldn't reach Solo's server: closed", copyResultMessage(o))
    }

    @Test fun `result messages`() {
        assertEquals("Copied 2.", copyResultMessage(CopyOutcome(2, 0)))
        assertEquals("Copied 2, skipped 1 already here.", copyResultMessage(CopyOutcome(2, 1)))
        assertEquals("Nothing to copy: all 3 are already here.", copyResultMessage(CopyOutcome(0, 3)))
    }

    @Test fun `errors in plain words`() {
        assertEquals("This server needs its access key.", copyErrorMessage(httpError(401, "{}")))
        assertEquals("The access key was refused.", copyErrorMessage(httpError(403, "{}")))
        assertEquals("Couldn't reach that server. Check the address, and that it's on.", copyErrorMessage(ConnectException("refused")))
        assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(JsonDataException("Expected BEGIN_OBJECT")))
        assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(httpError(404, "Not Found")))
    }
}
