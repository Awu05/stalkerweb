package com.stalkerweb.android.data.repo

import com.squareup.moshi.JsonDataException
import com.squareup.moshi.JsonEncodingException
import com.stalkerweb.android.data.api.Profile
import retrofit2.HttpException
import java.io.IOException

// Solo: copying IPTV connections from a StalkerWeb server (the Docker one it
// replaces) into Solo's own. Only reads from that server
// (docs/superpowers/specs/2026-12-01-solo-copy-connections-design.md).

/** The server's address as typed on a TV ("192.168.1.5:8983/"), as a URL to ask. */
fun serverAddress(input: String): String {
    val a = input.trim()
    return (if ("://" in a) a else "http://$a").trimEnd('/')
}

/** The source's connections split into those to offer and those Solo already has. */
data class CopyChoice(val toCopy: List<Profile>, val alreadyHere: List<Profile>)

private fun keyOf(p: Profile) = normalizePortal(p.portal) + "|" + p.mac.uppercase()

/** Same portal and MAC is the same connection: one already in Solo, or earlier in the source list, isn't offered. */
fun connectionsToCopy(source: List<Profile>, existing: List<Profile>): CopyChoice {
    val seen = existing.map(::keyOf).toMutableSet()
    val (toCopy, alreadyHere) = source.partition { seen.add(keyOf(it)) }
    return CopyChoice(toCopy, alreadyHere)
}

/** A connection as Solo saves it: a new id (the server makes one), and no channel filters (those are a viewer's). */
fun forCopy(p: Profile): Profile = p.copy(id = "", disabledGenres = emptyList(), disabledLanguages = emptyList())

data class CopyOutcome(val copied: Int, val skipped: Int, val error: String? = null)

/** Saves each of [chosen] in order, stopping at the first that fails: the outcome says how far it got. */
suspend fun copyConnections(chosen: List<Profile>, skipped: Int, save: suspend (Profile) -> Unit): CopyOutcome {
    var copied = 0
    for (p in chosen) {
        try {
            save(forCopy(p))
        } catch (e: IOException) {
            return CopyOutcome(copied, skipped, "Couldn't reach Solo's server: ${e.message}")
        } catch (e: Exception) {
            return CopyOutcome(copied, skipped, copyErrorMessage(e))
        }
        copied++
    }
    return CopyOutcome(copied, skipped)
}

fun copyResultMessage(o: CopyOutcome): String {
    val done = when {
        o.copied == 0 && o.error == null -> return "Nothing to copy: all ${o.skipped} are already here."
        o.skipped > 0 -> "Copied ${o.copied}, skipped ${o.skipped} already here."
        else -> "Copied ${o.copied}."
    }
    return if (o.error != null) "$done Stopped: ${o.error}" else done
}

/** Why reading the source server failed, in plain words. */
fun copyErrorMessage(e: Throwable): String = when (e) {
    is HttpException -> when (e.code()) {
        401 -> "This server needs its access key."
        403 -> "The access key was refused."
        else -> "That address isn't a StalkerWeb server."
    }
    is JsonDataException, is JsonEncodingException -> "That address isn't a StalkerWeb server."
    is IOException -> "Couldn't reach that server. Check the address, and that it's on."
    else -> "Couldn't copy: ${e.message}"
}
