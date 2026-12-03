package com.stalkerweb.android.data.repo

import com.squareup.moshi.JsonDataException
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import com.stalkerweb.android.data.api.Profile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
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
        assertEquals(listOf(same), c.alreadyHere)
        assertEquals(listOf(new1Again), c.repeated)
    }

    @Test fun `a connection listed twice in the source is one, not already here`() {
        val a = Profile(id = "d1", portal = "http://a.tv/c/", mac = "00:1A:79:00:00:01")
        val again = Profile(id = "d2", portal = "http://a.tv", mac = "00:1a:79:00:00:01")
        val c = connectionsToCopy(listOf(a, again), emptyList())
        assertEquals(listOf(a), c.toCopy)
        assertEquals(emptyList<Profile>(), c.alreadyHere)
        assertEquals(listOf(again), c.repeated)
    }

    @Test fun `portal addresses differing only in the case of the scheme or host are the same`() {
        val here = Profile(id = "s1", portal = "http://Portal.Example.com/c/", mac = "00:1A:79:00:00:01")
        val there = Profile(id = "d1", portal = "HTTP://portal.example.com", mac = "00:1A:79:00:00:01")
        assertEquals(listOf(there), connectionsToCopy(listOf(there), listOf(here)).alreadyHere)
        // A path's case still counts: servers may tell them apart.
        val upper = Profile(id = "d2", portal = "http://portal.example.com/Stalker_Portal/c/", mac = "00:1A:79:00:00:01")
        val lower = Profile(id = "s2", portal = "http://portal.example.com/stalker_portal/c/", mac = "00:1A:79:00:00:01")
        assertEquals(listOf(upper), connectionsToCopy(listOf(upper), listOf(lower)).toCopy)
    }

    @Test fun `the STBEmu device of a connection comes across too`() {
        val moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()
        val profiles = moshi.adapter(Profile::class.java)
        val asMap = moshi.adapter(Map::class.java)
        val p = profiles.fromJson("""{"id":"p1","portal":"http://a.tv/c/","mac":"00:1A:79:00:00:01","stb_model":"MAG322","firmware":"0.2.18-r19-pub-250","custom_firmware":"x"}""")!!
        val sent = asMap.fromJson(profiles.toJson(forCopy(p)))!!
        assertEquals("MAG322", sent["stb_model"])
        assertEquals("0.2.18-r19-pub-250", sent["firmware"])
        assertEquals("x", sent["custom_firmware"])
        // One that has none sends none, so the server keeps its own defaults.
        val bare = asMap.fromJson(profiles.toJson(forCopy(Profile("p2"))))!!
        assertFalse(bare.containsKey("stb_model"))
    }

    @Test fun `the device fingerprint of a connection comes across too`() {
        val moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()
        val profiles = moshi.adapter(Profile::class.java)
        val asMap = moshi.adapter(Map::class.java)
        val p = profiles.fromJson("""{"id":"p1","portal":"http://a.tv/c/","mac":"00:1A:79:00:00:01","x_user_agent":"Model: pi+; Link: Ethernet","stb_ver":"1.00.51","hw_version_2":"abc"}""")!!
        val sent = asMap.fromJson(profiles.toJson(forCopy(p)))!!
        assertEquals("Model: pi+; Link: Ethernet", sent["x_user_agent"])
        assertEquals("1.00.51", sent["stb_ver"])
        assertEquals("abc", sent["hw_version_2"])
        assertFalse(sent.containsKey("user_agent"))
    }

    @Test fun `one already here is said in the singular`() {
        assertEquals("Nothing to copy: it's already here.", copyResultMessage(CopyOutcome(0, 1)))
    }

    @Test fun `an address that can't be one says so`() {
        assertEquals("That isn't a server address (like 192.168.1.5:8983).", copyErrorMessage(IllegalArgumentException("Invalid URL host")))
    }

    // Its connections' ids are made by the server: the same set means the same server.
    // Solo's server only listens on the device, behind the app's own key: typed, it's a loopback address.
    @Test fun `a loopback address is this app's own server`() {
        assertTrue(isLoopback(serverAddress("127.0.0.1:41234")))
        assertTrue(isLoopback(serverAddress("localhost:8983")))
        assertTrue(isLoopback(serverAddress("http://[::1]:8983")))
        assertFalse(isLoopback(serverAddress("192.168.68.56:8983")))
        assertFalse(isLoopback(serverAddress("tv.example.com")))
    }

    @Test fun `this app's own server is recognised by its connections`() {
        val mine = listOf(Profile("prof_1"), Profile("prof_2"))
        assertTrue(isThisServer(source = mine.reversed(), existing = mine))
        assertFalse(isThisServer(source = listOf(Profile("prof_9")), existing = mine))
        assertFalse(isThisServer(source = emptyList(), existing = emptyList()))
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

    // The server answers 401 to a missing key and to a wrong one alike, and 429 after too many wrong ones (backend lib/access.js).
    @Test fun `a key that was given and turned away is refused, not missing`() {
        assertEquals("The access key was refused.", copyErrorMessage(httpError(401, """{"error":"Access key required.","accessRequired":true}"""), keyGiven = true))
        assertEquals("This server needs its access key.", copyErrorMessage(httpError(401, """{"error":"Access key required.","accessRequired":true}"""), keyGiven = false))
    }

    @Test fun `too many wrong keys says to wait, in the server's words`() {
        val locked = httpError(429, """{"error":"Too many wrong access keys — try again in 2 minutes.","lockedOut":true}""")
        assertEquals("Too many wrong access keys — try again in 2 minutes.", copyErrorMessage(locked, keyGiven = true))
    }

    @Test fun `a save Solo refuses names Solo and its reason`() = runBlocking {
        val o = copyConnections(listOf(Profile("a")), skipped = 0) { throw httpError(400, """{"error":"mac is required"}""") }
        assertEquals(CopyOutcome(copied = 0, skipped = 0, error = "Solo's server refused it: mac is required"), o)
    }

    @Test fun `leaving mid-copy stops it, and isn't reported as an error`() {
        assertThrows(CancellationException::class.java) {
            runBlocking { copyConnections(listOf(Profile("a")), skipped = 0) { throw CancellationException("left") } }
        }
    }

    @Test fun `errors in plain words`() {
        assertEquals("This server needs its access key.", copyErrorMessage(httpError(401, "{}")))
        assertEquals("The access key was refused.", copyErrorMessage(httpError(403, "{}")))
        assertEquals("Couldn't reach that server. Check the address, and that it's on.", copyErrorMessage(ConnectException("refused")))
        assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(JsonDataException("Expected BEGIN_OBJECT")))
        assertEquals("That address isn't a StalkerWeb server.", copyErrorMessage(httpError(404, "Not Found")))
    }
}
