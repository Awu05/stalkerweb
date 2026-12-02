package com.stalkerweb.android.data.repo

import com.stalkerweb.android.data.api.VodItem

/**
 * A category's whole listing as its batches arrive (/api/vod/listing): each
 * batch adds only titles not seen before, in the order they came — no rebuild
 * of the whole list (Series → All is thousands of titles, a batch at a time).
 */
class ListingAccumulator {
    private val ids = HashSet<String>()
    private val list = ArrayList<VodItem>()

    /** The titles so far (a copy: safe to hand to the screen while more arrive). */
    val items: List<VodItem> get() = list.toList()

    /** Adds the new titles of [batch]; how many were new. */
    fun add(batch: List<VodItem>): Int {
        var added = 0
        for (item in batch) if (ids.add(item.id)) { list.add(item); added++ }
        return added
    }
}

/**
 * Whether what's shown should take in the titles read so far: the first batch,
 * then at most every [everyMs], and always the last — so a list read in
 * hundreds of batches isn't filtered and sorted again hundreds of times.
 */
fun shouldPublish(lastPublishedAt: Long, now: Long, complete: Boolean, everyMs: Long = 2000): Boolean =
    complete || lastPublishedAt == 0L || now - lastPublishedAt >= everyMs
