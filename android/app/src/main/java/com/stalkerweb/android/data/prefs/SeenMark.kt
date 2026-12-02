package com.stalkerweb.android.data.prefs

import java.io.File
import java.io.RandomAccessFile

/**
 * The newest saved-list refresh failure shown on this device, kept in a file:
 * the app (a toast, ServerRepository.newRefreshFailure) and Solo's server
 * service (a notification — another process, where SharedPreferences don't
 * stay in step) share it, so a failure is said once, by whichever sees it first.
 */
class SeenMark(private val file: File) {
    /** When the newest failure shown happened; 0 when none (or the file can't be read). */
    fun get(): Long = runCatching { file.readText().trim().toLong() }.getOrDefault(0L)

    /**
     * Marks the failure at [at] shown, unless it (or a newer one) already was:
     * true when this caller should show it. Checked and set under a file lock,
     * so two processes can't both take the same one.
     */
    fun advance(at: Long): Boolean = runCatching {
        file.parentFile?.mkdirs()
        RandomAccessFile(file, "rw").use { raf ->
            raf.channel.lock().use {
                val seen = runCatching { raf.readLine()?.trim()?.toLong() }.getOrNull() ?: 0L
                if (at <= seen) return@use false
                raf.setLength(0)
                raf.seek(0)
                raf.write(at.toString().toByteArray())
                true
            }
        }
    }.getOrDefault(false)

    companion object {
        /** Its file in the app's files folder (the same for the app and Solo's server process). */
        const val FILE = "refresh_error_seen"
    }
}
